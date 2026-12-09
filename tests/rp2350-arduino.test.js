import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { rp2350Uf2ToBin, validateRp2350Image } from '../packages/runtime/src/rp2350-image.js';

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