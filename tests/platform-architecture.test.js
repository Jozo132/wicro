import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import {
  createWicroEngine,
  createDefaultPlatformRegistry,
  WicroPlatformRegistry,
  intelHexFormatHandler,
  uf2FormatHandler,
  flatBinFormatHandler
} from '../packages/core/src/index.js';
import { LlvmWasmToolchain } from '../packages/runtime/src/index.js';
import { BrowserLlvmWasmToolchain, buildWasiDirectoryMap } from '../packages/runtime/src/browser-toolchain.js';
import { NodeSdkStorage, defaultWicroCacheDirectory } from '../packages/registry/src/node-cache.js';
import { SdkLifecycleManager, sha256Bytes } from '../packages/registry/src/sdk.js';
import { CompilerAssetManager } from '../packages/registry/src/compiler-assets.js';
import { applyPlatformIoSettings } from '../packages/core/src/platformio-settings.js';
import { buildNodeProject } from '../packages/wicro/src/node-build.js';
import { stm32BareMetalPlatformAdapter } from '../packages/core/src/platform/stm32.js';

const llvmPath = resolve('toolchain/llvm-wasm/cache/llvm.wasm');

test('STM32 explicit startup sources retain their language and preprocessing', async () => {
  for (const [path, language, flags] of [['startup.c', 'c', []], ['startup.cpp', 'c++', []], ['startup.s', 'assembly', []], ['startup.S', 'assembly', ['-x', 'assembler-with-cpp']]]) {
    const config = await stm32BareMetalPlatformAdapter.resolveCompileConfig(/** @type {any} */ ({
      host: { readFile: async () => 'startup' },
      board: { id: 'test', framework: 'bare-metal', clockHz: 8000000, build: { startupSource: `src/${path}` }, metadata: {} },
      project: 'project', projectManifest: {}, sourcePaths: [], sdk: { includeDirs: [] }
    }));
    assert.equal(config.extraUnits?.[0]?.language, language);
    assert.deepEqual(config.extraUnits?.[0]?.compilerFlags, ['-iquote', '/tmp/project/src', ...flags]);
  }
});

for (const board of ['stm32f103cb', 'stm32f103c8']) {
  test(`${board} CMSIS example builds with the genuine cached SDK`, { skip: process.env.WICRO_STM32_CMSIS_BUILD !== '1', timeout: 120000 }, async () => {
    const project = await mkdtemp(join(tmpdir(), 'wicro-cmsis-'));
    try {
      await cp('examples/stm32f103cb/cmsis-blink', project, { recursive: true });
      if (board === 'stm32f103c8') {
        const script = await readFile(join(project, 'stm32f103cb.ld'), 'utf8');
        await writeFile(join(project, 'stm32f103c8.ld'), script.replace('LENGTH = 128K', 'LENGTH = 64K'));
      }
      const result = await buildNodeProject({ project, board, llvmPath, offline: true });
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
      const value = /** @type {{framework:string,bin:string,elf:string}} */ (result.value);
      assert.equal(value.framework, 'cmsis');
      const bin = await readFile(value.bin);
      const elf = await readFile(value.elf);
      assert.ok(bin.length > 0);
      assert.ok(elf.includes(Buffer.from('SystemInit')));
      assert.ok(elf.includes(Buffer.from('SystemCoreClockUpdate')));
      assert.equal(elf.readUInt32LE(24), bin.readUInt32LE(4));
    } finally { await rm(project, { recursive: true, force: true }); }
  });
}

test('STM32F103CB HAL GPIO firmware links genuine selected SDK drivers', { skip: process.env.WICRO_STM32_CMSIS_BUILD !== '1', timeout: 120000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), 'wicro-stm32-hal-'));
  try {
    await cp('examples/stm32f103cb/cmsis-blink', project, { recursive: true });
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board: 'stm32f103cb', framework: 'stm32-hal', build: { sources: ['main.c'], stm32DriverSources: ['stm32f1xx_hal_gpio.c', 'stm32f1xx_hal_gpio_ex.c'] } }));
    await writeFile(join(project, 'stm32f1xx_hal_conf.h'), '#ifndef WICRO_HAL_CONF_H\n#define WICRO_HAL_CONF_H\n#define HAL_MODULE_ENABLED\n#define HAL_GPIO_MODULE_ENABLED\n#define HAL_RCC_MODULE_ENABLED\n#include "stm32f1xx_hal_gpio.h"\n#include "stm32f1xx_hal_rcc.h"\n#define assert_param(value) ((void)0U)\n#endif\n');
    await writeFile(join(project, 'main.c'), '#include "stm32f1xx_hal.h"\nint main(void) { __HAL_RCC_GPIOC_CLK_ENABLE(); GPIO_InitTypeDef config = { .Pin = GPIO_PIN_13, .Mode = GPIO_MODE_OUTPUT_PP, .Speed = GPIO_SPEED_FREQ_LOW }; HAL_GPIO_Init(GPIOC, &config); for (;;) HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_13); }');
    const result = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const value = /** @type {{framework:string,bin:string,elf:string}} */ (result.value);
    assert.equal(value.framework, 'stm32-hal');
    assert.ok((await readFile(value.bin)).length > 0);
    const elf = await readFile(value.elf);
    assert.ok(elf.includes(Buffer.from('HAL_GPIO_Init')));
    assert.ok(elf.includes(Buffer.from('HAL_GPIO_TogglePin')));
  } finally { await rm(project, { recursive: true, force: true }); }
});

test('STM32F103CB LL GPIO firmware links without a HAL configuration', { skip: process.env.WICRO_STM32_CMSIS_BUILD !== '1', timeout: 120000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), 'wicro-stm32-ll-'));
  try {
    await cp('examples/stm32f103cb/cmsis-blink', project, { recursive: true });
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board: 'stm32f103cb', framework: 'stm32-hal', build: { sources: ['main.c'], stm32DriverSources: ['stm32f1xx_ll_gpio.c'] } }));
    await writeFile(join(project, 'main.c'), '#include "stm32f1xx_ll_gpio.h"\n#include "stm32f1xx_ll_bus.h"\nint main(void) { LL_APB2_GRP1_EnableClock(LL_APB2_GRP1_PERIPH_GPIOC); LL_GPIO_InitTypeDef config; LL_GPIO_StructInit(&config); config.Pin = LL_GPIO_PIN_13; config.Mode = LL_GPIO_MODE_OUTPUT; LL_GPIO_Init(GPIOC, &config); for (;;) LL_GPIO_TogglePin(GPIOC, LL_GPIO_PIN_13); }');
    const result = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const value = /** @type {{elf:string}} */ (result.value);
    assert.ok((await readFile(value.elf)).includes(Buffer.from('LL_GPIO_Init')));
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board: 'stm32f103cb', framework: 'stm32-hal', build: { sources: ['main.c'] } }));
    await writeFile(join(project, 'main.c'), '#include "stm32f1xx_ll_gpio.h"\n#include "stm32f1xx_ll_bus.h"\nint main(void) { LL_APB2_GRP1_EnableClock(LL_APB2_GRP1_PERIPH_GPIOC); LL_GPIO_SetPinMode(GPIOC, LL_GPIO_PIN_13, LL_GPIO_MODE_OUTPUT); for (;;) LL_GPIO_TogglePin(GPIOC, LL_GPIO_PIN_13); }');
    const inlineResult = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(inlineResult.ok, true, JSON.stringify(inlineResult.diagnostics));
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board: 'stm32f103cb', framework: 'stm32-hal', build: { sources: ['main.c'], stm32DriverSources: ['../stm32f1xx_ll_gpio.c'] } }));
    const invalid = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(invalid.ok, false);
    assert.match(invalid.diagnostics?.[0]?.message ?? '', /build\.stm32DriverSources must list/);
  } finally { await rm(project, { recursive: true, force: true }); }
});

