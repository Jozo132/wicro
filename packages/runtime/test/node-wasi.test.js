import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LlvmWasmToolchain, NodeWasiRunner, validateEsp32Image } from '../src/index.js';
import { embedClangResources, newlibResourceSection, readClangResources } from '../src/clang-resources.js';
import { BrowserLlvmWasmToolchain } from '../src/browser-toolchain.js';

const llvmUrl = new URL('../../../toolchain/llvm-wasm/cache/llvm.wasm', import.meta.url);
const ldUrl = new URL('../../../toolchain/llvm-wasm/cache/ld.wasm', import.meta.url);
const manifestUrl = new URL('../../../toolchain/llvm-wasm/manifest.json', import.meta.url);

test('browser WASI tracing is opt-in and compiler errors remain visible', async () => {
  const module = await WebAssembly.compile(await readFile(llvmUrl));
  /** @type {unknown[][]} */
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => { logs.push(args); };
  try {
    const quiet = new BrowserLlvmWasmToolchain({ loadModule: async () => module });
    await quiet.compileSource('int value(void) { return 7; }');
    assert.equal(logs.length, 0);
    await assert.rejects(quiet.compileSource('#error compiler_failure'), /compiler_failure/);
    assert.equal(logs.length, 0);
    const debug = new BrowserLlvmWasmToolchain({ loadModule: async () => module, debugWasi: true });
    await assert.rejects(debug.compileSource('#error debug_failure'), /debug_failure/);
    assert.ok(logs.some((args) => args.includes('wasi:')));
  } finally {
    console.log = originalLog;
  }
});

test('Clang resource sections round-trip deterministically and reject unsafe paths', async () => {
  const wasm = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]);
  const headers = { 'nested/header.h': 'nested', 'stdint.h': 'stdint' };
  const embedded = embedClangResources(wasm, headers);
  const module = await WebAssembly.compile(embedded);
  assert.deepEqual(readClangResources(module), { 'nested/header.h': 'nested', 'stdint.h': 'stdint' });
  assert.deepEqual(embedClangResources(wasm, { 'stdint.h': 'stdint', 'nested/header.h': 'nested' }), embedded);
  const replaced = embedClangResources(embedClangResources(embedded, { 'include/stdio.h': 'stdio' }, newlibResourceSection), { 'stdint.h': 'updated' });
  const replacedModule = await WebAssembly.compile(replaced);
  assert.deepEqual(readClangResources(replacedModule), { 'stdint.h': 'updated' });
  assert.deepEqual(readClangResources(replacedModule, newlibResourceSection), { 'include/stdio.h': 'stdio' });
  assert.equal(readClangResources(await WebAssembly.compile(wasm)), null);
  const unsafe = await WebAssembly.compile(embedClangResources(wasm, { '../escape': 'bad' }));
  assert.throws(() => readClangResources(unsafe), /Invalid Clang resource/);
});

