import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import { createWicroEngine } from '../packages/core/src/index.js';
import { createLibraryCompilePlan } from '../packages/core/src/project-libraries.js';
import { LlvmWasmToolchain } from '../packages/runtime/src/index.js';
import { BrowserLlvmWasmToolchain } from '../packages/runtime/src/browser-toolchain.js';
import { NodeSdkStorage } from '../packages/registry/src/node-cache.js';
import { sha256Bytes } from '../packages/registry/src/sdk.js';

const llvmPath = resolve('toolchain/llvm-wasm/cache/llvm.wasm');

test('pinned Ethernet library implements the ESP32 server interface without changing cached files', () => {
  const source = 'class EthernetServer {\n\tvirtual void begin();\n};';
  const path = 'src/Ethernet.h';
  const files = { 'library.properties': new TextEncoder().encode('name=Ethernet\nversion=2.0.2'), [path]: new TextEncoder().encode(source) };
  const release = /** @type {import('../packages/registry/src/library-catalog.js').LibraryRelease} */ ({ id: 'arduino/Ethernet', provider: 'arduino', name: 'Ethernet', version: '2.0.2', sha256: 'e8688e417039c79d547d005f4deecbdaffde965823cfa79f64a18d67df1112d6' });
  const plan = createLibraryCompilePlan([{ release, files }]);
  assert.match(new TextDecoder().decode(plan.files[`libraries/${release.sha256}/${path}`]), /#if defined\(ARDUINO_ARCH_ESP32\)\n\s*virtual void begin\(uint16_t port\)/);
  assert.equal(new TextDecoder().decode(files[path]), source);
  assert.throws(() => createLibraryCompilePlan([{ release, files: { ...files, [path]: new TextEncoder().encode('unexpected') } }]), /Unexpected EthernetServer implementation/);
});

test('pinned editor runtime declares the communications dispatcher without changing cached files', () => {
  const source = 'namespace PLCMethods {\n}';
  const path = 'src/tools/arithmetics/methods-comms.h';
  const files = { 'library.properties': new TextEncoder().encode('name=VovkPLCRuntime\nversion=0.1.0'), [path]: new TextEncoder().encode(source) };
  const release = /** @type {import('../packages/registry/src/library-catalog.js').LibraryRelease} */ ({ id: 'archive/VovkPLCRuntime', provider: 'archive', name: 'VovkPLCRuntime', version: '0.1.0', sha256: '7cbed81347dfd3fface373874b9bbdcfbea839f0bbd339b336e877d4f00fa4a0' });
  const plan = createLibraryCompilePlan([{ release, files }]);
  assert.match(new TextDecoder().decode(plan.files[`libraries/${release.sha256}/${path}`]), /namespace PLCMethods \{\n\s*static RuntimeError handle_COMMS\(/);
  assert.equal(new TextDecoder().decode(files[path]), source);
  assert.throws(() => createLibraryCompilePlan([{ release, files: { ...files, [path]: new TextEncoder().encode('unexpected') } }]), /Unexpected VovkPLCRuntime communications implementation/);
});

test('pinned Vovk runtime enables Pico EEPROM initialization and commit without changing cached files', () => {
  const condition = 'defined(ESP8266) || defined(ESP32) || defined(AIR105)';
  const source = Array.from({ length: 5 }, () => `#if ${condition}\n#endif`).join('\n');
  const path = 'src/tools/runtime-program.h';
  const files = { 'library.properties': new TextEncoder().encode('name=VovkPLCRuntime\nversion=0.1.0'), [path]: new TextEncoder().encode(source) };
  const release = /** @type {import('../packages/registry/src/library-catalog.js').LibraryRelease} */ ({
    id: 'archive/VovkPLCRuntime', provider: 'archive', name: 'VovkPLCRuntime', version: '0.1.0',
    sha256: '8a76dd3c169cc1065099c98831e2bd64e8c45d4b15002c6c4d19f8137e96066e'
  });
  const plan = createLibraryCompilePlan([{ release, files }]);
  const patched = new TextDecoder().decode(plan.files[`libraries/${release.sha256}/${path}`]);
  assert.equal(patched.split('|| defined(ARDUINO_ARCH_RP2040)').length - 1, 5);
  assert.equal(new TextDecoder().decode(files[path]), source);
  const other = createLibraryCompilePlan([{ release: { ...release, sha256: '0'.repeat(64) }, files }]);
  assert.equal(new TextDecoder().decode(other.files[`libraries/${'0'.repeat(64)}/${path}`]), source);
  assert.throws(() => createLibraryCompilePlan([{ release, files: { ...files, [path]: new TextEncoder().encode(source.replace(condition, 'defined(OTHER)')) } }]), /Unexpected VovkPLCRuntime EEPROM implementation/);
});

test('Node WASM build automatically imports a declared C source library and links its implementation', async (t) => {
  if (!await stat(llvmPath).catch(() => null)) { t.skip('LLVM WASM artifact is not cached'); return; }
  const root = await mkdtemp(join(tmpdir(), 'wicro-library-build-'));
  const archive = zipSync({
    'Counter/library.properties': new TextEncoder().encode('name=Counter\nversion=1.0.0\narchitectures=*'),
    'Counter/src/Counter.h': new TextEncoder().encode('int counter(void);'),
    'Counter/src/Counter.c': new TextEncoder().encode('#include <ProjectConfig.h>\nint counter_assembly(void);\nint counter(void) { return PROJECT_COUNTER_VALUE + counter_assembly(); }'),
    'Counter/src/CounterAssembly.S': new TextEncoder().encode('#include <ProjectConfig.h>\n#if PROJECT_COUNTER_VALUE != 23\n#error Missing project configuration\n#endif\n.syntax unified\n.thumb\n.global counter_assembly\n.thumb_func\ncounter_assembly:\n movs r0, #1\n bx lr\n')
  });
  const server = createServer((_request, response) => response.end(archive));
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/counter.zip`;
    const project = join(root, 'project');
    await mkdir(project);
    for (const name of ['startup.c', 'stm32f103cb.ld']) await writeFile(join(project, name), await readFile(`examples/stm32f103cb/bare-metal-blink/${name}`));
    await writeFile(join(project, 'main.c'), '#include <Counter.h>\nvolatile int result;\nint main(void) { result = counter(); for (;;) {} }');
    await writeFile(join(project, 'ProjectConfig.h'), '#define PROJECT_COUNTER_VALUE 23');
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ name: 'source-library', board: 'stm32f103cb', framework: 'bare-metal', build: { sources: ['main.c'] }, libraries: [{ provider: 'archive', name: 'Counter', version: '1.0.0', url, sha256: await sha256Bytes(archive) }] }));
    const storage = new NodeSdkStorage({ root: join(root, 'cache') });
    /** @param {string} path */
    const map = (path) => path.startsWith('registry/') ? resolve(path) : path;
    /** @type {import('../packages/core/src/index.js').WicroHostAdapter} */
    const host = {
      host: 'node', libraryStorage: storage,
      readFile: async (path, options) => options?.encoding === 'utf8' ? readFile(map(path), 'utf8') : readFile(map(path)),
      readdir: async (path) => readdir(map(path)),
      writeFile: async (path, data) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, data); }
    };
    const engine = createWicroEngine({ host, toolchain: new LlvmWasmToolchain({ llvmPath }) });
    const result = await engine.execute({ command: 'build', project, board: 'stm32f103cb' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const value = /** @type {any} */ (result.value);
    assert.equal(value.libraries[0].name, 'Counter');
    assert.ok(value.objects.some((/** @type {any} */ object) => object.path.endsWith('/Counter.c')));
    const elf = await readFile(value.elf);
    assert.ok(elf.includes(Buffer.from('counter')), 'ELF symbol table must contain the actual library implementation');
    const commands = JSON.parse(await readFile(value.compileCommands, 'utf8'));
    assert.ok(commands.some((/** @type {any} */ entry) => entry.file.endsWith('/Counter.c')));
    host.offline = true;
    const offline = await engine.execute({ command: 'build', project, board: 'stm32f103cb' });
    assert.equal(offline.ok, true, JSON.stringify(offline.diagnostics));
    assert.deepEqual(await readFile(value.elf), elf);
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
});

test('browser WASM object cache includes dependency header contents', async (t) => {
  if (!await stat(llvmPath).catch(() => null)) { t.skip('LLVM WASM artifact is not cached'); return; }
  const module = await WebAssembly.compile(Uint8Array.from(await readFile(llvmPath)).buffer);
  const toolchain = new BrowserLlvmWasmToolchain({ loadModule: async () => module });
  const source = '#include "value.h"\nint value(void) { return VALUE; }';
  const first = await toolchain.compileSource(source, 'riscv32', {}, { files: { 'value.h': '#define VALUE 1' } });
  const hit = await toolchain.compileSource(source, 'riscv32', {}, { files: { 'value.h': '#define VALUE 1' } });
  assert.equal(hit.cache, 'hit');
  const changed = await toolchain.compileSource(source, 'riscv32', {}, { files: { 'value.h': '#define VALUE 2' } });
  assert.equal(changed.cache, 'miss');
  assert.notDeepEqual(changed.object, first.object);
});

test('Node WASM object cache distinguishes SDK preopen directories', async (t) => {
  if (!await stat(llvmPath).catch(() => null)) { t.skip('LLVM WASM artifact is not cached'); return; }
  const root = await mkdtemp(join(tmpdir(), 'wicro-sdk-cache-key-'));
  try {
    const firstSdk = join(root, 'sdk-one'), secondSdk = join(root, 'sdk-two');
    await mkdir(firstSdk);
    await mkdir(secondSdk);
    await writeFile(join(firstSdk, 'value.h'), '#define VALUE 1');
    await writeFile(join(secondSdk, 'value.h'), '#define VALUE 2');
    const toolchain = new LlvmWasmToolchain({ llvmPath });
    const source = '#include <value.h>\nint value(void) { return VALUE; }';
    const options = { includeDirs: ['/sdk'], cacheDirectory: join(root, 'cache') };
    const first = await toolchain.compileSource(source, 'riscv32', {}, { ...options, preopens: { '/sdk': firstSdk } });
    const second = await toolchain.compileSource(source, 'riscv32', {}, { ...options, preopens: { '/sdk': secondSdk } });
    assert.equal(first.cache, 'miss');
    assert.equal(second.cache, 'miss');
    assert.notDeepEqual(second.object, first.object);
  } finally { await rm(root, { recursive: true, force: true }); }
});