test('STM32F103CB CMSIS firmware matches between Node and browser WASM', { skip: process.env.WICRO_STM32_CMSIS_BUILD !== '1', timeout: 120000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), 'wicro-cmsis-parity-'));
  try {
    await cp('examples/stm32f103cb/cmsis-blink', project, { recursive: true });
    const nodeResult = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(nodeResult.ok, true, JSON.stringify(nodeResult.diagnostics));
    const sdkRoot = join(defaultWicroCacheDirectory(), 'stm32-f1-arduino-sdk-1.0.0');
    const systemSource = 'framework/system/Drivers/CMSIS/Device/ST/STM32F1xx/Source/Templates/system_stm32f1xx.c';
    /** @type {Array<[string,Uint8Array]>} */
    const sdkFiles = [[systemSource, await readFile(join(sdkRoot, systemSource))]];
    const collect = async (/** @type {string} */ relative) => {
      for (const entry of await readdir(join(sdkRoot, relative), { withFileTypes: true })) {
        const path = `${relative}/${entry.name}`;
        if (entry.isDirectory()) await collect(path);
        else if (entry.isFile() && /\.(h|hpp|inc)$/i.test(entry.name)) sdkFiles.push([path, await readFile(join(sdkRoot, path))]);
      }
    };
    for (const directory of ['clang/include', 'gcc/include', 'gcc/include-fixed', 'sysroot/include', 'cmsis/Core/Include', 'framework/system/Drivers/CMSIS/Device/ST/STM32F1xx/Include']) await collect(directory);
    /** @type {Array<[string,string|Uint8Array]>} */
    const entries = [['registry/stm32f103cb/package.json', await readFile('registry/stm32f103cb/package.json', 'utf8')]];
    for (const name of ['wicro.json', 'main.c', 'startup.c', 'stm32f103cb.ld']) entries.push([`project/${name}`, await readFile(join(project, name), 'utf8')]);
    const sdkPrefix = 'sdk-cache/stm32-f1';
    const store = new Map([...entries, ...sdkFiles.map(([name, bytes]) => /** @type {[string,Uint8Array]} */ ([`${sdkPrefix}/${name}`, bytes]))]);
    const module = await WebAssembly.compile(Uint8Array.from(await readFile(llvmPath)).buffer);
    const directory = buildWasiDirectoryMap(sdkFiles);
    const host = { ...createMemoryHost(store), sdkCacheDirectory: sdkPrefix, offline: true };
    const browser = createWicroEngine({ host, toolchain: new BrowserLlvmWasmToolchain({ loadModule: async () => module, resolvePreopen: async () => directory }) });
    const browserResult = await browser.execute({ command: 'build', project: 'project' });
    assert.equal(browserResult.ok, true, JSON.stringify(browserResult.diagnostics));
    const nodeValue = /** @type {{elf:string,bin:string}} */ (nodeResult.value);
    assert.equal(Buffer.compare(/** @type {Uint8Array} */ (store.get('project/.wicro/build/firmware.elf')), await readFile(nodeValue.elf)), 0);
    assert.equal(Buffer.compare(/** @type {Uint8Array} */ (store.get('project/.wicro/build/firmware.bin')), await readFile(nodeValue.bin)), 0);
  } finally { await rm(project, { recursive: true, force: true }); }
});

for (const [board, linker, flash, ram] of [['stm32f401rc', 'stm32f401rc.ld', '256K', '64K'], ['stm32-black-pill', 'stm32f411ce.ld', '512K', '128K']]) {
test(`${board} CMSIS and HAL GPIO firmware build with the genuine F4 SDK`, { skip: process.env.WICRO_STM32_CMSIS_BUILD !== '1', timeout: 120000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), 'wicro-stm32f4-'));
  try {
    await cp('examples/stm32f103cb/cmsis-blink', project, { recursive: true });
    const script = await readFile(join(project, 'stm32f103cb.ld'), 'utf8');
    await writeFile(join(project, linker), script.replace('LENGTH = 128K', `LENGTH = ${flash}`).replace('LENGTH = 20K', `LENGTH = ${ram}`));
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board, framework: 'cmsis', build: { sources: ['main.c'] } }));
    await writeFile(join(project, 'main.c'), '#include "stm32f4xx.h"\nint main(void) { RCC->AHB1ENR |= RCC_AHB1ENR_GPIOCEN; GPIOC->MODER = (GPIOC->MODER & ~(3UL << 26)) | (1UL << 26); for (;;) GPIOC->ODR ^= 1UL << 13; }');
    const cmsis = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(cmsis.ok, true, JSON.stringify(cmsis.diagnostics));
    const cmsisValue = /** @type {{elf:string,bin:string}} */ (cmsis.value);
    assert.equal((await readFile(cmsisValue.elf)).readUInt32LE(24), (await readFile(cmsisValue.bin)).readUInt32LE(4));
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board, framework: 'stm32-hal', build: { sources: ['main.c'], stm32DriverSources: ['stm32f4xx_hal_gpio.c'] } }));
    await writeFile(join(project, 'stm32f4xx_hal_conf.h'), '#ifndef WICRO_HAL_CONF_H\n#define WICRO_HAL_CONF_H\n#define HAL_MODULE_ENABLED\n#define HAL_GPIO_MODULE_ENABLED\n#define HAL_RCC_MODULE_ENABLED\n#include "stm32f4xx_hal_gpio.h"\n#include "stm32f4xx_hal_rcc.h"\n#define assert_param(value) ((void)0U)\n#endif\n');
    await writeFile(join(project, 'main.c'), '#include "stm32f4xx_hal.h"\nint main(void) { __HAL_RCC_GPIOC_CLK_ENABLE(); GPIO_InitTypeDef config = { .Pin = GPIO_PIN_13, .Mode = GPIO_MODE_OUTPUT_PP, .Speed = GPIO_SPEED_FREQ_LOW }; HAL_GPIO_Init(GPIOC, &config); for (;;) HAL_GPIO_TogglePin(GPIOC, GPIO_PIN_13); }');
    const hal = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(hal.ok, true, JSON.stringify(hal.diagnostics));
    assert.ok((await readFile(/** @type {{elf:string}} */ (hal.value).elf)).includes(Buffer.from('HAL_GPIO_Init')));
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board, framework: 'stm32-hal', build: { sources: ['main.c'], stm32DriverSources: ['stm32f4xx_ll_gpio.c'] } }));
    await writeFile(join(project, 'main.c'), '#include "stm32f4xx_ll_gpio.h"\n#include "stm32f4xx_ll_bus.h"\nint main(void) { LL_AHB1_GRP1_EnableClock(LL_AHB1_GRP1_PERIPH_GPIOC); LL_GPIO_InitTypeDef config; LL_GPIO_StructInit(&config); config.Pin = LL_GPIO_PIN_13; config.Mode = LL_GPIO_MODE_OUTPUT; LL_GPIO_Init(GPIOC, &config); for (;;) LL_GPIO_TogglePin(GPIOC, LL_GPIO_PIN_13); }');
    const ll = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(ll.ok, true, JSON.stringify(ll.diagnostics));
    assert.ok((await readFile(/** @type {{elf:string}} */ (ll.value).elf)).includes(Buffer.from('LL_GPIO_Init')));
  } finally { await rm(project, { recursive: true, force: true }); }
});
}

