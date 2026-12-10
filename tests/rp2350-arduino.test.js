import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { rp2350Uf2ToBin, validateRp2350Image } from '../packages/runtime/src/rp2350-image.js';
import { picoArduinoPlatformAdapter } from '../packages/core/src/platform/pico-arduino.js';

test('Pico framework libraries compile Arduino source roots, not auxiliary files', async () => {
  const inventory = [
    'framework/cores/rp2040/main.cpp',
    'framework/libraries/LittleFS/src/LittleFS.h',
    'framework/libraries/LittleFS/src/lfs.c',
    'framework/libraries/LittleFS/lib/littlefs/lfs.c',
    'framework/libraries/LittleFS/lib/littlefs/runners/test_runner.c',
    'framework/libraries/Other/extras/firmware/src/Aux.h',
    'framework/libraries/Other/extras/firmware/src/aux.c'
  ];
  /** @type {Record<string, string>} */
  const files = {
    '/sdk/inventory.json': JSON.stringify(inventory),
    '/project/main.ino': '#include <LittleFS.h>\n#include <Aux.h>',
    '/sdk/framework/lib/core_inc.txt': '',
    '/sdk/framework/lib/rp2350/platform_inc.txt': '',
    '/sdk/framework/lib/platform_def.txt': '',
    '/sdk/framework/lib/rp2350/platform_def.txt': '',
    ...Object.fromEntries(inventory.map((path) => [`/sdk/${path}`, path.endsWith('/src/lfs.c') ? '#include "../lib/littlefs/lfs.c"' : '']))
  };
  const host = { host: /** @type {const} */ ('node'), sdkCacheDirectory: '/sdk', readFile: async (/** @type {string} */ path) => {
    if (!(path in files)) throw new Error(`Unexpected SDK file: ${path}`);
    return files[path];
  }, writeFile: async () => {} };
  const board = /** @type {import('../packages/core/src/platform/registry.js').BoardDescriptor} */ (/** @type {unknown} */ ({ id: 'pico', clockHz: 150000000, metadata: { picoArduino: { chip: 'rp2350', variant: 'pico2' }, flashCapacityBytes: 4194304 } }));
  const config = await picoArduinoPlatformAdapter.resolveCompileConfig({
    host, project: '/project', projectManifest: { build: { sources: ['main.ino'] } },
    board, libraryFiles: {}, sdk: { files: {}, includeDirs: [], archives: {}, linkerScripts: {} }
  });
  assert.ok(config.extraUnits);
  assert.ok(config.extraUnits.some((unit) => unit.name.includes('LittleFS_src_lfs_c')));
  assert.ok(config.extraUnits.some((unit) => unit.source.includes('"/sdk/framework/libraries/LittleFS/lib/littlefs/lfs.c"')));
  assert.ok(config.extraUnits.every((unit) => !/test_runner|extras|aux_c/.test(unit.name)));
  assert.ok(config.includeDirs.every((path) => !path.includes('/Other/')));
  const restricted = await picoArduinoPlatformAdapter.resolveCompileConfig({
    host, project: '/project', projectManifest: { build: { sources: ['main.ino'], picoFrameworkLibraryAllowlist: [] } },
    board, libraryFiles: {}, sdk: { files: {}, includeDirs: [], archives: {}, linkerScripts: {} }
  });
  assert.ok(restricted.extraUnits?.every((unit) => !unit.name.includes('LittleFS')));
  assert.ok(restricted.includeDirs.every((path) => !path.includes('/LittleFS/')));
  const allowed = await picoArduinoPlatformAdapter.resolveCompileConfig({
    host, project: '/project', projectManifest: { build: { sources: ['main.ino'], picoFrameworkLibraryAllowlist: ['LittleFS'] } },
    board, libraryFiles: {}, sdk: { files: {}, includeDirs: [], archives: {}, linkerScripts: {} }
  });
  assert.ok(allowed.extraUnits?.some((unit) => unit.name.includes('LittleFS_src_lfs_c')));
  await assert.rejects(() => picoArduinoPlatformAdapter.resolveCompileConfig({
    host, project: '/project', projectManifest: { build: { picoFrameworkLibraryAllowlist: 'LittleFS' } },
    board, libraryFiles: {}, sdk: { files: {}, includeDirs: [], archives: {}, linkerScripts: {} }
  }), /picoFrameworkLibraryAllowlist must be an array/);
});

for (const board of ['rp2350', 'rp2350-riscv', 'raspberry-pi-pico-2', 'raspberry-pi-pico-2-w']) {
  test(`RP2350 Arduino firmware and UF2: ${board}`, {
    skip: process.env.WICRO_RP2350_ARDUINO_BUILD !== '1' ? 'Set WICRO_RP2350_ARDUINO_BUILD=1 with the LLVM and Arduino-Pico SDK caches populated' : false,
    timeout: 120_000
  }, async () => {
    const project = await mkdtemp(join(tmpdir(), 'wicro-rp2350-arduino-'));
    try {
      await writeFile(join(project, 'main.ino'), await readFile('examples/arduino/serial-echo/main.ino'));
      await writeFile(join(project, 'wicro.json'), JSON.stringify({ board, framework: 'arduino', build: { sources: ['main.ino'], formats: ['rp2350-uf2'] } }));
      const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', `--project=${project}`, '--offline', '--json'], { encoding: 'utf8', timeout: 110_000 });
      assert.equal(build.status, 0, build.stdout + build.stderr);
      const result = JSON.parse(build.stdout);
      assert.equal(result.kind, 'firmware');
      assert.ok(result.elfBytes < 10 * 1024 * 1024, `Oversized ELF: ${result.elfBytes}`);
      const image = new Uint8Array(await readFile(result.bin));
      assert.equal(validateRp2350Image(image).architecture, board === 'rp2350-riscv' ? 'riscv32' : 'armv8m-mainline');
      const uf2 = new Uint8Array(await readFile(resolve(project, '.wicro/build/firmware.uf2')));
      assert.deepEqual(rp2350Uf2ToBin(uf2).subarray(0, image.length), image);
    } finally { await rm(project, { recursive: true, force: true }); }
  });
}