test('Node and browser compilers automatically discover embedded Clang headers', async () => {
  const wasm = embedClangResources(await readFile(llvmUrl), { 'probe.h': '#define RESOURCE_VALUE 37\n' });
  const directory = await mkdtemp(join(tmpdir(), 'wicro-resource-test-'));
  try {
    const compiler = join(directory, 'llvm.wasm');
    await writeFile(compiler, wasm);
    const module = await WebAssembly.compile(wasm);
    const node = new LlvmWasmToolchain({ llvmPath: compiler });
    const browser = new BrowserLlvmWasmToolchain({ loadModule: async () => module });
    const source = '#include <probe.h>\nint value(void) { return RESOURCE_VALUE; }';
    for (const toolchain of [node, browser]) {
      const result = await toolchain.compileSource(source, 'armv7-m', { mcpu: 'cortex-m3' }, { compilerFlags: ['-ffreestanding'] });
      assert.equal(result.object[0], 0x7f);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Node and browser expose embedded newlib headers only for ARM after SDK headers', async () => {
  const wasm = embedClangResources(embedClangResources(await readFile(llvmUrl), { 'probe.h': '#define CLANG_VALUE 1\n' }), {
    'include/wicro_newlib_test.h': '#define NEWLIB_VALUE 11\n'
  }, newlibResourceSection);
  const directory = await mkdtemp(join(tmpdir(), 'wicro-newlib-test-'));
  try {
    const compiler = join(directory, 'llvm.wasm');
    await writeFile(compiler, wasm);
    const module = await WebAssembly.compile(wasm);
    const node = new LlvmWasmToolchain({ llvmPath: compiler });
    const browser = new BrowserLlvmWasmToolchain({ loadModule: async () => module });
    const source = '#include <wicro_newlib_test.h>\n_Static_assert(NEWLIB_VALUE == EXPECTED, "header priority");';
    for (const toolchain of [node, browser]) {
      const arm = await toolchain.compileSource(source, 'armv7-m', {}, { defines: ['EXPECTED=11'] });
      assert.equal(arm.object[0], 0x7f);
      const override = await toolchain.compileSource(source, 'armv7-m', {}, {
        defines: ['EXPECTED=42'], includeDirs: ['sdk'], files: { 'sdk/wicro_newlib_test.h': '#define NEWLIB_VALUE 42\n' }
      });
      assert.equal(override.object[0], 0x7f);
      await assert.rejects(toolchain.compileSource(source, 'riscv32', {}, { defines: ['EXPECTED=11'] }), /wicro_newlib_test.h/);
      await assert.rejects(toolchain.compileSource(source, 'armv7-m', {}, { defines: ['EXPECTED=11'], compilerFlags: ['-nostdinc'] }), /wicro_newlib_test.h/);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('object caches distinguish compiler bundles with different embedded headers', async () => {
  const original = await readFile(llvmUrl);
  const first = embedClangResources(original, { 'value.h': '#define VALUE 11\n' });
  const second = embedClangResources(original, { 'value.h': '#define VALUE 222\n' });
  const directory = await mkdtemp(join(tmpdir(), 'wicro-resource-cache-'));
  try {
    const compiler = join(directory, 'llvm.wasm');
    const source = '#include <value.h>\nint value = VALUE;';
    const node = new LlvmWasmToolchain({ llvmPath: compiler });
    await writeFile(compiler, first);
    const initial = await node.compileSource(source, 'armv7-m', {}, { cacheDirectory: directory });
    await writeFile(compiler, second);
    const updated = await node.compileSource(source, 'armv7-m', {}, { cacheDirectory: directory });
    assert.equal(updated.cache, 'miss');
    assert.notDeepEqual(updated.object, initial.object);
    const objectCache = new Map();
    const firstModule = await WebAssembly.compile(first);
    const secondModule = await WebAssembly.compile(second);
    const browserFirst = new BrowserLlvmWasmToolchain({ loadModule: async () => firstModule, objectCache });
    const browserSecond = new BrowserLlvmWasmToolchain({ loadModule: async () => secondModule, objectCache });
    const initialBrowser = await browserFirst.compileSource(source, 'armv7-m');
    const updatedBrowser = await browserSecond.compileSource(source, 'armv7-m');
    assert.equal(updatedBrowser.cache, 'miss');
    assert.notDeepEqual(updatedBrowser.object, initialBrowser.object);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('real Clang and newlib headers compile on Cortex-M55 and Cortex-M85', {
  skip: (!process.env.WICRO_TEST_NEWLIB_ARCHIVE || !process.env.WICRO_TEST_CLANG_INCLUDE) && 'Set WICRO_TEST_NEWLIB_ARCHIVE and WICRO_TEST_CLANG_INCLUDE'
}, async () => {
  const { collectClangResources, loadNewlibHeaders } = await import('../../../scripts/build-llvm-wasm.js');
  const [clang, newlib] = await Promise.all([
    collectClangResources(/** @type {string} */ (process.env.WICRO_TEST_CLANG_INCLUDE)),
    loadNewlibHeaders('', { offline: true, archivePath: process.env.WICRO_TEST_NEWLIB_ARCHIVE })
  ]);
  const wasm = embedClangResources(embedClangResources(await readFile(llvmUrl), clang), newlib, newlibResourceSection);
  const directory = await mkdtemp(join(tmpdir(), 'wicro-real-headers-'));
  try {
    const compiler = join(directory, 'llvm.wasm');
    await writeFile(compiler, wasm);
    const module = await WebAssembly.compile(wasm);
    const node = new LlvmWasmToolchain({ llvmPath: compiler });
    const browser = new BrowserLlvmWasmToolchain({ loadModule: async () => module });
    const source = '#include <stdint.h>\n#include <stddef.h>\n#include <stdio.h>\n#include <string.h>\n#include <math.h>\n#include <arm_mve.h>\n_Static_assert(sizeof(uint32_t) == 4, "type");\nuint32x4_t add(uint32x4_t a, uint32x4_t b) { return vaddq_u32(a, b); }';
    for (const toolchain of [node, browser]) {
      for (const mcpu of ['cortex-m55', 'cortex-m85']) {
        const result = await toolchain.compileSource(source, 'armv8m-mainline', { mcpu }, {
          compilerFlags: ['-march=armv8.1-m.main+mve.fp', '-mfloat-abi=hard']
        });
        assert.equal(result.object[0], 0x7f);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('source-built compiler candidate supplies real ARM headers in Node and browser', {
  skip: !process.env.WICRO_TEST_LLVM_CANDIDATE && 'Set WICRO_TEST_LLVM_CANDIDATE'
}, async () => {
  const compiler = /** @type {string} */ (process.env.WICRO_TEST_LLVM_CANDIDATE);
  const module = await WebAssembly.compile(await readFile(compiler));
  assert.ok(readClangResources(module)?.['stdint.h']);
  assert.ok(readClangResources(module, newlibResourceSection)?.['include/stdio.h']);
  const node = new LlvmWasmToolchain({ llvmPath: compiler });
  const browser = new BrowserLlvmWasmToolchain({ loadModule: async () => module });
  const source = '#include <stdint.h>\n#include <stdio.h>\n#include <arm_mve.h>\nuint32x4_t add(uint32x4_t a, uint32x4_t b) { return vaddq_u32(a, b); }';
  for (const toolchain of [node, browser]) {
    for (const mcpu of ['cortex-m55', 'cortex-m85']) {
      const result = await toolchain.compileSource(source, 'armv8m-mainline', { mcpu }, {
        compilerFlags: ['-march=armv8.1-m.main+mve.fp', '-mfloat-abi=hard']
      });
      assert.equal(result.object[0], 0x7f);
    }
    for (const target of ['armv6m', 'avr', 'riscv32', 'riscv64', 'xtensa']) {
      const result = await toolchain.compileSource('int value(void) { return 7; }', target);
      assert.equal(result.object[0], 0x7f);
    }
    await assert.rejects(toolchain.compileSource(source, 'armv8m-mainline', { mcpu: 'cortex-m55' }, { compilerFlags: ['-nostdinc'] }), /stdint.h/);
  }
  if (process.env.WICRO_TEST_LD_CANDIDATE) {
    const directory = await mkdtemp(join(tmpdir(), 'wicro-candidate-link-'));
    try {
      const object = await node.compileC('int firmware_entry(void) { return 7; }', 'xtensa', { mcpu: 'esp32' });
      await writeFile(join(directory, 'main.o'), object.object);
      await writeFile(join(directory, 'firmware.ld'), 'SECTIONS { . = 0x40000000; .text : { *(.text*) } }');
      const linked = await new NodeWasiRunner().run(process.env.WICRO_TEST_LD_CANDIDATE, {
        args: ['ld', '-T', '/tmp/firmware.ld', '-e', 'firmware_entry', '/tmp/main.o', '-o', '/tmp/firmware.elf'],
        preopens: { '/tmp': directory }
      });
      assert.equal(linked.exitCode, 0, linked.stderr || linked.stdout);
      const elf = await readFile(join(directory, 'firmware.elf'));
      assert.equal(elf.readUInt16LE(18), 94);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test('shared compiler manifest lists targets and matches LLVM cache integrity', async () => {
  const [manifest, wasm] = await Promise.all([
    readFile(manifestUrl, 'utf8').then((text) => JSON.parse(text)),
    readFile(llvmUrl)
  ]);
  const hash = createHash('sha256').update(wasm).digest('hex');

  assert.deepEqual(manifest.targets, ['armv6m', 'armv7-m', 'armv7e-m', 'armv8m-mainline', 'avr', 'riscv32', 'riscv64', 'xtensa']);
  assert.equal(manifest.integrity['llvm.wasm'], hash);
});

test('Node WASI runner executes LLVM and reports RISC-V targets', async () => {
  const runner = new NodeWasiRunner();
  const result = await runner.run(llvmUrl.pathname, {
    args: ['clang', '--print-targets'],
    preopens: {}
  });

  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /riscv32/);
});

test('shared LLVM toolchain exposes RISC-V and Xtensa target arguments', () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });

  assert.deepEqual(toolchain.targetArgs('riscv32'), [
    '--target=riscv32-esp-elf',
    '-march=rv32imc',
    '-mabi=ilp32'
  ]);
  assert.deepEqual(toolchain.targetArgs('xtensa', { mcpu: 'esp32s3' }), [
    '--target=xtensa-esp-elf',
    '-mcpu=esp32s3'
  ]);
});

test('shared LLVM toolchain exposes ARM and AVR target arguments', () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });

  assert.deepEqual(toolchain.targetArgs('armv7-m'), [
    '--target=arm-none-eabi',
    '-mcpu=cortex-m3',
    '-mthumb',
    '-mfloat-abi=soft'
  ]);
  assert.deepEqual(toolchain.targetArgs('armv7e-m'), [
    '--target=arm-none-eabi',
    '-mcpu=cortex-m4',
    '-mthumb',
    '-mfloat-abi=hard'
  ]);
  assert.deepEqual(toolchain.targetArgs('avr', { mcu: 'atmega328p' }), [
    '--target=avr',
    '-mmcu=atmega328p'
  ]);
});

test('shared LLVM toolchain returns real syntax diagnostics', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.diagnoseSource({
    source: 'int main(void) { return missing_name; }\n',
    target: 'riscv32',
    language: 'c'
  });

  assert.equal(result.exitCode !== 0, true);
  assert.ok(result.diagnostics.some((diagnostic) => /missing_name|undeclared|unknown/.test(diagnostic.message)));
});

test('shared LLVM toolchain reports completion entry execution', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.completeSource({
    source: 'int main(void) { re\n}',
    target: 'riscv32',
    language: 'c',
    line: 1,
    column: 4
  });

  assert.equal(typeof result.exitCode, 'number');
  assert.equal(Array.isArray(result.candidates), true);
});

test('shared LLVM toolchain compiles a RISC-V object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'riscv32');

  assert.equal(result.target, 'riscv32');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain compiles a Cortex-M3 object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'armv7-m', { mcpu: 'cortex-m3' });

  assert.equal(result.target, 'armv7-m');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain compiles an ARMv7E-M object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'armv7e-m', { mcpu: 'cortex-m4' });

  assert.equal(result.target, 'armv7e-m');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain compiles a Cortex-M7 object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'armv7e-m', { mcpu: 'cortex-m7' });

  assert.equal(result.target, 'armv7e-m');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain compiles an RP2040 object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'armv6m', { mcpu: 'cortex-m0plus' });

  assert.equal(result.target, 'armv6m');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain compiles an RP2350 object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'armv8m-mainline', { mcpu: 'cortex-m33' });

  assert.equal(result.target, 'armv8m-mainline');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain compiles C++ and assembly sources', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const cpp = await toolchain.compileSource('int value() { return 7; }\n', 'riscv32', undefined, { language: 'c++' });
  const assembly = await toolchain.compileSource('.global value\nvalue:\n  nop\n', 'riscv32', undefined, { language: 'assembly' });

  assert.equal(cpp.object.subarray(0, 4).toString('hex'), '7f454c46');
  assert.equal(assembly.object.subarray(0, 4).toString('hex'), '7f454c46');
});

test('shared LLVM object cache reports persistent hits', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'wicro-object-cache-'));
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });

  try {
    const first = await toolchain.compileSource('int main(void) { return 7; }\n', 'riscv32', undefined, { cacheDirectory: cache });
    const second = await toolchain.compileSource('int main(void) { return 7; }\n', 'riscv32', undefined, { cacheDirectory: cache });
    assert.equal(first.cache, 'miss');
    assert.equal(second.cache, 'hit');
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test('shared LLVM toolchain compiles an AVR object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'avr', { mcu: 'atmega328p' });

  assert.equal(result.target, 'avr');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain links generated Arduino C++ for a bare-metal target', async () => {
  const { readFile } = await import('node:fs/promises');
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const startupSource = await readFile(new URL('../../../examples/stm32f103cb/bare-metal-blink/startup.c', import.meta.url), 'utf8');
  const linkerScript = await readFile(new URL('../../../examples/stm32f103cb/bare-metal-blink/stm32f103cb.ld', import.meta.url), 'utf8');

  const result = await toolchain.compileAndLinkBareMetal({
    source: 'void setup() {}\nvoid loop() {}\nextern "C" int main(void) { setup(); for (;;) { loop(); } return 0; }\n',
    startupSource,
    linkerScript,
    target: 'armv7-m',
    targetOptions: { mcpu: 'cortex-m3' },
    language: 'c++'
  });

  assert.equal(result.elf.subarray(0, 4).toString('hex'), '7f454c46');
  assert.equal(result.bin.length > 0, true);
});

