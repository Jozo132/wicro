import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

test('cortex-emu Cortex-M4 reset and single-step', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const directory = process.env.CORTEX_EMU_DIR;
  assert.ok(directory, 'Set CORTEX_EMU_DIR to a built cortex-emu checkout');
  const { default: CortexEmu } = await import(pathToFileURL(resolve(directory, 'wasm/cortex_emu.js')).href);
  const emulator = await new CortexEmu(resolve(directory, 'wasm/dist/cortex_emu.wasm')).initialize();
  const handle = emulator.create();
  assert.ok(handle, 'Emulator allocation failed');
  try {
    emulator.configure(handle, CortexEmu.CORE_M4, 0x08000000, 262144, 0x20000000, 65536, 84000000);
    const firmware = Buffer.alloc(16);
    firmware.writeUInt32LE(0x20010000, 0);
    firmware.writeUInt32LE(0x08000009, 4);
    firmware.writeUInt16LE(0x202a, 8);
    firmware.writeUInt16LE(0x3001, 10);
    firmware.writeUInt16LE(0xe7fe, 12);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    assert.equal(emulator.getReg(handle, 13), 0x20010000);
    assert.equal(emulator.getReg(handle, 15), 0x08000008);
    assert.ok(emulator.step(handle) > 0);
    assert.equal(emulator.getReg(handle, 0), 42);
    assert.ok(emulator.step(handle) > 0);
    assert.equal(emulator.getReg(handle, 0), 43);
    emulator.addBreakpoint(handle, 0x0800000c);
    assert.equal(emulator.step(handle), 0);
    assert.equal(emulator.isBreakpointHit(handle), true);
    assert.equal(emulator.getReg(handle, 15), 0x0800000c);
    assert.equal(emulator.getFaultCount(handle), 0);
  } finally {
    emulator.destroy(handle);
  }
});

test('cortex-emu loads and steps a Wicro-built STM32F401RC image', { skip: process.env.WICRO_CORTEX_EMU !== '1', timeout: 300000 }, async () => {
  const directory = process.env.CORTEX_EMU_DIR;
  assert.ok(directory, 'Set CORTEX_EMU_DIR to a built cortex-emu checkout');
  const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', '--project=examples/stm32f401rc/arduino-usb-heartbeat', '--offline', '--json'], { encoding: 'utf8', timeout: 240000 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const result = JSON.parse(build.stdout);
  const firmware = await readFile(result.bin);
  const { default: CortexEmu } = await import(pathToFileURL(resolve(directory, 'wasm/cortex_emu.js')).href);
  const emulator = await new CortexEmu(resolve(directory, 'wasm/dist/cortex_emu.wasm')).initialize();
  const handle = emulator.create();
  assert.ok(handle, 'Emulator allocation failed');
  try {
    emulator.configure(handle, CortexEmu.CORE_M4, 0x08000000, 262144, 0x20000000, 65536, 84000000);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    assert.equal(emulator.getReg(handle, 13), firmware.readUInt32LE(0));
    assert.equal(emulator.getReg(handle, 15), firmware.readUInt32LE(4) & 0xfffffffe);
    assert.ok(emulator.step(handle) > 0);
    assert.equal(emulator.getFaultCount(handle), 0);
  } finally {
    emulator.destroy(handle);
  }
});