test('PlatformIO settings translate registry dependencies and reject unsupported behavior', () => {
  const project = { board: 'esp32-c3-supermini', framework: 'arduino' };
  const result = applyPlatformIoSettings(project, '[env]\nbuild_flags = -DBASE=1\n[env:demo]\nboard = lolin_c3_mini\nframework = arduino\nbuild_flags = ${env.build_flags} -DVALUE=42\nlib_deps =\n  knolleary/PubSubClient@^2.8\n');
  assert.deepEqual(result.build.flags, ['-DBASE=1', '-DVALUE=42']);
  assert.deepEqual(result.libraries, [{ provider: 'platformio', owner: 'knolleary', name: 'PubSubClient', version: '^2.8' }]);
  assert.throws(() => applyPlatformIoSettings(project, '[env:demo]\nextra_scripts = pre:unsafe.py'), /hooks/);
  assert.throws(() => applyPlatformIoSettings(project, '[env:demo]\nbuild_flags = !command'), /command-generated/);
  assert.throws(() => applyPlatformIoSettings(project, '[env:demo]\nboard_build.partitions = custom.csv'), /Unsupported PlatformIO setting/);
  assert.throws(() => applyPlatformIoSettings(project, '[env:demo]\nlib_deps = https://example.com/library.git'), /Unsupported PlatformIO library/);
  assert.throws(() => applyPlatformIoSettings(project, '[env:demo]\nbuild_flags = ${sysenv.SECRET}'), /Unsupported or cyclic/);
  assert.throws(() => applyPlatformIoSettings(project, '[env:demo]\nboard = another-board'), /does not match/);
});