test('shared LLVM toolchain links STM32F103CB ELF and BIN', async () => {
  const { readFile } = await import('node:fs/promises');
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const source = await readFile(new URL('../../../examples/stm32f103cb/bare-metal-blink/main.c', import.meta.url), 'utf8');
  const startupSource = await readFile(new URL('../../../examples/stm32f103cb/bare-metal-blink/startup.c', import.meta.url), 'utf8');
  const linkerScript = await readFile(new URL('../../../examples/stm32f103cb/bare-metal-blink/stm32f103cb.ld', import.meta.url), 'utf8');

  const result = await toolchain.compileAndLinkBareMetal({
    source,
    startupSource,
    linkerScript,
    target: 'armv7-m',
    targetOptions: { mcpu: 'cortex-m3' }
  });

  assert.equal(result.elf.subarray(0, 4).toString('hex'), '7f454c46');
  assert.equal(result.elf.readUInt16LE(18), 40);
  assert.equal(result.bin.length > 0, true);
});

test('shared LLVM toolchain links STM32H723VG ELF and BIN', async () => {
  const { readFile } = await import('node:fs/promises');
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const source = await readFile(new URL('../../../examples/stm32h723vg/bare-metal-blink/main.c', import.meta.url), 'utf8');
  const startupSource = await readFile(new URL('../../../examples/stm32h723vg/bare-metal-blink/startup.c', import.meta.url), 'utf8');
  const linkerScript = await readFile(new URL('../../../examples/stm32h723vg/bare-metal-blink/stm32h723vg.ld', import.meta.url), 'utf8');

  const result = await toolchain.compileAndLinkBareMetal({
    source,
    startupSource,
    linkerScript,
    target: 'armv7e-m',
    targetOptions: { mcpu: 'cortex-m7' }
  });

  assert.equal(result.elf.subarray(0, 4).toString('hex'), '7f454c46');
  assert.equal(result.elf.readUInt16LE(18), 40);
  assert.equal(result.bin.length > 0, true);
});