test('Node and browser WASM compilers honor imported PlatformIO macros', async () => {
  const board = await readFile('registry/stm32f103cb/package.json', 'utf8');
  const startup = await readFile('examples/stm32f103cb/bare-metal-blink/startup.c', 'utf8');
  const linker = await readFile('examples/stm32f103cb/bare-metal-blink/stm32f103cb.ld', 'utf8');
  const entries = /** @type {[string, string|Uint8Array][]} */ ([
    ['registry/stm32f103cb/package.json', board],
    ['project/wicro.json', JSON.stringify({ board: 'stm32f103cb', framework: 'bare-metal', build: { sources: ['main.c'] } })],
    ['project/platformio.ini', '[env:firmware]\nboard = stm32f103cb\nbuild_flags = -DWICRO_PLATFORMIO_TEST=42\n'],
    ['project/main.c', '#if WICRO_PLATFORMIO_TEST != 42\n#error Missing PlatformIO macro\n#endif\nint main(void) { for (;;) {} }'],
    ['project/startup.c', startup],
    ['project/stm32f103cb.ld', linker]
  ]);
  const module = await WebAssembly.compile(Uint8Array.from(await readFile(llvmPath)).buffer);
  const toolchains = [new LlvmWasmToolchain({ llvmPath }), new BrowserLlvmWasmToolchain({ loadModule: async () => module })];
  for (const toolchain of toolchains) {
    const result = await createWicroEngine({ host: createMemoryHost(new Map(entries)), toolchain }).execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
});

test('Node and browser WASM builds resolve project-local headers and invalidate cached objects', async () => {
  const entries = /** @type {[string, string|Uint8Array][]} */ ([
    ['registry/stm32f103cb/package.json', await readFile('registry/stm32f103cb/package.json', 'utf8')],
    ['project/wicro.json', JSON.stringify({ board: 'stm32f103cb', framework: 'bare-metal', build: { sources: ['src/main.c', 'src/asm.S'], includeDirs: ['config'] } })],
    ['project/src/main.c', '#include "nested/config.h"\n#include <global.h>\n#include <shared.h>\nint asm_value(void);\nint main(void) { return LOCAL_VALUE + GLOBAL_VALUE + SHARED_VALUE + asm_value(); }'],
    ['project/src/asm.S', '#include "asm-config.h"\n#if ASM_VALUE != 7\n#error Missing assembly preprocessor definitions\n#endif\n.syntax unified\n.thumb\n.global asm_value\n.thumb_func\nasm_value:\n movs r0, #ASM_VALUE\n bx lr\n'],
    ['project/src/asm-config.h', '#define ASM_VALUE 7'],
    ['project/src/nested/config.h', '#include "../value.h"\n#define LOCAL_VALUE PROJECT_VALUE'],
    ['project/src/value.h', '#define PROJECT_VALUE 42'],
    ['project/global.h', '#define GLOBAL_VALUE 1'],
    ['project/config/shared.h', '#define SHARED_VALUE 2'],
    ['project/startup.c', await readFile('examples/stm32f103cb/bare-metal-blink/startup.c', 'utf8')],
    ['project/stm32f103cb.ld', await readFile('examples/stm32f103cb/bare-metal-blink/stm32f103cb.ld', 'utf8')]
  ]);
  const module = await WebAssembly.compile(Uint8Array.from(await readFile(llvmPath)).buffer);
  for (const toolchain of [new LlvmWasmToolchain({ llvmPath }), new BrowserLlvmWasmToolchain({ loadModule: async () => module })]) {
    const store = new Map(entries);
    const engine = createWicroEngine({ host: createMemoryHost(store), toolchain });
    const first = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(first.ok, true, JSON.stringify(first.diagnostics));
    const originalObject = new Uint8Array(/** @type {Uint8Array} */ (store.get('project/.wicro/build/main.o')));
    store.set('project/src/value.h', '#define PROJECT_VALUE 99');
    const second = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(second.ok, true, JSON.stringify(second.diagnostics));
    assert.notDeepEqual(store.get('project/.wicro/build/main.o'), originalObject);
  }
});

test('project headers do not prevent relative SDK header includes', async () => {
  const module = await WebAssembly.compile(Uint8Array.from(await readFile(llvmPath)).buffer);
  for (const toolchain of [new LlvmWasmToolchain({ llvmPath }), new BrowserLlvmWasmToolchain({ loadModule: async () => module })]) {
    const result = await toolchain.compileSource('#include "local.h"\n#include <vendor.h>\nint value = VENDOR_VALUE + LOCAL_VALUE;', 'armv7-m', {}, {
      includeDirs: ['sdk/framework/core', 'project'],
      compilerFlags: ['-iquote', '/tmp/project'],
      files: { 'project/local.h': '#define LOCAL_VALUE 1', 'sdk/framework/core/vendor.h': '#include <../../vendor-config.h>', 'sdk/vendor-config.h': '#define VENDOR_VALUE 42' }
    });
    assert.ok(result.object.length > 0);
  }
});

test('public Node build API compiles with WASM and honors PlatformIO macros', async () => {
  const project = await mkdtemp(join(tmpdir(), 'wicro-node-api-'));
  try {
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board: 'stm32f103cb', framework: 'bare-metal', build: { sources: ['main.c'] } }));
    await writeFile(join(project, 'platformio.ini'), '[env:firmware]\nboard = stm32f103cb\nbuild_flags = -DWICRO_PLATFORMIO_TEST=42\n');
    await writeFile(join(project, 'main.c'), '#if WICRO_PLATFORMIO_TEST != 42\n#error Missing PlatformIO macro\n#endif\nint main(void) { for (;;) {} }');
    await writeFile(join(project, 'startup.c'), await readFile('examples/stm32f103cb/bare-metal-blink/startup.c'));
    await writeFile(join(project, 'stm32f103cb.ld'), await readFile('examples/stm32f103cb/bare-metal-blink/stm32f103cb.ld'));
    const result = await buildNodeProject({ project, llvmPath, offline: true });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test('ESP32-C3 Wi-Fi firmware links with individually cached SDK archives', { skip: process.env.WICRO_ESP32_BUILD !== '1', timeout: 120000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), 'wicro-esp32-wifi-'));
  try {
    await mkdir(join(project, 'src'));
    await writeFile(join(project, 'wicro.json'), JSON.stringify({ board: 'esp32-c3-supermini', framework: 'arduino' }));
    await writeFile(join(project, 'src/main.cpp'), '#include <WiFi.h>\nstatic_assert(__is_same(int32_t, long), "ESP32 int32 ABI");\nstatic_assert(__is_same(uint32_t, unsigned long), "ESP32 uint32 ABI");\nstatic_assert(__is_same(int_least32_t, long), "ESP32 least32 ABI");\nstatic_assert(__is_same(uint_least32_t, unsigned long), "ESP32 unsigned least32 ABI");\nstatic_assert(__is_same(int_fast32_t, int), "ESP32 fast32 ABI");\nvoid setup() { WiFi.mode(WIFI_STA); IPAddress address(uint32_t(1)); }\nvoid loop() {}\n');
    const result = await buildNodeProject({ project, llvmPath, offline: process.env.WICRO_OFFLINE === '1' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.ok(/** @type {{bin?:string}} */ (result.value).bin);
    const elf = await readFile(/** @type {{elf:string}} */ (result.value).elf);
    const sectionTable = elf.readUInt32LE(32);
    const sectionSize = elf.readUInt16LE(46);
    const sectionCount = elf.readUInt16LE(48);
    const section = (/** @type {number} */ index) => sectionTable + index * sectionSize;
    let found = false;
    for (let index = 0; index < sectionCount; index++) {
      const header = section(index);
      if (elf.readUInt32LE(header + 4) !== 2) continue;
      const start = elf.readUInt32LE(header + 16);
      const end = start + elf.readUInt32LE(header + 20);
      const strings = elf.readUInt32LE(section(elf.readUInt32LE(header + 24)) + 16);
      const entrySize = elf.readUInt32LE(header + 36);
      for (let entry = start; entry < end; entry += entrySize) {
        const name = strings + elf.readUInt32LE(entry);
        if (elf.toString('utf8', name, elf.indexOf(0, name)) !== 'g_wifi_default_wpa_crypto_funcs') continue;
        const symbolSection = section(elf.readUInt16LE(entry + 14));
        assert.equal(elf.readUInt32LE(symbolSection + 4), 1, 'Wi-Fi crypto table must be initialized data, not BSS');
        const table = elf.readUInt32LE(symbolSection + 16) + elf.readUInt32LE(entry + 4) - elf.readUInt32LE(symbolSection + 12);
        assert.equal(elf.readUInt32LE(table), 108, 'Wi-Fi crypto table size');
        assert.equal(elf.readUInt32LE(table + 4), 1, 'Wi-Fi crypto table version');
        found = true;
      }
    }
    assert.ok(found, 'Wi-Fi crypto table symbol must be linked');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test('ESP32-C3 Wi-Fi firmware matches between Node and browser WASM', { skip: process.env.WICRO_ESP32_BUILD !== '1', timeout: 180000 }, async () => {
  const cache = defaultWicroCacheDirectory();
  const sdk = join(cache, 'esp32-c3-sdk-4.20017.260907');
  const sdkPrefix = 'sdk-cache/esp32-c3';
  /** @type {Array<[string,Uint8Array]>} */ const sdkFiles = [];
  const collect = async (/** @type {string} */ relative) => {
    for (const entry of await readdir(join(sdk, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await collect(path);
      else if (entry.isFile()) sdkFiles.push([path, await readFile(join(sdk, path))]);
    }
  };
  await collect('');
  /** @type {Array<[string,string|Uint8Array]>} */
  const entries = [
    ['registry/esp32-c3-supermini/package.json', await readFile('registry/esp32-c3-supermini/package.json', 'utf8')],
    ['registry/arduino-esp32-network/package.json', await readFile('registry/arduino-esp32-network/package.json', 'utf8')],
    ['registry/arduino-esp32-buses/package.json', await readFile('registry/arduino-esp32-buses/package.json', 'utf8')],
    ['project/wicro.json', JSON.stringify({ board: 'esp32-c3-supermini', framework: 'arduino' })],
    ['project/src/main.cpp', '#include <WiFi.h>\nstatic_assert(__is_same(int32_t, long), "ESP32 int32 ABI");\nstatic_assert(__is_same(uint32_t, unsigned long), "ESP32 uint32 ABI");\nstatic_assert(__is_same(int_least32_t, long), "ESP32 least32 ABI");\nstatic_assert(__is_same(uint_least32_t, unsigned long), "ESP32 unsigned least32 ABI");\nstatic_assert(__is_same(int_fast32_t, int), "ESP32 fast32 ABI");\nvoid setup() { WiFi.mode(WIFI_STA); IPAddress address(uint32_t(1)); }\nvoid loop() {}\n']
  ];
  const browserStore = new Map([...entries, ...sdkFiles.map(([name, bytes]) => /** @type {[string,Uint8Array]} */ ([`${sdkPrefix}/${name}`, bytes]))]);
  const nodeStore = new Map(entries);
  const storage = new NodeSdkStorage({ root: cache });
  const nodeHost = { ...createMemoryHost(nodeStore), host: /** @type {'node'} */ ('node'), libraryStorage: storage, sdkCacheDirectory: sdk, offline: true,
    readFile: async (/** @type {string} */ path, /** @type {{encoding?:'utf8'|'binary'}|undefined} */ options) => path.startsWith(`${sdk}/`) ? (options?.encoding === 'utf8' ? readFile(path, 'utf8') : readFile(path)) : createMemoryHost(nodeStore).readFile(path, options),
    readdir: async (/** @type {string} */ path) => path === sdk || path.startsWith(`${sdk}/`) ? readdir(path) : createMemoryHost(nodeStore).readdir(path) };
  const browserHost = { ...createMemoryHost(browserStore), libraryStorage: storage, sdkCacheDirectory: sdkPrefix, offline: true };
  const module = await WebAssembly.compile(await readFile(llvmPath));
  const directory = buildWasiDirectoryMap(sdkFiles);
  const node = createWicroEngine({ host: nodeHost, toolchain: new LlvmWasmToolchain({ llvmPath }) });
  const browser = createWicroEngine({ host: browserHost, toolchain: new BrowserLlvmWasmToolchain({ loadModule: async () => module, resolvePreopen: async () => directory }) });
  for (const engine of [node, browser]) {
    const result = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const extension of ['elf', 'bin']) {
    const nodeImage = /** @type {Uint8Array} */ (nodeStore.get(`project/.wicro/build/firmware.${extension}`));
    const browserImage = /** @type {Uint8Array} */ (browserStore.get(`project/.wicro/build/firmware.${extension}`));
    assert.equal(Buffer.compare(nodeImage, browserImage), 0);
  }
});

/** @param {Map<string, string|Uint8Array>} store */
const createMemoryHost = (store) => ({
  host: /** @type {'browser'} */ ('browser'),
  async readFile(/** @type {string} */ path, /** @type {{encoding?:'utf8'|'binary'}|undefined} */ options) {
    const value = store.get(path);
    if (value === undefined) throw new Error(`File not found: ${path}`);
    if (options?.encoding === 'utf8' && value instanceof Uint8Array) return new TextDecoder().decode(value);
    if (options?.encoding === 'binary' && typeof value === 'string') return new TextEncoder().encode(value);
    return value;
  },
  async readdir(/** @type {string} */ path) {
    const prefix = `${path.replace(/\/+$/, '')}/`;
    const names = new Set();
    for (const key of store.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const first = rest.split('/')[0];
      if (first) names.add(first);
    }
    if (names.size === 0) throw new Error(`Directory not found: ${path}`);
    return [...names].sort();
  },
  async writeFile(/** @type {string} */ path, /** @type {string|Uint8Array} */ data) {
    store.set(path, data);
  }
});

test('canonical platform registry supports registering custom architecture, platform, framework, format and programmer', () => {
  const registry = new WicroPlatformRegistry();
  registry
    .registerArchitecture({
      id: 'custom-arch',
      name: 'Custom 32-bit MCU',
      triple: 'riscv32-unknown-elf',
      elfMachine: 243,
      buildTargetArgs: () => ['--target=riscv32-unknown-elf']
    })
    .registerFramework({
      id: 'custom-fw',
      name: 'Custom Framework',
      supportedExtensions: ['.c'],
      prepareSources: ({ sourcePaths, sourceFiles }) => ({
        units: sourcePaths.map((p) => ({ path: p, source: sourceFiles[p] ?? '', language: 'c' }))
      }),
      defaultDefines: () => ['CUSTOM_FW=1']
    })
    .registerFirmwareFormat({
      id: 'custom-img',
      extension: '.img',
      description: 'Custom image format',
      convert: (elf) => new Uint8Array([0x57, 0x49, ...elf.subarray(0, 4)]),
      validate: (img) => ({ valid: img[0] === 0x57 && img[1] === 0x49, errors: [] })
    })
    .registerProgrammer({
      id: 'custom-prog',
      name: 'Custom Programmer',
      protocols: ['swd'],
      platforms: ['custom-platform']
    })
    .registerPlatform({
      id: 'custom-platform',
      family: 'custom',
      architectures: ['custom-arch'],
      frameworks: ['custom-fw'],
      defaultFirmwareFormat: 'custom-img',
      programmerId: 'custom-prog',
      matchesBoard: (board) => board.architecture === 'custom-arch',
      resolveCompileConfig: async () => ({ compilerFlags: [], includeDirs: [], defines: ['CUSTOM_FW=1'] }),
      prepareLinkPlan: async ({ compiledObjects }) => ({ objects: compiledObjects, firmwareFormat: 'custom-img' })
    });

  const summary = registry.summary();
  assert.deepEqual(summary.architectures, ['custom-arch']);
  assert.deepEqual(summary.platforms, ['custom-platform']);
  assert.deepEqual(summary.frameworks, ['custom-fw']);
  assert.deepEqual(summary.firmwareFormats, ['custom-img']);
  assert.deepEqual(summary.programmers, ['custom-prog']);
});

test('build rejects an unregistered framework instead of silently selecting another', async () => {
  const board = await readFile('registry/stm32f103cb/package.json', 'utf8');
  const store = new Map(/** @type {[string, string|Uint8Array][]} */ ([
    ['registry/stm32f103cb/package.json', board],
    ['project/wicro.json', JSON.stringify({ board: 'stm32f103cb', framework: 'unknown-rtos', build: { sources: ['main.c'] } })],
    ['project/main.c', 'int main(void) { return 0; }']
  ]));
  const engine = createWicroEngine({ host: createMemoryHost(store), toolchain: new LlvmWasmToolchain({ llvmPath }) });
  const result = await engine.execute({ command: 'build', project: 'project' });
  assert.equal(result.ok, false);
  assert.match(result.diagnostics?.[0]?.message ?? '', /No registered framework adapter for 'unknown-rtos'/);
});

test('ESP32-C3 rejects ESP-IDF until a real ESP-IDF recipe is available', async () => {
  const store = new Map(/** @type {[string, string|Uint8Array][]} */ ([
    ['registry/esp32-c3-supermini/package.json', await readFile('registry/esp32-c3-supermini/package.json', 'utf8')],
    ['project/wicro.json', JSON.stringify({ board: 'esp32-c3-supermini', framework: 'esp-idf' })],
    ['project/main.c', 'void app_main(void) {}']
  ]));
  const engine = createWicroEngine({ host: createMemoryHost(store), toolchain: new LlvmWasmToolchain({ llvmPath }) });
  const result = await engine.execute({ command: 'build', project: 'project' });
  assert.equal(result.ok, false);
  assert.match(result.diagnostics?.[0]?.message ?? '', /Framework 'esp-idf' is unavailable/);
});

test('FreeRTOS dynamic allocation links with the ARM runtime', { skip: process.env.WICRO_FREERTOS_BUILD !== '1' }, async () => {
  const fixture = 'tests/fixtures/freertos-stress';
  const config = (await readFile(`${fixture}/FreeRTOSConfig.h`, 'utf8'))
    .replace('#define configSUPPORT_STATIC_ALLOCATION 1', '#define configSUPPORT_STATIC_ALLOCATION 0');
  const store = new Map(/** @type {[string, string|Uint8Array][]} */ ([
    ['registry/stm32f401rc/package.json', await readFile('registry/stm32f401rc/package.json', 'utf8')],
    ['registry/freertos-kernel-sdk/package.json', await readFile('registry/freertos-kernel-sdk/package.json', 'utf8')],
    ['project/wicro.json', JSON.stringify({ board: 'stm32f401rc', framework: 'freertos', build: { sources: ['main.c'] } })],
    ['project/FreeRTOSConfig.h', config],
    ['project/startup.c', (await readFile(`${fixture}/startup.c`, 'utf8')).replace('[44] = TIM2_IRQHandler', '[44] = 0')],
    ['project/stm32f401rc.ld', await readFile(`${fixture}/stm32f401rc.ld`, 'utf8')],
    ['project/main.c', '#include "FreeRTOS.h"\n#include "task.h"\nvoid vApplicationStackOverflowHook(TaskHandle_t task, char *name) {(void)task;(void)name;for (;;) {}}\nstatic void task(void *argument) {(void)argument;for (;;) vTaskDelay(1);}\nint main(void) { xTaskCreate(task, "task", 128, 0, 1, 0); vTaskStartScheduler(); for (;;) {} }']
  ]));
  const cache = defaultWicroCacheDirectory();
  const host = { ...createMemoryHost(store), host: /** @type {'node'} */ ('node'), libraryStorage: new NodeSdkStorage({ root: cache }), sdkCacheDirectory: join(cache, 'stm32-f4-arduino-sdk-1.0.0'), offline: true };
  const engine = createWicroEngine({ host, toolchain: new LlvmWasmToolchain({ llvmPath }) });
  const result = await engine.execute({ command: 'build', project: 'project' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.ok(/** @type {Uint8Array} */ (store.get('project/.wicro/build/firmware.bin')).length > 1000);
});

test('FreeRTOS STM32 firmware matches between Node and browser WASM', { skip: process.env.WICRO_FREERTOS_BUILD !== '1', timeout: 300000 }, async () => {
  const fixture = 'tests/fixtures/freertos-stress';
  /** @type {[string, string|Uint8Array][]} */
  const entries = [['registry/stm32f401rc/package.json', await readFile('registry/stm32f401rc/package.json', 'utf8')]];
  entries.push(['registry/freertos-kernel-sdk/package.json', await readFile('registry/freertos-kernel-sdk/package.json', 'utf8')]);
  for (const name of ['wicro.json', 'main.c', 'startup.c', 'stm32f401rc.ld', 'FreeRTOSConfig.h']) entries.push([`project/${name}`, await readFile(`${fixture}/${name}`, 'utf8')]);
  const cache = defaultWicroCacheDirectory();
  const sdk = join(cache, 'stm32-f4-arduino-sdk-1.0.0');
  /** @type {[string, Uint8Array][]} */
  const sdkFiles = [];
  const collect = async (/** @type {string} */ relative) => {
    for (const entry of await readdir(join(sdk, relative), { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await collect(path);
      else if (entry.isFile()) sdkFiles.push([path, await readFile(join(sdk, path))]);
    }
  };
  await collect('gcc/include');
  await collect('sysroot/include');
  await collect('lib');
  const directory = buildWasiDirectoryMap(sdkFiles);
  const module = await WebAssembly.compile(await readFile(llvmPath));
  const nodeStore = new Map(entries), browserStore = new Map(entries);
  const storage = new NodeSdkStorage({ root: cache });
  const makeHost = (/** @type {Map<string,string|Uint8Array>} */ store, /** @type {'node'|'browser'} */ kind) => ({ ...createMemoryHost(store), host: kind, libraryStorage: storage, sdkCacheDirectory: sdk, offline: true });
  const node = createWicroEngine({ host: makeHost(nodeStore, 'node'), toolchain: new LlvmWasmToolchain({ llvmPath }) });
  const browser = createWicroEngine({ host: makeHost(browserStore, 'browser'), toolchain: new BrowserLlvmWasmToolchain({ loadModule: async () => module, resolvePreopen: async () => directory }) });
  for (const engine of [node, browser]) {
    const result = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const extension of ['elf', 'bin']) {
    const nodeImage = /** @type {Uint8Array} */ (nodeStore.get(`project/.wicro/build/firmware.${extension}`));
    const browserImage = /** @type {Uint8Array} */ (browserStore.get(`project/.wicro/build/firmware.${extension}`));
    assert.equal(Buffer.compare(nodeImage, browserImage), 0);
  }
});

test('Node.js and Browser WASI produce byte-for-byte identical STM32F103CB ELF, BIN, HEX and UF2 firmware', async () => {
  const projectRoot = resolve('examples/stm32f103cb/bare-metal-blink');
  const boardJson = await readFile(resolve('registry/stm32f103cb/package.json'), 'utf8');
  const wicroJson = await readFile(join(projectRoot, 'wicro.json'), 'utf8');
  const mainC = await readFile(join(projectRoot, 'main.c'), 'utf8');
  const startupC = await readFile(join(projectRoot, 'startup.c'), 'utf8');
  const linkerLd = await readFile(join(projectRoot, 'stm32f103cb.ld'), 'utf8');

  const baseFiles = () => new Map(/** @type {[string, string|Uint8Array][]} */ ([
    ['registry/stm32f103cb/package.json', boardJson],
    ['project/wicro.json', wicroJson],
    ['project/main.c', mainC],
    ['project/startup.c', startupC],
    ['project/stm32f103cb.ld', linkerLd]
  ]));

  // 1. Node.js WASI build
  const nodeStore = baseFiles();
  const nodeEngine = createWicroEngine({
    host: { ...createMemoryHost(nodeStore), host: 'node' },
    platforms: createDefaultPlatformRegistry(),
    toolchain: new LlvmWasmToolchain({ llvmPath })
  });
  const nodeResult = await nodeEngine.execute({ command: 'build', project: 'project', formats: ['hex', 'uf2'] });
  assert.equal(nodeResult.ok, true, JSON.stringify(nodeResult.diagnostics));

  // 2. Browser WASI (@bjorn3/browser_wasi_shim) build using the exact same shared engine
  const wasmBytes = await readFile(llvmPath);
  const compiledModule = await WebAssembly.compile(wasmBytes);
  const browserStore = baseFiles();
  const browserToolchain = new BrowserLlvmWasmToolchain({ loadModule: async () => compiledModule });
  const browserEngine = createWicroEngine({
    host: createMemoryHost(browserStore),
    platforms: createDefaultPlatformRegistry(),
    toolchain: /** @type {any} */ (browserToolchain)
  });
  const browserResult = await browserEngine.execute({ command: 'build', project: 'project', formats: ['hex', 'uf2'] });
  assert.equal(browserResult.ok, true, JSON.stringify(browserResult.diagnostics));

  const nodeElf = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.elf'));
  const browserElf = /** @type {Uint8Array} */ (browserStore.get('project/.wicro/build/firmware.elf'));
  const nodeBin = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.bin'));
  const browserBin = /** @type {Uint8Array} */ (browserStore.get('project/.wicro/build/firmware.bin'));
  const nodeHex = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.hex'));
  const browserHex = /** @type {Uint8Array} */ (browserStore.get('project/.wicro/build/firmware.hex'));
  const nodeUf2 = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.uf2'));
  const browserUf2 = /** @type {Uint8Array} */ (browserStore.get('project/.wicro/build/firmware.uf2'));

  assert.ok(nodeElf.length > 52 && browserElf.length > 52);
  assert.equal(Buffer.compare(nodeElf, browserElf), 0, 'Node and Browser ELF outputs must match byte-for-byte');
  assert.equal(Buffer.compare(nodeBin, browserBin), 0, 'Node and Browser BIN outputs must match byte-for-byte');
  assert.equal(Buffer.compare(nodeHex, browserHex), 0, 'Node and Browser HEX outputs must match byte-for-byte');
  assert.equal(Buffer.compare(nodeUf2, browserUf2), 0, 'Node and Browser UF2 outputs must match byte-for-byte');
  assert.equal((await flatBinFormatHandler.validate(nodeBin)).valid, true);
  assert.equal((await intelHexFormatHandler.validate(nodeHex)).valid, true);
  assert.equal((await uf2FormatHandler.validate(nodeUf2)).valid, true);
});

test('SDK & compiler cache: atomic install, concurrent deduplication, corruption recovery, invalidation and offline reuse', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'wicro-cache-lifecycle-'));
  try {
    const storage = new NodeSdkStorage({ root: tempRoot });
    const payloadV1 = zipSync({ 'include/demo.h': new TextEncoder().encode('#define DEMO_V 1\n') });
    const shaV1 = await sha256Bytes(payloadV1);
    const payloadV2 = zipSync({ 'include/demo.h': new TextEncoder().encode('#define DEMO_V 2\n') });
    const shaV2 = await sha256Bytes(payloadV2);

    let fetchCount = 0;
    let failNext = true;
    /** @type {typeof fetch} */
    const mockFetch = async (url) => {
      fetchCount++;
      if (String(url).includes('bad-mirror')) throw new Error('Simulated network interruption');
      if (failNext) {
        return new Response(new Uint8Array([0x00, 0x01, 0x02]), { status: 200 }); // Corrupted truncated download
      }
      const body = String(url).includes('v2') ? payloadV2 : payloadV1;
      return new Response(body, { status: 200 });
    };

    const manager = new SdkLifecycleManager({ storage, fetch: mockFetch });
    const manifestV1 = {
      name: 'demo-sdk',
      version: '1.0.0',
      kind: /** @type {'platform'} */ ('platform'),
      description: 'Demo SDK',
      license: 'MIT',
      metadata: {
        distribution: {
          url: 'https://bad-mirror.invalid/demo-v1.zip',
          mirrors: ['https://good-mirror.invalid/demo-v1.zip'],
          archiveType: 'zip',
          sha256: shaV1
        }
      }
    };

    // 1. Interrupted/corrupted download fails cleanly with no leftover staging dir
    await assert.rejects(() => manager.ensure(manifestV1), /SHA-256 mismatch/);
    const afterFailEntries = await readdir(tempRoot).catch(() => []);
    assert.equal(afterFailEntries.some((name) => name.includes('.staging-')), false, 'staging directory must be cleaned up on failure');

    // 2. Concurrent installation deduplicates network download and commits atomically
    failNext = false;
    fetchCount = 0;
    const [r1, r2] = await Promise.all([manager.ensure(manifestV1), manager.ensure(manifestV1)]);
    assert.equal(r1.cache, 'downloaded');
    assert.equal(r2.cache, 'downloaded');
    assert.equal(r1.sha256, shaV1);
    assert.equal(fetchCount, 4, '3 retries on bad mirror + 1 successful fetch on good mirror, shared across concurrent callers');

    // 3. Offline rebuild succeeds with zero network access
    const offlineManager = new SdkLifecycleManager({
      storage,
      fetch: async () => { throw new Error('Network disabled in offline mode'); }
    });
    const cached = await offlineManager.ensure(manifestV1, { offline: true });
    assert.equal(cached.cache, 'cache-hit');

    // 4. Cache invalidation when manifest SHA-256 changes
    const manifestUpdatedSha = {
      ...manifestV1,
      metadata: {
        distribution: {
          url: 'https://good-mirror.invalid/demo-v2.zip',
          archiveType: 'zip',
          sha256: shaV2
        }
      }
    };
    const updated = await manager.ensure(manifestUpdatedSha);
    assert.equal(updated.cache, 'downloaded');
    assert.equal(updated.sha256, shaV2);
    assert.equal(await storage.readText('demo-sdk-1.0.0/include/demo.h'), '#define DEMO_V 2\n');

    // 5. CompilerAssetManager offline mode fails closed on missing compiler, succeeds on cached compiler
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const wasmSha = await sha256Bytes(wasmBytes);
    const compilerManifest = {
      name: 'demo-llvm',
      version: '1.0.0',
      artifacts: {
        clang: {
          url: 'https://good-mirror.invalid/llvm.wasm',
          uncompressedSha256: wasmSha,
          filename: 'llvm.wasm'
        }
      }
    };
    const compilerManager = new CompilerAssetManager({
      storage,
      fetch: async () => new Response(wasmBytes, { status: 200 })
    });
    await assert.rejects(() => compilerManager.ensure(compilerManifest, { offline: true }), /offline mode/);
    const installedCompiler = await compilerManager.ensure(compilerManifest);
    assert.equal(installedCompiler.cache, 'downloaded');
    const offlineCompiler = new CompilerAssetManager({
      storage,
      fetch: async () => { throw new Error('Network disabled'); }
    });
    const hitCompiler = await offlineCompiler.ensure(compilerManifest, { offline: true });
    assert.equal(hitCompiler.cache, 'cache-hit');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('RP2040-Zero ELF, boot2 CRC BIN and UF2 match between Node WASI and browser WASI', async () => {
  /** @type {[string,string|Uint8Array][]} */
  const entries = [['registry/rp2040-zero/package.json', await readFile('registry/rp2040-zero/package.json', 'utf8')]];
  for (const name of ['wicro.json', 'main.c', 'boot2.s', 'rp2040.ld']) entries.push([`project/${name}`, await readFile(`examples/rp2040-zero/usb-heartbeat/${name}`, 'utf8')]);
  const nodeStore = new Map(entries), browserStore = new Map(entries);
  const module = await WebAssembly.compile(await readFile(llvmPath));
  const engines = [
    createWicroEngine({ host: { ...createMemoryHost(nodeStore), host: 'node' }, toolchain: new LlvmWasmToolchain({ llvmPath }) }),
    createWicroEngine({ host: createMemoryHost(browserStore), toolchain: /** @type {any} */ (new BrowserLlvmWasmToolchain({ loadModule: async () => module })) })
  ];
  for (const engine of engines) {
    const result = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const extension of ['elf', 'bin', 'uf2']) assert.equal(Buffer.compare(/** @type {Uint8Array} */ (nodeStore.get(`project/.wicro/build/firmware.${extension}`)), /** @type {Uint8Array} */ (browserStore.get(`project/.wicro/build/firmware.${extension}`))), 0);
  const { validateRp2040Image, rp2040Uf2ToBin } = await import('../packages/runtime/src/rp2040-image.js');
  const image = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.bin'));
  assert.equal(validateRp2040Image(image).valid, true);
  const decoded = rp2040Uf2ToBin(/** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.uf2')));
  assert.deepEqual(decoded.subarray(0, image.length), image);
});

test('STM32F103C8 SWD firmware ELF/BIN/HEX matches between Node and browser WASI', async () => {
  /** @type {[string,string|Uint8Array][]} */
  const entries = [['registry/stm32f103c8/package.json', await readFile('registry/stm32f103c8/package.json', 'utf8')]];
  for (const name of ['wicro.json', 'main.c', 'startup.c', 'stm32f103c8.ld']) entries.push([`project/${name}`, await readFile(`examples/stm32f103c8/swd-heartbeat/${name}`, 'utf8')]);
  const nodeStore = new Map(entries), browserStore = new Map(entries);
  const module = await WebAssembly.compile(await readFile(llvmPath));
  const engines = [
    createWicroEngine({ host: { ...createMemoryHost(nodeStore), host: 'node' }, toolchain: new LlvmWasmToolchain({ llvmPath }) }),
    createWicroEngine({ host: createMemoryHost(browserStore), toolchain: /** @type {any} */ (new BrowserLlvmWasmToolchain({ loadModule: async () => module })) })
  ];
  for (const engine of engines) {
    const result = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const extension of ['elf', 'bin', 'hex']) assert.equal(Buffer.compare(/** @type {Uint8Array} */ (nodeStore.get(`project/.wicro/build/firmware.${extension}`)), /** @type {Uint8Array} */ (browserStore.get(`project/.wicro/build/firmware.${extension}`))), 0);
  const { validateStm32F103Image } = await import('../packages/programmers/src/stlink.js');
  assert.ok(validateStm32F103Image(/** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.bin'))).reset & 1);
});

test('Original ESP32 LX6 firmware matches between Node/browser WASI and parses with esptool-js', async () => {
  /** @type {[string,string|Uint8Array][]} */
  const entries = [['registry/esp32-original-bare-metal/package.json', await readFile('registry/esp32-original-bare-metal/package.json', 'utf8')]];
  for (const name of ['wicro.json', 'main.c', 'startup.s', 'esp32.ld']) entries.push([`project/${name}`, await readFile(`examples/esp32-original/bare-metal-heartbeat/${name}`, 'utf8')]);
  const nodeStore = new Map(entries), browserStore = new Map(entries);
  const module = await WebAssembly.compile(await readFile(llvmPath));
  const engines = [
    createWicroEngine({ host: { ...createMemoryHost(nodeStore), host: 'node' }, toolchain: new LlvmWasmToolchain({ llvmPath }) }),
    createWicroEngine({ host: createMemoryHost(browserStore), toolchain: /** @type {any} */ (new BrowserLlvmWasmToolchain({ loadModule: async () => module })) })
  ];
  for (const engine of engines) {
    const result = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const extension of ['elf', 'bin']) assert.equal(Buffer.compare(/** @type {Uint8Array} */ (nodeStore.get(`project/.wicro/build/firmware.${extension}`)), /** @type {Uint8Array} */ (browserStore.get(`project/.wicro/build/firmware.${extension}`))), 0);
  const { validateEsp32OriginalImage } = await import('../packages/runtime/src/esp32-original-image.js');
  const image = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.bin'));
  const info = validateEsp32OriginalImage(image);
  const { ESP32FirmwareImage } = await import('esptool-js/lib/image/esp32.js');
  const { ESP32ROM } = await import('esptool-js/lib/targets/esp32.js');
  const parsed = new ESP32FirmwareImage(new ESP32ROM());
  await parsed.loadFromFile(image);
  assert.equal(parsed.entrypoint, info.entry);
  assert.equal(parsed.segments.length, info.segmentCount);
  assert.equal(parsed.checksum, info.checksum);
  assert.equal(parsed.appendDigest, false);
  assert.equal(parsed.chipId, 0);
  const bad = image.slice(); bad[bad.length - 1] ^= 1;
  assert.throws(() => validateEsp32OriginalImage(bad), /checksum/);
  const other = image.slice(); other[12] = 5;
  assert.throws(() => validateEsp32OriginalImage(other), /header/);
  const entry = image.slice(); new DataView(entry.buffer).setUint32(4, 0x40000000, true);
  assert.throws(() => validateEsp32OriginalImage(entry), /executable IRAM/);
});

test('ESP8266 bare-metal ELF and ROM image match between Node WASI and browser WASI', async () => {
  const project = resolve('examples/esp8266/bare-metal-heartbeat');
  const board = await readFile('registry/esp8266-bare-metal/package.json', 'utf8');
  /** @type {[string,string|Uint8Array][]} */
  const entries = [['registry/esp8266-bare-metal/package.json', board]];
  for (const name of ['wicro.json', 'main.c', 'startup.s', 'esp8266.ld']) entries.push([`project/${name}`, await readFile(join(project, name), 'utf8')]);
  const nodeStore = new Map(entries), browserStore = new Map(entries);
  const nodeEngine = createWicroEngine({ host: { ...createMemoryHost(nodeStore), host: 'node' }, toolchain: new LlvmWasmToolchain({ llvmPath }) });
  const module = await WebAssembly.compile(await readFile(llvmPath));
  const browserEngine = createWicroEngine({ host: createMemoryHost(browserStore), toolchain: /** @type {any} */ (new BrowserLlvmWasmToolchain({ loadModule: async () => module })) });
  for (const engine of [nodeEngine, browserEngine]) {
    const result = await engine.execute({ command: 'build', project: 'project' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const extension of ['elf', 'bin']) assert.equal(Buffer.compare(/** @type {Uint8Array} */ (nodeStore.get(`project/.wicro/build/firmware.${extension}`)), /** @type {Uint8Array} */ (browserStore.get(`project/.wicro/build/firmware.${extension}`))), 0);
  const image = /** @type {Uint8Array} */ (nodeStore.get('project/.wicro/build/firmware.bin'));
  const { validateEsp8266Image } = await import('../packages/runtime/src/esp8266-image.js');
  assert.equal(validateEsp8266Image(image).segmentCount, 2);
  const { ESP8266ROMFirmwareImage } = await import('esptool-js/lib/image/esp8266.js');
  const { ESP8266ROM } = await import('esptool-js/lib/targets/esp8266.js');
  const parsed = new ESP8266ROMFirmwareImage(new ESP8266ROM(), image);
  assert.equal(parsed.entrypoint, validateEsp8266Image(image).entry);
  const badChecksum = image.slice(); badChecksum[badChecksum.length - 1] ^= 1;
  assert.throws(() => validateEsp8266Image(badChecksum), /checksum/);
  const badEntry = image.slice(); new DataView(badEntry.buffer).setUint32(4, 0x40000000, true);
  assert.throws(() => validateEsp8266Image(badEntry), /executable IRAM/);
  assert.throws(() => validateEsp8266Image(image.subarray(0, image.length - 16)), /truncated|checksum/);
});