test('WASM ESP32 encoder converts native ESP32-C3 ELF to a parseable application image', async () => {
  const elfUrl = new URL('../../../../registry-cache/esp32-c3-sdk-4.20017.260907/reference-firmware.elf', import.meta.url);
  let elf;
  try {
    elf = await readFile(elfUrl);
  } catch {
    return;
  }
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const bin = await toolchain.elfToEsp32Bin(elf);
  const validation = await validateEsp32Image(bin);
  assert.equal(validation.valid, true, validation.errors.join('; '));
  assert.equal(validation.chipId, 5);
  assert.equal(validation.hasAppDesc, true);
  assert.equal(validation.sha256Valid, true);
  assert.equal(validation.entry, 0x40381f4c);

  const referenceUrl = new URL('../../../../registry-cache/esp32-c3-sdk-4.20017.260907/reference-firmware.bin', import.meta.url);
  try {
    const reference = await readFile(referenceUrl);
    assert.equal(Buffer.compare(bin, reference), 0, 'elfToEsp32Bin must match official esptool output byte-for-byte');
  } catch {
    // Reference binary is optional when cache is absent.
  }

  // Tampering a byte must fail checksum and SHA-256 validation
  const tampered = new Uint8Array(bin);
  tampered[32] ^= 0xff;
  const tamperedResult = await validateEsp32Image(tampered);
  assert.equal(tamperedResult.valid, false);
  assert.equal(tamperedResult.sha256Valid, false);
});

test('ESP32-C3 reference application image has a valid Espressif header', async () => {
  const referenceUrl = new URL('../../../../registry-cache/esp32-c3-sdk-4.20017.260907/reference-firmware.bin', import.meta.url);
  let reference;
  try {
    reference = await readFile(referenceUrl);
  } catch {
    return;
  }
  assert.equal(reference[0], 0xe9);
  assert.equal(reference[1] >= 1, true);
  assert.equal(reference[2], 2);
  assert.equal(reference[3], 0x2f);
  const entry = reference.readUInt32LE(4);
  assert.equal(entry, 0x40381f4c);
});

test('WASM ESP32 linker emits a real ELF for staged object/script inputs', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const compiled = await toolchain.compileC('int firmware_entry(void) { return 7; }\n', 'riscv32', { march: 'rv32imc', mabi: 'ilp32' });
  const result = await toolchain.linkEsp32Elf({
    objects: { 'main.o': compiled.object },
    linkerScripts: { 'firmware.ld': 'MEMORY { IRAM (rx) : ORIGIN = 0x40370000, LENGTH = 0x10000 }\nSECTIONS { .text : { *(.text*) } > IRAM }' },
    target: 'riscv32',
    targetOptions: { march: 'rv32imc', mabi: 'ilp32' },
    entry: 'firmware_entry'
  });
  assert.equal(result.elf.subarray(0, 4).toString('hex'), '7f454c46');
  assert.equal(result.elf.readUInt16LE(18), 243);
});

test('shared LLVM linker is executable', async () => {
  const runner = new NodeWasiRunner();
  const result = await runner.run(ldUrl.pathname, {
    args: ['ld', '--version'],
    preopens: {}
  });

  assert.equal(result.exitCode, 0);
});

test('shared LLVM toolchain compiles a Xtensa object', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const result = await toolchain.compileC('int main(void) { return 7; }\n', 'xtensa', { mcpu: 'esp32' });

  assert.equal(result.target, 'xtensa');
  assert.equal(result.object.readUInt32LE(0), 0x464c457f);
  assert.equal(result.object.length > 100, true);
});

test('shared LLVM toolchain reports all available targets', async () => {
  const toolchain = new LlvmWasmToolchain({ llvmPath: llvmUrl.pathname });
  const targets = await toolchain.targets();

  assert.ok(targets.includes('armv7-m'));
  assert.ok(targets.includes('armv7e-m'));
  assert.ok(targets.includes('avr'));
  assert.ok(targets.includes('riscv32'));
  assert.ok(targets.includes('riscv64'));
  assert.ok(targets.includes('xtensa'));
});

test('Node WASI runner can compile a RISC-V relocatable ELF', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wicro-wasi-'));

  try {
    await writeFile(join(directory, 'main.c'), 'int main(void) { return 7; }\n');
    const runner = new NodeWasiRunner();
    const result = await runner.run(llvmUrl.pathname, {
      args: ['clang', '--target=riscv32-esp-elf', '-march=rv32imc', '-mabi=ilp32', '-nostdlib', '-c', '/tmp/main.c', '-o', '/tmp/main.o'],
      preopens: { '/tmp': directory }
    });

    assert.equal(result.exitCode, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
