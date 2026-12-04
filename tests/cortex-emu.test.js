import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { usb } from 'usb';

/** @type {['read'|'write'|'write8', number, number][]} */
const gpioOperations = [
  ['read', 0x40023800, 0x83],
  ['write', 0x40023800, 0x83],
  ['read', 0x40023800, 0x83],
  ['write', 0x40023808, 0],
  ['read', 0x40023808, 0],
  ['write', 0x40023804, 0x24003010],
  ['read', 0x40023804, 0],
  ['write', 0x40023804, 0x07012a08],
  ['read', 0x40023804, 0],
  ['write', 0x42470060, 1],
  ['read', 0x40023800, 0x03000083],
  ['write', 0x40023c00, 2],
  ['write', 0x40023808, 0x1c00],
  ['read', 0x40023808, 0],
  ['write', 0x40023808, 0xfc00],
  ['read', 0x40023808, 0],
  ['write', 0x40023808, 0xfc02],
  ['read', 0x40023808, 0],
  ['write', 0x40023808, 0xfc00],
  ['read', 0x40023808, 0],
  ['write', 0x40023808, 0],
  ['write', 0x42470060, 0],
  ['read', 0x40023800, 0x03000083],
  ['write', 0x40023c00, 0],
  ['write', 0x40023804, 0x24003010],
  ['read', 0x40023804, 0],
  ['write', 0x4002380c, 0x00bf0000],
  ['read', 0x4002380c, 0],
  ['read', 0x40023840, 0],
  ['write', 0x40023840, 0x10000000],
  ['read', 0x40023840, 0],
  ['read', 0x40007000, 0],
  ['write', 0x40007000, 0x8000],
  ['read', 0x40007000, 0],
  ['read', 0x40023844, 0],
  ['write', 0x40023844, 0x4000],
  ['read', 0x40023844, 0],
  ['read', 0x40023830, 0],
  ['write', 0x40023830, 0x1000],
  ['read', 0x40023830, 0],
  ['read', 0x40023c00, 0],
  ['write', 0x40023c00, 0x200],
  ['read', 0x40023c00, 0],
  ['write', 0x40023c00, 0x600],
  ['read', 0x40023c00, 0],
  ['write', 0x40023c00, 0x700],
  ['read', 0x40023c00, 0],
  ['write8', 0x40023c00, 0xffffff02],
  ['read', 0x40023c00, 0],
  ['write8', 0x40023c00, 0],
  ['read', 0x40023c00, 0],
  ['write', 0x40023830, 0x1007],
  ['read', 0x40020000, 0],
  ['read', 0x40020008, 0],
  ['read', 0x4002000c, 0],
  ['write', 0x40020000, 0xa8000001],
  ['read', 0x40020000, 0],
  ['write', 0x40020018, 1],
  ['read', 0x40020014, 0],
  ['write', 0x40020018, 0x10000],
  ['write', 0x40020000, 0xa8000000],
  ['read', 0x40020400, 0],
  ['read', 0x40020408, 0],
  ['read', 0x4002040c, 0],
  ['write', 0x40020400, 0x281],
  ['read', 0x40020400, 0],
  ['write', 0x40020418, 1],
  ['read', 0x40020414, 0],
  ['write', 0x40020418, 0x10000],
  ['write', 0x40020400, 0x280],
  ['write', 0x40023830, 0],
  ['write', 0x40020814, 0x2000],
  ['write', 0x40023830, 4],
  ['read', 0x40020814, 0],
  ['write', 0x40020800, 0x04000000],
  ['write', 0x40020808, 0x08000000],
  ['write', 0x4002080c, 0x04000000],
  ['read', 0x40020800, 0],
  ['read', 0x40020808, 0],
  ['read', 0x4002080c, 0],
  ['write', 0x40020818, 0x2000],
  ['read', 0x40020810, 0x2000],
  ['read', 0x40020814, 0],
  ['write', 0x40020818, 0x20000000],
  ['read', 0x40020810, 0x2000],
  ['read', 0x40020814, 0],
  ['write', 0x40020818, 0x20002000],
  ['read', 0x40020814, 0],
  ['write', 0x40023830, 0],
  ['write', 0x40020814, 0],
  ['write', 0x40023830, 4],
  ['read', 0x40020814, 0]
];

/** @type {['read'|'write', number, number][]} */
const crcOperations = [
  ['read', 0x40023000, 0],
  ['read', 0x40023004, 0],
  ['read', 0x40023008, 0],
  ['write', 0x40023000, 0x12345678],
  ['write', 0x40023830, 0x1000],
  ['read', 0x40023000, 0],
  ['read', 0x40023004, 0],
  ['read', 0x40023008, 0],
  ['write', 0x40023004, 0x1234abcd],
  ['read', 0x40023004, 0],
  ['write', 0x40023000, 0x12345678],
  ['read', 0x40023000, 0],
  ['write', 0x40023830, 0],
  ['read', 0x40023000, 0],
  ['read', 0x40023004, 0],
  ['read', 0x40023008, 0],
  ['write', 0x40023000, 0x87654321],
  ['write', 0x40023830, 0x1000],
  ['read', 0x40023000, 0],
  ['write', 0x40023000, 0x87654321],
  ['read', 0x40023000, 0],
  ['write', 0x40023008, 1],
  ['read', 0x40023000, 0],
  ['read', 0x40023004, 0],
  ['read', 0x40023008, 0]
];

/** @type {['read'|'write', number, number][]} */
const usbOperations = [
  ['read', 0x40023834, 0],
  ['write', 0x40023834, 0x80],
  ['read', 0x40023834, 0],
  ['read', 0x50000e00, 0],
  ['write', 0x50000e00, 0],
  ['read', 0x50000e00, 0],
  ['read', 0x50000804, 0],
  ['write', 0x50000804, 2],
  ['read', 0x50000804, 0],
  ['write', 0x50000804, 0],
  ['read', 0x50000804, 0],
  ['read', 0x50000010, 0],
  ['read', 0x50000040, 0],
  ['read', 0x50000008, 0],
  ['write', 0x50000008, 0x181],
  ['read', 0x50000008, 0],
  ['write', 0x40023834, 0],
  ['write', 0x50000008, 0],
  ['write', 0x40023834, 0x80],
  ['read', 0x50000008, 0],
  ['write', 0x50000008, 0],
  ['read', 0x5000000c, 0],
  ['write', 0x5000000c, 0x1c40],
  ['read', 0x5000000c, 0],
  ['read', 0x50000018, 0],
  ['write', 0x50000018, 0xc3010],
  ['read', 0x50000018, 0],
  ['write', 0x50000018, 0],
  ['read', 0x50000018, 0],
  ['write', 0x40023804, 0x07012a08],
  ['write', 0x42470060, 1],
  ['write', 0x50000008, 0x181],
  ['write', 0x5000000c, 0x40001c40],
  ['read', 0x5000000c, 0],
  ['write', 0x50000018, 0xc3010],
  ['write', 0x50000804, 2],
  ['read', 0x50000038, 0],
  ['write', 0x50000038, 0x10000],
  ['read', 0x50000038, 0],
  ['write', 0x50000010, 0x80000001],
  ['read', 0x50000010, 0],
  ['read', 0x50000008, 0],
  ['read', 0x5000000c, 0],
  ['read', 0x50000018, 0],
  ['read', 0x50000804, 0],
  ['read', 0x50000038, 0],
  ['write', 0x50000038, 0],
  ['write', 0x42470060, 0],
  ['write', 0x40023804, 0x24003010]
];

/** @type {['read'|'write', number, number][]} */
const uartOperations = [
  ['write', 0x40023830, 1],
  ['write', 0x40023840, 0x20000],
  ['read', 0x40004400, 0],
  ['read', 0x40004408, 0],
  ['read', 0x4000440c, 0],
  ['write', 0x40020000, 0xa8000020],
  ['write', 0x40020020, 0x700],
  ['read', 0x40020000, 0],
  ['read', 0x40020020, 0],
  ['write', 0x40004408, 0x8b],
  ['write', 0x4000440c, 0x2008],
  ['read', 0x40004400, 0],
  ['read', 0x40004408, 0],
  ['read', 0x4000440c, 0],
  ['read', 0x40004410, 0],
  ['read', 0x40004414, 0],
  ['write', 0x4000440c, 0]
];

/** @type {['read'|'write', number, number][]} */
const timerOperations = [
  ['write', 0x40023840, 0x20001],
  ['read', 0x40000000, 0],
  ['read', 0x4000000c, 0],
  ['read', 0x40000010, 0],
  ['read', 0x40000024, 0],
  ['read', 0x40000028, 0],
  ['read', 0x4000002c, 0],
  ['write', 0x40000028, 7],
  ['write', 0x4000002c, 1000],
  ['write', 0x40000014, 1],
  ['read', 0x40000010, 0],
  ['read', 0x40000024, 0],
  ['read', 0x40000028, 0],
  ['read', 0x4000002c, 0],
  ['write', 0x40000010, 0],
  ['write', 0x4000000c, 1],
  ['read', 0x4000000c, 0],
  ['read', 0x40000010, 0],
  ['write', 0x4000000c, 0],
  ['write', 0x40000028, 0xffff],
  ['write', 0x4000002c, 1],
  ['write', 0x40000024, 0xffffffff],
  ['read', 0x40000028, 0],
  ['read', 0x4000002c, 0],
  ['read', 0x40000024, 0],
  ['read', 0x40000010, 0],
  ['write', 0x40000014, 1],
  ['read', 0x40000024, 0],
  ['read', 0x40000010, 0],
  ['write', 0x40000010, 1],
  ['read', 0x40000010, 0],
  ['write', 0x40000014, 0],
  ['read', 0x40000010, 0],
  ['write', 0x40000010, 0],
  ['read', 0x40000010, 0],
  ['write', 0x4000002c, 0],
  ['read', 0x4000002c, 0],
  ['write', 0x4000002c, 1000],
  ['write', 0x40000024, 1],
  ['write', 0x40000014, 1],
  ['read', 0x40000010, 0],
  ['write', 0x40000010, 0],
  ['write', 0x40000024, 1001],
  ['write', 0x40000014, 1],
  ['read', 0x40000010, 0],
  ['write', 0x40000010, 0],
  ['write', 0x40000024, 1],
  ['write', 0x40000010, 0],
  ['write', 0x40000024, 0],
  ['read', 0x40000010, 0],
  ['write', 0x40000010, 0],
  ['write', 0x40000014, 1],
  ['read', 0x40000010, 0]
];

/** @type {['read'|'write', number, number][]} */
const customPllOperations = [
  ['write', 0x40023c00, 1],
  ['write', 0x40023804, 0x04013010],
  ['read', 0x40023804, 0],
  ['write', 0x40023800, 0x01000083],
  ['read', 0x40023800, 0x03000083],
  ['write', 0x40023808, 2],
  ['read', 0x40023808, 0],
  ['write', 0x40023808, 0],
  ['read', 0x40023808, 0],
  ['write', 0x40023800, 0x83],
  ['read', 0x40023800, 0x03000083],
  ['write', 0x40023804, 0x24003010],
  ['write', 0x40023c00, 0]
];

/** @type {['read'|'write', number, number][]} */
const flashLockOperations = [
  ['read', 0x40023c10, 0x80000000],
  ['write', 0x40023c04, 0x45670123],
  ['read', 0x40023c10, 0x80000000],
  ['write', 0x40023c04, 0xcdef89ab],
  ['read', 0x40023c10, 0x80000000],
  ['write', 0x40023c10, 0x80000000],
  ['read', 0x40023c10, 0x80000000]
];

/** @type {['read'|'write'|'step', number, number][]} */
const spiOperations = [
  ['write', 0x40023844, 0x1000],
  ['read', 0x40013000, 0],
  ['read', 0x40013004, 0],
  ['read', 0x40013008, 0],
  ['write', 0x40013000, 0x31c],
  ['write', 0x40013004, 0],
  ['read', 0x40013000, 0],
  ['read', 0x40013004, 0],
  ['read', 0x40013008, 0],
  ['write', 0x40013000, 0x35c],
  ['write', 0x4001300c, 0xa5],
  ['step', 0, 256],
  ['read', 0x40013008, 0],
  ['read', 0x4001300c, 0],
  ['read', 0x40013008, 0],
  ['write', 0x4001300c, 0x5a],
  ['step', 0, 256],
  ['read', 0x40013008, 0],
  ['read', 0x4001300c, 0],
  ['read', 0x40013008, 0],
  ['write', 0x40013000, 0],
  ['write', 0x40023844, 0]
];

/** @type {['read'|'write'|'step', number, number][]} */
const dmaOperations = [
  ['write', 0x20001000, 0x12345678],
  ['write', 0x20001004, 0x9abcdef0],
  ['write', 0x20001008, 0x55aa33cc],
  ['write', 0x2000100c, 0x87654321],
  ['write', 0x40023830, 0x400000],
  ['read', 0x40026400, 0],
  ['read', 0x40026424, 0],
  ['write', 0x40026410, 0x5680],
  ['write', 0x40026414, 4],
  ['write', 0x40026418, 0x20001000],
  ['write', 0x4002641c, 0x20001100],
  ['write', 0x40026424, 0x27],
  ['read', 0x40026424, 0],
  ['write', 0x40026410, 0x5681],
  ['step', 0, 8],
  ['read', 0x40026400, 0],
  ['read', 0x40026410, 0],
  ['read', 0x40026414, 0],
  ['read', 0x20001100, 0],
  ['read', 0x20001104, 0],
  ['read', 0x20001108, 0],
  ['read', 0x2000110c, 0],
  ['write', 0x40026408, 0x3d],
  ['read', 0x40026400, 0]
];
for (let index = 0; index < 16; index++) dmaOperations.push(['write', 0x20001000 + index * 4, 0xabc00000 + index]);
for (const count of [1, 2, 3, 5, 16]) {
  dmaOperations.push(
    ['write', 0x40026410, 0x5680],
    ['write', 0x40026414, count],
    ['write', 0x40026418, 0x20001000],
    ['write', 0x4002641c, 0x20001100],
    ['write', 0x40026410, 0x5681],
    ['step', 0, count + 1],
    ['read', 0x40026400, 0],
    ['read', 0x40026410, 0],
    ['read', 0x40026414, 0]
  );
  for (let index = 0; index < count; index++) dmaOperations.push(['read', 0x20001100 + index * 4, 0]);
  dmaOperations.push(['write', 0x40026408, 0x3d]);
}
for (const [control, count] of [[0x680, 5], [0x2e80, 3]]) {
  dmaOperations.push(
    ['write', 0x20001000, 0x12345678],
    ['write', 0x20001004, 0x9abcdef0],
    ['write', 0x20001100, 0xdeadbeef],
    ['write', 0x20001104, 0xdeadbeef],
    ['write', 0x40026410, control],
    ['write', 0x40026414, count],
    ['write', 0x40026418, 0x20001000],
    ['write', 0x4002641c, 0x20001100],
    ['write', 0x40026410, control | 1],
    ['step', 0, count + 1],
    ['read', 0x40026400, 0],
    ['read', 0x40026410, 0],
    ['read', 0x40026414, 0],
    ['read', 0x20001100, 0],
    ['read', 0x20001104, 0],
    ['write', 0x40026408, 0x3d]
  );
}
dmaOperations.push(['write', 0x40023830, 0]);

const createF401Emulator = async () => {
  const directory = process.env.CORTEX_EMU_DIR;
  assert.ok(directory, 'Set CORTEX_EMU_DIR to a built cortex-emu checkout');
  const { default: CortexEmu } = await import(pathToFileURL(resolve(directory, 'wasm/cortex_emu.js')).href);
  const emulator = await new CortexEmu(resolve(directory, 'wasm/dist/cortex_emu.wasm')).initialize();
  const handle = emulator.create();
  assert.ok(handle, 'Emulator allocation failed');
  emulator.configure(handle, CortexEmu.CORE_M4, 0x08000000, 262144, 0x20000000, 65536, 84000000);
  assert.equal(emulator.setDevice(handle, CortexEmu.DEVICE_STM32F401), 0);
  emulator.reset(handle);
  return { emulator, handle };
};

const elfSymbol = (/** @type {Buffer} */ elf, /** @type {string} */ name) => {
  assert.equal(elf.readUInt32LE(0), 0x464c457f);
  assert.equal(elf[4], 1);
  assert.equal(elf[5], 1);
  const sectionOffset = elf.readUInt32LE(32);
  const sectionSize = elf.readUInt16LE(46);
  const sectionCount = elf.readUInt16LE(48);
  for (let index = 0; index < sectionCount; index++) {
    const section = sectionOffset + index * sectionSize;
    if (elf.readUInt32LE(section + 4) !== 2) continue;
    const symbols = elf.readUInt32LE(section + 16);
    const size = elf.readUInt32LE(section + 20);
    const strings = sectionOffset + elf.readUInt32LE(section + 24) * sectionSize;
    const stringOffset = elf.readUInt32LE(strings + 16);
    const entrySize = elf.readUInt32LE(section + 36);
    assert.ok(entrySize >= 16);
    for (let offset = 0; offset < size; offset += entrySize) {
      const symbol = symbols + offset;
      const start = stringOffset + elf.readUInt32LE(symbol);
      const end = elf.indexOf(0, start);
      assert.ok(end >= start);
      if (elf.toString('utf8', start, end) === name) return elf.readUInt32LE(symbol + 4) & 0xfffffffe;
    }
  }
  throw new Error(`ELF symbol not found: ${name}`);
};

const elfSectionSize = (/** @type {Buffer} */ elf, /** @type {string} */ name) => {
  assert.equal(elf.readUInt32LE(0), 0x464c457f);
  assert.equal(elf[4], 1);
  assert.equal(elf[5], 1);
  const sections = elf.readUInt32LE(32);
  const sectionSize = elf.readUInt16LE(46);
  const strings = sections + elf.readUInt16LE(50) * sectionSize;
  const stringOffset = elf.readUInt32LE(strings + 16);
  for (let index = 0; index < elf.readUInt16LE(48); index++) {
    const section = sections + index * sectionSize;
    const start = stringOffset + elf.readUInt32LE(section);
    const end = elf.indexOf(0, start);
    assert.ok(end >= start);
    if (elf.toString('utf8', start, end) === name) return elf.readUInt32LE(section + 20);
  }
  return 0;
};

const timerInterruptExpected = [0x50415353, 0, 13, 2, 1, 0x11, 0x29, 0x28, 0x2801, 0x29, 0x2802, 0x28, 0x5001, 0x29, 0x5101, 0x6001, 0x29, 0x6102, 0, 0, 0, 64, 192, 0, 0x12, 128, 0, 128, 0x1f, 8, 1, 64, 0, 1, 32, 0, 1, 128, 0, 1];

/** @type {{name: string, instruction: number, address: number, hardwareCycles: number, hardwareMicros: number, status?: number, mask?: number, value?: number, setup?: [number, number][], rollover?: boolean, aligned?: boolean, fpu?: boolean}[]} */
const microsTimingVectors = [
  { name: 'nop', instruction: 0xbf00, address: 0x20003000, hardwareCycles: 163, hardwareMicros: 5 },
  { name: 'adds', instruction: 0x3001, address: 0x20003000, hardwareCycles: 163, hardwareMicros: 5 },
  { name: 'fpu_add', instruction: 0, address: 0x20003000, hardwareCycles: 169, hardwareMicros: 5, fpu: true },
  { name: 'sram_load', instruction: 0x6808, address: 0x20003000, hardwareCycles: 167, hardwareMicros: 5 },
  { name: 'sram_store', instruction: 0x6008, address: 0x20003000, hardwareCycles: 172, hardwareMicros: 6 },
  { name: 'gpio_load', instruction: 0x6808, address: 0x40020010, hardwareCycles: 167, hardwareMicros: 5 },
  { name: 'timer_load', instruction: 0x6808, address: 0x40000024, hardwareCycles: 184, hardwareMicros: 6 },
  { name: 'uart_load', instruction: 0x6808, address: 0x40004400, hardwareCycles: 184, hardwareMicros: 6 },
  { name: 'spi_load', instruction: 0x6808, address: 0x40013008, hardwareCycles: 184, hardwareMicros: 6 },
  { name: 'dma_load', instruction: 0x6808, address: 0x40026400, hardwareCycles: 167, hardwareMicros: 5 },
  { name: 'timer_update', instruction: 0x6008, address: 0x40000000, status: 0x40000010, mask: 1, value: 1, hardwareCycles: 334, hardwareMicros: 16, setup: [[0x40000000, 0], [0x40000028, 0], [0x4000002c, 159], [0x40000014, 1], [0x40000010, 0]] },
  { name: 'uart_frame', instruction: 0x6048, address: 0x40004400, status: 0x40004400, mask: 0x40, value: 0x55, hardwareCycles: 0, hardwareMicros: 0, setup: [[0x40020000, 0xa8000020], [0x40020020, 0x700], [0x40004408, 139], [0x4000440c, 0x2008]] },
  { name: 'spi_byte', instruction: 0x7308, address: 0x40013000, status: 0x40013008, mask: 1, value: 0x55, hardwareCycles: 302, hardwareMicros: 14, setup: [[0x40013000, 0x35c], [0x40013004, 0]] },
  { name: 'dma_words', instruction: 0x6008, address: 0x40026410, status: 0x40026400, mask: 0x20, value: 0x5681, hardwareCycles: 252, hardwareMicros: 10, setup: [[0x20003000, 0x12345678], [0x2000303c, 0x89abcdef], [0x40026410, 0x5680], [0x40026414, 16], [0x40026418, 0x20003000], [0x4002641c, 0x20003100], [0x40026424, 7]] },
  { name: 'systick_rollover', instruction: 0, address: 0, value: 9000, hardwareCycles: 54290, hardwareMicros: 3388, rollover: true },
  { name: 'systick_aligned', instruction: 0, address: 0, value: 9000, hardwareCycles: 36253, hardwareMicros: 2260, rollover: true, aligned: true },
  { name: 'irq_entry', instruction: 0, address: 0xe000e200, hardwareCycles: 172, hardwareMicros: 5 }
];

const microsTimingCode = (/** @type {number} */ instruction, /** @type {boolean} */ irq = false, /** @type {boolean} */ peripheral = false, /** @type {boolean} */ rollover = false, /** @type {boolean} */ aligned = false, /** @type {boolean} */ fpu = false) => {
  const code = Buffer.alloc(36);
  if (rollover) {
    [0x47a0, 0x4605, 0x463b, ...(aligned ? [0xbf00] : []), 0x3b01, 0xd1fd, 0x47a0, 0x1b40, 0xbe00].forEach((value, index) => code.writeUInt16LE(value, index * 2));
    return code;
  }
  if (peripheral) {
    [0x47a0, 0x4605, 0x4631, 0x4642, 0x464b, 0x6818, 0x4638, instruction, 0xf3bf, 0x8f4f, 0x6818, 0x4210, 0xd0fc, 0x47a0, 0x1b40, 0xbe00, 0xe7fe].forEach((value, index) => code.writeUInt16LE(value, index * 2));
    return code;
  }
  const body = irq ? [0x4638, 0x6008, ...Array(6).fill(0xbf00)] : fpu ? [0xf3bf, 0x8f4f, 0xf3bf, 0x8f6f, 0xeeb7, 0x0a00, 0xee30, 0x0a00] : Array(8).fill(instruction);
  [0x47a0, 0x4605, 0x4631, ...body, 0x47a0, 0x1b40, 0xbe00].forEach((value, index) => code.writeUInt16LE(value, index * 2));
  return code;
};

test('cortex-emu executes the STM32 Arduino micros implementation', { skip: process.env.WICRO_CORTEX_EMU !== '1', timeout: 300000 }, async (context) => {
  const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', '--project=examples/stm32f401rc/arduino-micros-timing', '--offline', '--json'], { encoding: 'utf8', timeout: 240000 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const result = JSON.parse(build.stdout);
  const firmware = await readFile(result.bin);
  const elf = await readFile(result.elf);
  const { emulator, handle } = await createF401Emulator();
  try {
    emulator.loadFirmware(handle, firmware);
    /** @type {{name: string, cycles: number, micros: number}[]} */ const modeled = [];
    for (const vector of microsTimingVectors) {
      emulator.reset(handle);
      emulator.write32(handle, 0x40023830, 0x400001);
      emulator.write32(handle, 0x40023840, 0x20001);
      emulator.write32(handle, 0x40023844, 0x1000);
      for (const [address, value] of vector.setup ?? []) emulator.write32(handle, address, value);
      if (vector.fpu) emulator.write32(handle, 0xe000ed88, 0x00f00000);
      emulator.write32(handle, elfSymbol(elf, 'uwTick'), 0);
      emulator.write32(handle, elfSymbol(elf, 'uwTickFreq'), 1);
      emulator.write32(handle, 0xe000e014, 15999);
      emulator.write32(handle, 0xe000e018, 0);
      emulator.write32(handle, 0xe000e010, vector.rollover ? 7 : 5);
      const irq = vector.name === 'irq_entry';
      const code = microsTimingCode(vector.instruction, irq, vector.status !== undefined, vector.rollover, vector.aligned, vector.fpu);
      for (let index = 0; index < code.length; index += 4) emulator.write32(handle, 0x20001000 + index, code.readUInt32LE(index));
      if (irq) {
        emulator.loadFlash(handle, 44 * 4, 0x20001101);
        emulator.write32(handle, 0x20001100, 0x1b4047a0);
        emulator.write32(handle, 0x20001104, 0xe7febe00);
        emulator.write32(handle, 0xe000e100, 1 << 28);
      }
      emulator.setReg(handle, 4, elfSymbol(elf, 'micros') | 1);
      emulator.setReg(handle, 6, vector.address);
      emulator.setReg(handle, 7, vector.value ?? (1 << 28));
      emulator.setReg(handle, 8, vector.mask ?? 0);
      emulator.setReg(handle, 9, vector.status ?? 0);
      emulator.setReg(handle, 13, 0x2000f000);
      emulator.setReg(handle, 15, 0x20001000);
      let cycles = 0;
      const stop = irq ? 0x20001104 : vector.rollover ? (vector.aligned ? 0x20001010 : 0x2000100e) : vector.status !== undefined ? 0x2000101e : 0x2000101a;
      for (let index = 0; index < 100000 && emulator.getReg(handle, 15) !== stop; index++) {
        const elapsed = emulator.step(handle);
        assert.ok(elapsed > 0);
        cycles += elapsed;
        assert.equal(emulator.isHalted(handle), false, `${vector.name} stopped at 0x${emulator.getUnhandledPeripheral(handle).toString(16)}`);
        assert.equal(emulator.getFaultCount(handle), 0, vector.name);
      }
      assert.equal(emulator.getReg(handle, 15), stop, vector.name);
      assert.ok(vector.rollover ? emulator.getReg(handle, 0) >= 1000 : emulator.getReg(handle, 0) < 1000, vector.name);
      if (vector.name === 'uart_frame') assert.equal(emulator.uartReadTx(handle, 1), 0x55);
      if (vector.name === 'dma_words') {
        assert.equal(emulator.read32(handle, 0x20003100), 0x12345678);
        assert.equal(emulator.read32(handle, 0x2000313c), 0x89abcdef);
      }
      modeled.push({ name: vector.name, cycles, micros: emulator.getReg(handle, 0) });
    }
    assert.deepEqual(modeled.map(({ cycles, micros }) => [cycles, micros]), [
      [139, 5], [139, 5], [135, 4], [147, 5], [147, 5], [147, 5], [147, 5], [147, 5], [147, 5], [147, 5],
      [305, 15], [1535, 92], [269, 13], [173, 7], [36205, 2259], [36206, 2259], [134, 4]
    ]);
    if (process.env.WICRO_STM32F401_HIL === '1') {
      const uid = process.env.WICRO_STM32F401_UID?.toLowerCase();
      assert.match(uid ?? '', /^[0-9a-f]{24}$/, 'Set the exact 24-hex-digit STM32F401 UID');
      const probes = (await usb.getDevices()).filter((device) => device.vendorId === 0x0483 && [0x3748, 0x374b, 0x3752].includes(device.productId));
      assert.equal(probes.length, 1, 'Connect exactly one ST-Link probe');
      const disposable = process.env.WICRO_STM32F401_DISPOSABLE === '1';
      const backup = disposable ? '' : resolve(await mkdtemp(resolve(tmpdir(), 'wicro-f401-flash-')), 'flash.bin');
      if (backup) context.diagnostic(`STM32F401 flash recovery backup: ${backup}`);
      const words = [0, 8, 16].map((offset) => `0x${uid?.slice(offset, offset + 8)}`);
      const readWord = (/** @type {string} */ address) => `[lindex [read_memory ${address} 32 1] 0]`;
      const check = `if {(${readWord('0xe0042000')} & 0xfff) != 0x423 || ((${readWord('0x1fff7a20')} >> 16) & 0xffff) != 256 || ${readWord('0x1fff7a10')} != ${words[0]} || ${readWord('0x1fff7a14')} != ${words[1]} || ${readWord('0x1fff7a18')} != ${words[2]}} {error "target identity mismatch"}`;
      const commands = microsTimingVectors.map((vector, vectorIndex) => {
        const irq = vector.name === 'irq_entry';
        const code = microsTimingCode(vector.instruction, irq, vector.status !== undefined, vector.rollover, vector.aligned, vector.fpu);
        const writes = Array.from({ length: code.length / 4 }, (_, index) => `mww ${0x20001000 + index * 4} ${code.readUInt32LE(index * 4)}`).join('; ');
        const setup = (vector.setup ?? []).map(([address, value]) => `mww ${address} ${value}`).join('; ');
        const interruptSetup = irq ? 'mww 0x200004b0 0x20001101; mww 0x20001100 0x1b4047a0; mww 0x20001104 0xe7febe00; mww 0xe000ed08 0x20000400; mww 0xe000e100 0x10000000;' : '';
        const fpuSetup = vector.fpu ? 'mww 0xe000ed88 0x00f00000;' : '';
        const dmaCheck = vector.name === 'dma_words' ? 'echo "WICRO_MICROS_DMA_$run [read_memory 0x20003100 32 1] [read_memory 0x2000313c 32 1]";' : '';
        return `for {set run 0} {$run < 5} {incr run} {reset halt; ${writes}; ${interruptSetup} ${fpuSetup} mww 0x40023830 0x400001; mww 0x40023840 0x20001; mww 0x40023844 0x1000; ${setup}; mww ${elfSymbol(elf, 'uwTick')} 0; mww ${elfSymbol(elf, 'uwTickFreq')} 1; mww 0xe000e014 15999; mww 0xe000e018 0; mww 0xe000e010 ${vector.rollover ? 7 : 5}; mww 0xe000edfc 0x01000000; mww 0xe0001000 1; reg r4 ${elfSymbol(elf, 'micros') | 1}; reg r6 ${vector.address}; reg r7 ${vector.value ?? (1 << 28)}; reg r8 ${vector.mask ?? 0}; reg r9 ${vector.status ?? 0}; reg sp 0x2000f000; reg pc 0x20001000; mww 0xe0001004 0; resume; wait_halt 1000; set registers [get_reg {r0 pc}]; echo "WICRO_MICROS_${vectorIndex}_$run [dict get $registers r0] [dict get $registers pc] [read_memory 0xe0001004 32 1]"; ${dmaCheck}}`;
      });
      const save = backup ? `dump_image {${backup}} 0x08000000 0x40000; set saved 1;` : '';
      const restore = backup ? `if {$saved} {reset halt; flash write_image erase {${backup}} 0x08000000 bin; verify_image {${backup}} 0x08000000 bin; reset run} elseif {$verified} {reset run} else {resume}` : 'if {$verified} {reset run} else {resume}';
      const script = `init; halt; set verified 0; set saved 0; set status [catch {${check}; set verified 1; ${save} reset halt; flash write_image erase {${resolve(result.bin)}} 0x08000000 bin; verify_image {${resolve(result.bin)}} 0x08000000 bin; ${commands.join('; ')}} message]; set restore [catch {${restore}} restoreMessage]; if {$status || $restore} {echo "WICRO_ERROR test=$message restore=$restoreMessage backup=${backup}"; shutdown error} else {echo "WICRO_COMPLETE"; shutdown}`;
      const hardware = spawnSync('openocd', ['-f', 'interface/stlink.cfg', '-f', 'target/stm32f4x.cfg', '-c', script], { encoding: 'utf8', timeout: 120000 });
      const output = `${hardware.stdout}\n${hardware.stderr}`;
      assert.equal(hardware.status, 0, output);
      assert.match(output, /WICRO_COMPLETE/);
      const samples = [...output.matchAll(/WICRO_MICROS_(\d+)_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
      assert.equal(samples.length, microsTimingVectors.length * 5, output);
      const dmaSamples = [...output.matchAll(/WICRO_MICROS_DMA_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
      assert.equal(dmaSamples.length, 5, output);
      for (const sample of dmaSamples) assert.deepEqual(sample.slice(2).map((value) => Number.parseInt(value, 16)), [0x12345678, 0x89abcdef]);
      const measured = microsTimingVectors.map((vector, index) => {
        const runs = samples.filter((sample) => Number(sample[1]) === index).map((sample) => sample.slice(3).map((value) => Number.parseInt(value, 16)));
        for (const [micros, pc, cycles] of runs) {
          if (vector.name === 'uart_frame') {
            assert.ok(micros >= 85 && micros <= 115, `${vector.name}: ${micros} us`);
            assert.ok(cycles >= 1400 && cycles <= 1900, `${vector.name}: ${cycles} cycles`);
          } else {
            assert.equal(micros, vector.hardwareMicros, vector.name);
            assert.equal(cycles, vector.hardwareCycles, vector.name);
          }
          assert.equal(pc, vector.name === 'irq_entry' ? 0x20001104 : vector.rollover ? (vector.aligned ? 0x20001010 : 0x2000100e) : vector.status !== undefined ? 0x2000101e : 0x2000101a, vector.name);
        }
        return { name: vector.name, runs: runs.map(([micros, , cycles]) => ({ micros, cycles })) };
      });
      context.diagnostic(`Arduino micros timing: ${JSON.stringify({ modeled, measured: measured.map(({ name, runs }) => ({ name, micros: [...new Set(runs.map((run) => run.micros))], cycles: [...new Set(runs.map((run) => run.cycles))] })) })}`);
    }
  } finally { emulator.destroy(handle); }
});

test('cortex-emu STM32F401 GPIOC clock and output registers', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const observed = [];
    for (const [operation, address, value] of gpioOperations) {
      if (operation === 'write8') emulator.write8(handle, address, value);
      else if (operation === 'write') emulator.write32(handle, address, value);
      else observed.push((emulator.read32(handle, address) & (value || 0xffffffff)) >>> 0);
    }
    assert.deepEqual(observed, [0x83, 0x83, 0, 0x24003010, 0x07012a08, 0x03000083, 0x1c00, 0xfc00, 0xfc0a, 0xfc00, 0x83, 0x24003010, 0, 0, 0x10000000, 0x8000, 0x8000, 0, 0x4000, 0, 0x1000, 0, 0x200, 0x600, 0x700, 0x702, 0x700, 0xa8000000, 0x0c000000, 0x64000000, 0xa8000001, 1, 0x280, 0xc0, 0x100, 0x281, 1, 0, 0x04000000, 0x08000000, 0x04000000, 0x2000, 0x2000, 0, 0, 0x2000, 0x2000]);
    emulator.write32(handle, 0x40020800, 0xdead0000);
    assert.equal(emulator.read32(handle, 0x40020800), 0xdead0000);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu stops on unsupported STM32F401 peripheral accesses', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    for (const address of [0x40023810, 0x4002081c]) {
      emulator.read32(handle, address);
      assert.equal(emulator.isHalted(handle), true);
      assert.equal(emulator.getUnhandledPeripheral(handle), address);
      emulator.reset(handle);
    }
    emulator.write8(handle, 0x40020800, 1);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x40020800);
    emulator.reset(handle);
    emulator.write32(handle, 0x40023830, 8);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x40023830);
    emulator.reset(handle);
    emulator.write32(handle, 0x40023800, 0x01000083);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x40023800);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu configures STM32F401 USART2 on PA2', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const observed = [];
    for (const [operation, address, value] of uartOperations) {
      if (operation === 'write') emulator.write32(handle, address, value);
      else observed.push(emulator.read32(handle, address) >>> 0);
      assert.equal(emulator.isHalted(handle), false, `Unsupported USART2 access at 0x${address.toString(16)}`);
    }
    assert.deepEqual(observed, [0xc0, 0, 0, 0xa8000020, 0x700, 0xc0, 0x8b, 0x2008, 0, 0]);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu configures STM32F401 TIM2 update registers', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const observed = [];
    for (const [operation, address, value] of timerOperations) {
      if (operation === 'write') emulator.write32(handle, address, value);
      else observed.push(emulator.read32(handle, address) >>> 0);
      assert.equal(emulator.isHalted(handle), false, `Unsupported TIM2 access at 0x${address.toString(16)}`);
    }
    assert.deepEqual(observed, [0, 0, 0, 0, 0, 0xffffffff, 1, 0, 7, 1000, 1, 0, 0xffff, 1, 0xffffffff, 0, 0, 0x1f, 1, 1, 0, 0, 0x1f, 0x1f, 0x1e, 1]);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu switches a custom STM32F401 HSI PLL configuration', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const observed = [];
    for (const [operation, address, value] of customPllOperations) {
      if (operation === 'write') emulator.write32(handle, address, value);
      else observed.push((emulator.read32(handle, address) & (value || 0xffffffff)) >>> 0);
      assert.equal(emulator.isHalted(handle), false, `Unsupported PLL access at 0x${address.toString(16)}`);
    }
    assert.deepEqual(observed, [0x04013010, 0x03000083, 0x0a, 0, 0x83]);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu unlocks and relocks the STM32F401 flash controller', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const observed = [];
    for (const [operation, address, value] of flashLockOperations) {
      if (operation === 'write') emulator.write32(handle, address, value);
      else observed.push((emulator.read32(handle, address) & value) >>> 0);
      assert.equal(emulator.isHalted(handle), false, `Unsupported flash access at 0x${address.toString(16)}`);
    }
    assert.deepEqual(observed, [0x80000000, 0x80000000, 0, 0x80000000]);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu selects timer profiles independently for each device', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  const generic = emulator.create();
  assert.ok(generic);
  try {
    emulator.configure(generic, 3, 0x08000000, 262144, 0x20000000, 65536, 84000000);
    emulator.reset(generic);
    emulator.write32(generic, 0x4000002c, 123);
    emulator.write32(generic, 0x4000042c, 456);
    emulator.write32(handle, 0x4000002c, 999);
    emulator.write32(handle, 0x40023840, 1);
    assert.equal(emulator.read32(handle, 0x4000002c) >>> 0, 0xffffffff);
    emulator.write32(handle, 0x4000002c, 789);
    assert.equal(emulator.read32(generic, 0x4000002c), 123);
    assert.equal(emulator.read32(generic, 0x4000042c), 456);
    assert.equal(emulator.read32(handle, 0x4000002c), 789);
    emulator.read32(handle, 0x4000042c);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x4000042c);
    assert.equal(emulator.isHalted(generic), false);
    assert.equal(emulator.setDevice(generic, 1), 0);
    emulator.reset(generic);
    emulator.write32(generic, 0x40023840, 1);
    assert.equal(emulator.read32(generic, 0x4000002c) >>> 0, 0xffffffff);
    assert.equal(emulator.setDevice(generic, 0), 0);
    emulator.reset(generic);
    assert.equal(emulator.read32(generic, 0x4000002c), 0);
  } finally { emulator.destroy(generic); emulator.destroy(handle); }
});

test('cortex-emu re-enters TIM2 when its update interrupt remains asserted', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const firmware = Buffer.alloc(0x208);
    firmware.writeUInt32LE(0x20010000, 0);
    firmware.writeUInt32LE(0x08000201, 4);
    firmware.writeUInt32LE(0x08000203, 44 * 4);
    firmware.writeUInt16LE(0xe7fe, 0x200);
    firmware.writeUInt16LE(0xbf00, 0x202);
    firmware.writeUInt16LE(0x4770, 0x204);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    emulator.write32(handle, 0x40023840, 1);
    emulator.write32(handle, 0xe000e100, 1 << 28);
    emulator.write32(handle, 0x4000000c, 1);
    emulator.write32(handle, 0x40000014, 1);
    emulator.step(handle);
    assert.equal(emulator.getReg(handle, 16) & 0x1ff, 44);
    emulator.step(handle);
    assert.equal(emulator.getReg(handle, 16) & 0x1ff, 0);
    emulator.step(handle);
    assert.equal(emulator.getReg(handle, 16) & 0x1ff, 44);
    emulator.write32(handle, 0x40000010, 0);
    emulator.step(handle);
    emulator.step(handle);
    assert.equal(emulator.getReg(handle, 16) & 0x1ff, 0);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu TIM2 respects zero reload and prescaled updates', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const firmware = Buffer.alloc(12);
    firmware.writeUInt32LE(0x20010000, 0);
    firmware.writeUInt32LE(0x08000009, 4);
    firmware.writeUInt16LE(0xe7fe, 8);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    emulator.write32(handle, 0x40023840, 1);
    emulator.write32(handle, 0x4000002c, 0);
    emulator.write32(handle, 0x40000014, 1);
    emulator.write32(handle, 0x40000010, 0);
    emulator.write32(handle, 0x40000000, 1);
    emulator.run(handle, 100);
    assert.equal(emulator.read32(handle, 0x40000010) & 1, 0);
    assert.equal(emulator.read32(handle, 0x40000024), 0);
    emulator.write32(handle, 0x40000000, 0);
    emulator.write32(handle, 0x40000028, 3);
    emulator.write32(handle, 0x4000002c, 5);
    emulator.write32(handle, 0x40000014, 1);
    emulator.write32(handle, 0x40000010, 0);
    emulator.write32(handle, 0x40000000, 1);
    emulator.run(handle, 15);
    assert.equal(emulator.read32(handle, 0x40000010) & 1, 0);
    emulator.run(handle, 15);
    assert.equal(emulator.read32(handle, 0x40000010) & 1, 1);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu transmits timed USART2 bytes only on configured PA2', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const firmware = Buffer.alloc(12);
    firmware.writeUInt32LE(0x20010000, 0);
    firmware.writeUInt32LE(0x08000009, 4);
    firmware.writeUInt16LE(0xe7fe, 8);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    for (const [operation, address, value] of uartOperations.slice(0, -1)) {
      if (operation === 'write') emulator.write32(handle, address, value);
    }
    emulator.write32(handle, 0x40004404, 0x55);
    assert.equal(emulator.read32(handle, 0x40004400) & 0xc0, 0);
    emulator.run(handle, 1380);
    assert.equal(emulator.read32(handle, 0x40004400) & 0xc0, 0x80);
    assert.equal(emulator.uartTxPending(handle, 1), 0);
    emulator.run(handle, 30);
    assert.equal(emulator.read32(handle, 0x40004400) & 0xc0, 0xc0);
    assert.equal(emulator.uartReadTx(handle, 1), 0x55);
    emulator.write32(handle, 0x40020020, 0);
    emulator.write32(handle, 0x40004404, 0xaa);
    emulator.run(handle, 1410);
    assert.equal(emulator.uartReadTx(handle, 1), -1);
    assert.equal(emulator.isHalted(handle), false);

    emulator.write32(handle, 0x40020020, 0x700);
    emulator.write32(handle, 0x40023808, 0x1000);
    emulator.write32(handle, 0x40004404, 0x31);
    emulator.run(handle, 20);
    emulator.write32(handle, 0x40004404, 0x32);
    assert.equal(emulator.read32(handle, 0x40004400) & 0xc0, 0);
    emulator.run(handle, 2700);
    assert.equal(emulator.uartTxPending(handle, 1), 0);
    emulator.run(handle, 100);
    assert.equal(emulator.uartReadTx(handle, 1), 0x31);
    assert.equal(emulator.read32(handle, 0x40004400) & 0xc0, 0x80);
    emulator.run(handle, 2800);
    assert.equal(emulator.uartReadTx(handle, 1), 0x32);
    assert.equal(emulator.read32(handle, 0x40004400) & 0xc0, 0xc0);

    for (let index = 0; index < 17 && !emulator.isHalted(handle); index++) {
      emulator.write32(handle, 0x40004404, index);
      emulator.run(handle, 2800);
    }
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x40004404);
    emulator.reset(handle);
    assert.equal(emulator.uartTxPending(handle, 1), 0);
    emulator.write32(handle, 0x40023840, 0x20000);
    emulator.write32(handle, 0x4000440c, 0x2408);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x4000440c);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu prioritizes a pending external interrupt over lower-priority SysTick', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    const firmware = Buffer.alloc(0x208);
    firmware.writeUInt32LE(0x20010000, 0);
    firmware.writeUInt32LE(0x08000201, 4);
    firmware.writeUInt32LE(0x08000203, 15 * 4);
    firmware.writeUInt32LE(0x08000205, 44 * 4);
    firmware.writeUInt16LE(0xe7fe, 0x200);
    firmware.writeUInt16LE(0xe7fe, 0x202);
    firmware.writeUInt16LE(0xe7fe, 0x204);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    emulator.write32(handle, 0xe000ed20, 0xf0000000);
    emulator.write32(handle, 0xe000e41c, 0x20);
    emulator.write32(handle, 0xe000e100, 1 << 28);
    emulator.write32(handle, 0xe000ed04, 1 << 26);
    emulator.write32(handle, 0xe000e200, 1 << 28);
    emulator.step(handle);
    assert.equal(emulator.getReg(handle, 16) & 0x1ff, 44);
  } finally { emulator.destroy(handle); }
});

test('cortex-emu STM32F401 OTG FS clock and core identity', { skip: process.env.WICRO_CORTEX_EMU !== '1' }, async () => {
  const { emulator, handle } = await createF401Emulator();
  try {
    assert.equal(emulator.read32(handle, 0x40023834), 0);
    emulator.write32(handle, 0x40023834, 0x80);
    assert.equal(emulator.read32(handle, 0x40023834), 0x80);
    assert.equal(emulator.read32(handle, 0x50000010), 0x80000000);
    assert.equal(emulator.read32(handle, 0x50000038), 0xffff);
    emulator.write32(handle, 0x50000038, 0x10000);
    assert.equal(emulator.read32(handle, 0x50000038), 0x1ffff);
    assert.equal(emulator.read32(handle, 0x50000e00), 0);
    emulator.write32(handle, 0x50000804, 2);
    assert.equal(emulator.read32(handle, 0x50000804), 2);
    emulator.write32(handle, 0x50000804, 0);
    assert.equal(emulator.read32(handle, 0x50000040), 0x4f54281a);
    assert.equal(emulator.read32(handle, 0x5000000c), 0x1440);
    emulator.write32(handle, 0x50000008, 0x181);
    emulator.write32(handle, 0x5000000c, 0x40001c40);
    emulator.write32(handle, 0x50000018, 0xc3010);
    assert.equal(emulator.read32(handle, 0x50000008), 0x181);
    assert.equal(emulator.read32(handle, 0x5000000c), 0x40001c40);
    assert.equal(emulator.read32(handle, 0x50000018), 0xc3010);
    emulator.write32(handle, 0x40023804, 0x07012a08);
    emulator.write32(handle, 0x42470060, 1);
    emulator.write32(handle, 0x50000804, 2);
    emulator.write32(handle, 0x50000010, 0x80000001);
    assert.equal(emulator.read32(handle, 0x50000010), 0x80000000);
    assert.equal(emulator.read32(handle, 0x50000008), 1);
    assert.equal(emulator.read32(handle, 0x5000000c), 0x40001440);
    assert.equal(emulator.read32(handle, 0x50000018), 0);
    assert.equal(emulator.read32(handle, 0x50000804), 0);
    assert.equal(emulator.read32(handle, 0x50000038), 0x1ffff);
    emulator.reset(handle);
    assert.equal(emulator.read32(handle, 0x40023834), 0);
    emulator.write32(handle, 0x40023834, 0x80);
    assert.equal(emulator.read32(handle, 0x50000008), 0);
    assert.equal(emulator.read32(handle, 0x5000000c), 0x1440);
    assert.equal(emulator.read32(handle, 0x50000018), 0);
    emulator.write32(handle, 0x50000008, 0x20);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x50000008);
    emulator.reset(handle);
    emulator.write32(handle, 0x40023834, 0x80);
    emulator.write32(handle, 0x50000010, 1);
    assert.equal(emulator.isHalted(handle), true);
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x50000010);
  } finally { emulator.destroy(handle); }
});

test('STM32F401 GPIO, USB, USART2 and instruction stepping match ST-Link hardware', { skip: process.env.WICRO_STM32F401_HIL !== '1', timeout: 60000 }, async () => {
  assert.equal(process.env.WICRO_CORTEX_EMU, '1', 'Enable WICRO_CORTEX_EMU for hardware comparisons');
  const uid = process.env.WICRO_STM32F401_UID?.toLowerCase();
  assert.match(uid ?? '', /^[0-9a-f]{24}$/, 'Set the exact 24-hex-digit STM32F401 UID');
  const probes = (await usb.getDevices()).filter((device) => device.vendorId === 0x0483 && [0x3748, 0x374b, 0x3752].includes(device.productId));
  assert.equal(probes.length, 1, 'Connect exactly one ST-Link probe');
  const { emulator, handle } = await createF401Emulator();
  try {
    /** @type {number[]} */ const expected = [];
    const commands = [];
    for (const [operation, address, value] of [...gpioOperations, ...crcOperations, ...usbOperations, ...uartOperations, ...timerOperations, ...customPllOperations, ...flashLockOperations, ...spiOperations, ...dmaOperations]) {
      if (operation === 'write8') {
        emulator.write8(handle, address, value);
        commands.push(`mwb ${address} ${value}`);
      } else if (operation === 'write') {
        emulator.write32(handle, address, value);
        commands.push(`mww ${address} ${value}`);
      } else if (operation === 'step') {
        emulator.write32(handle, 0x20000000, 0xe7fee7fe);
        emulator.setReg(handle, 15, 0x20000000);
        for (let index = 0; index < value; index++) assert.ok(emulator.step(handle) > 0);
      } else {
        expected.push((emulator.read32(handle, address) & (value || 0xffffffff)) >>> 0);
        commands.push(`echo "WICRO_REGISTER_${expected.length - 1} [format %08x [expr {[lindex [read_memory ${address} 32 1] 0] & ${value || 0xffffffff}}]]"`);
      }
    }
    const instructions = [0x3001202a, 0x3801382b, 0x28003001, 0x20ffd001, 0xfa1f2107, 0xfa1ff68c, 0xe7fef69c];
    instructions.forEach((value, index) => emulator.write32(handle, 0x20000000 + index * 4, value));
    emulator.setReg(handle, 0, 0);
    emulator.setReg(handle, 1, 0);
    emulator.setReg(handle, 6, 0);
    emulator.setReg(handle, 12, 0xabcdef98);
    emulator.setReg(handle, 15, 0x20000000);
    /** @type {number[][]} */ const cpuExpected = [];
    instructions.forEach((value, index) => commands.push(`mww ${0x20000000 + index * 4} ${value}`));
    commands.push('reg r0 0', 'reg r1 0', 'reg r6 0', 'reg r12 0xabcdef98', 'reg pc 0x20000000');
    for (let index = 0; index < 10; index++) {
      assert.ok(emulator.step(handle) > 0);
      cpuExpected.push([emulator.getReg(handle, 0), emulator.getReg(handle, 1), emulator.getReg(handle, 6), emulator.getReg(handle, 15), emulator.getReg(handle, 16)]);
      commands.push(`step; set registers [get_reg {r0 r1 r6 pc xPSR}]; echo "WICRO_CPU_${index} [dict get $registers r0] [dict get $registers r1] [dict get $registers r6] [dict get $registers pc] [dict get $registers xPSR]"`);
    }
    const aluInstructions = [0x2001, 0x07c0, 0x2101, 0x1800, 0x4141, 0x3901, 0x4181, 0x424a, 0x0852, 0x17d2, 0x41c8, 0xbe00];
    const aluCode = Buffer.alloc(aluInstructions.length * 2);
    aluInstructions.forEach((instruction, index) => aluCode.writeUInt16LE(instruction, index * 2));
    for (let index = 0; index < aluCode.length; index += 4) {
      const word = aluCode.readUInt32LE(index);
      emulator.write32(handle, 0x20000000 + index, word);
      commands.push(`mww ${0x20000000 + index} ${word}`);
    }
    for (let index = 0; index < 3; index++) emulator.setReg(handle, index, 0);
    emulator.setReg(handle, 16, 0x01000000);
    emulator.setReg(handle, 15, 0x20000000);
    commands.push('reg r0 0', 'reg r1 0', 'reg r2 0', 'reg xPSR 0x01000000', 'reg pc 0x20000000');
    /** @type {number[][]} */ const aluExpected = [];
    for (let index = 0; index < aluInstructions.length - 1; index++) {
      assert.ok(emulator.step(handle) > 0);
      aluExpected.push([emulator.getReg(handle, 0), emulator.getReg(handle, 1), emulator.getReg(handle, 2), emulator.getReg(handle, 15), emulator.getReg(handle, 16)].map((value) => value >>> 0));
      commands.push(`step; set registers [get_reg {r0 r1 r2 pc xPSR}]; echo "WICRO_ALU_${index} [dict get $registers r0] [dict get $registers r1] [dict get $registers r2] [dict get $registers pc] [dict get $registers xPSR]"`);
    }
    for (let index = 0; index < 4; index++) {
      emulator.write32(handle, 0x20000000 + index * 4, 0xbf00bf00);
      commands.push(`mww ${0x20000000 + index * 4} 0xbf00bf00`);
    }
    emulator.setReg(handle, 15, 0x20000000);
    let nopCycles = 0;
    for (let index = 0; index < 8; index++) nopCycles += emulator.step(handle);
    assert.equal(nopCycles, 8);
    commands.push('mww 0x20000010 0xe7febe00', 'mww 0xe000edfc 0x01000000', 'mww 0xe0001000 1');
    commands.push('for {set run 0} {$run < 10} {incr run} {reg pc 0x20000000; mww 0xe0001004 0; resume; wait_halt 1000; echo "WICRO_CYCLES_$run [read_memory 0xe0001004 32 1]"}');
    const timingVectors = [
      { name: 'adds', instruction: 0x3001, address: 0x20000800, hardwareCycles: 8, modeledCycles: 8 },
      { name: 'sram_load', instruction: 0x6808, address: 0x20000800, hardwareCycles: 13, modeledCycles: 16 },
      { name: 'sram_store', instruction: 0x6008, address: 0x20000800, hardwareCycles: 17, modeledCycles: 16 },
      { name: 'gpio_load', instruction: 0x6808, address: 0x40020010, hardwareCycles: 13, modeledCycles: 16 },
      { name: 'timer_load', instruction: 0x6808, address: 0x40000024, hardwareCycles: 29, modeledCycles: 16 },
      { name: 'sram_load_1', instruction: 0x6808, address: 0x20000800, count: 1, hardwareCycles: 2, modeledCycles: 2 },
      { name: 'sram_load_2', instruction: 0x6808, address: 0x20000800, count: 2, hardwareCycles: 4, modeledCycles: 4 },
      { name: 'sram_load_4', instruction: 0x6808, address: 0x20000800, count: 4, hardwareCycles: 7, modeledCycles: 8 },
      { name: 'timer_load_1', instruction: 0x6808, address: 0x40000024, count: 1, hardwareCycles: 4, modeledCycles: 2 },
      { name: 'timer_load_2', instruction: 0x6808, address: 0x40000024, count: 2, hardwareCycles: 8, modeledCycles: 4 },
      { name: 'timer_load_4', instruction: 0x6808, address: 0x40000024, count: 4, hardwareCycles: 15, modeledCycles: 8 }
    ];
    emulator.write32(handle, 0x40023830, 0x400001);
    emulator.write32(handle, 0x40023840, 0x20001);
    emulator.write32(handle, 0x40000000, 0);
    commands.push('mww 0x40023830 0x400001', 'mww 0x40023840 0x20001', 'mww 0x40000000 0');
    /** @type {number[]} */ const timingExpected = [];
    timingVectors.forEach(({ instruction, address, count = 8 }, vector) => {
      const code = Buffer.alloc(20);
      for (let index = 0; index < 10; index++) code.writeUInt16LE(index < count ? instruction : index === count ? 0xbe00 : 0xe7fe, index * 2);
      for (let index = 0; index < 5; index++) {
        const word = code.readUInt32LE(index * 4);
        emulator.write32(handle, 0x20000000 + index * 4, word);
        commands.push(`mww ${0x20000000 + index * 4} ${word}`);
      }
      emulator.setReg(handle, 0, 0);
      emulator.setReg(handle, 1, address);
      emulator.setReg(handle, 15, 0x20000000);
      let cycles = 0;
      for (let index = 0; index < count; index++) cycles += emulator.step(handle);
      timingExpected.push(cycles);
      commands.push(`for {set run 0} {$run < 10} {incr run} {reg r0 0; reg r1 ${address}; reg pc 0x20000000; mww 0xe0001004 0; resume; wait_halt 1000; echo "WICRO_TIMING_${vector}_$run [read_memory 0xe0001004 32 1]"}`);
    });
    const branchVectors = [
      { name: 'aligned_two', offset: 0, instructions: [0x3b01, 0xd1fd] },
      { name: 'halfword_two', offset: 2, instructions: [0x3b01, 0xd1fd] },
      { name: 'aligned_three', offset: 0, instructions: [0x3001, 0x3b01, 0xd1fc] },
      { name: 'halfword_three', offset: 2, instructions: [0x3001, 0x3b01, 0xd1fc] }
    ];
    /** @type {number[]} */ const branchModeled = [];
    branchVectors.forEach((vector, vectorIndex) => {
      const code = Buffer.alloc(16);
      vector.instructions.forEach((instruction, index) => code.writeUInt16LE(instruction, vector.offset + index * 2));
      const stop = 0x20000000 + vector.offset + vector.instructions.length * 2;
      code.writeUInt16LE(0xbe00, stop - 0x20000000);
      for (let index = 0; index < code.length; index += 4) {
        emulator.write32(handle, 0x20000000 + index, code.readUInt32LE(index));
        commands.push(`mww ${0x20000000 + index} ${code.readUInt32LE(index)}`);
      }
      emulator.setReg(handle, 0, 0);
      emulator.setReg(handle, 3, 100);
      emulator.setReg(handle, 15, 0x20000000 + vector.offset);
      let cycles = 0;
      for (let step = 0; step < 1000 && emulator.getReg(handle, 15) !== stop; step++) cycles += emulator.step(handle);
      assert.equal(emulator.getReg(handle, 15), stop, vector.name);
      assert.equal(emulator.getReg(handle, 3), 0, vector.name);
      branchModeled.push(cycles);
      commands.push(`for {set run 0} {$run < 5} {incr run} {reg r0 0; reg r3 100; reg pc ${0x20000000 + vector.offset}; mww 0xe0001004 0; resume; wait_halt 1000; set registers [get_reg {r3 pc}]; echo "WICRO_BRANCH_${vectorIndex}_$run [read_memory 0xe0001004 32 1] [dict get $registers r3] [dict get $registers pc]"}`);
    });
    emulator.reset(handle);
    emulator.loadFlash(handle, 44 * 4, 0x20000101);
    emulator.write32(handle, 0x20000000, 0xbf006008);
    emulator.write32(handle, 0x20000004, 0xbf00bf00);
    emulator.write32(handle, 0x20000100, 0xe7febf00);
    emulator.write32(handle, 0xe000e100, 1 << 28);
    emulator.setReg(handle, 0, 1 << 28);
    emulator.setReg(handle, 1, 0xe000e200);
    emulator.setReg(handle, 13, 0x2000f000);
    emulator.setReg(handle, 15, 0x20000000);
    const modeledInterruptCycles = emulator.step(handle);
    assert.ok(emulator.step(handle) > 0);
    assert.equal(emulator.getReg(handle, 16) & 0x1ff, 44);
    assert.equal(emulator.read32(handle, emulator.getReg(handle, 13) + 24), 0x20000002);
    commands.push('mww 0x20000000 0xbf006008', 'mww 0x20000004 0xbf00bf00', 'mww 0x20000100 0xe7febe00', 'mww 0x200004b0 0x20000101');
    commands.push('for {set run 0} {$run < 5} {incr run} {reset halt; mww 0xe000ed08 0x20000400; mww 0xe000e100 0x10000000; reg sp 0x2000f000; reg r0 0x10000000; reg r1 0xe000e200; reg pc 0x20000000; mww 0xe000edfc 0x01000000; mww 0xe0001000 1; mww 0xe0001004 0; resume; wait_halt 1000; set registers [get_reg {sp pc xPSR}]; echo "WICRO_IRQ_TIMING_$run [read_memory 0xe0001004 32 1] [dict get $registers pc] [dict get $registers xPSR] [read_memory [expr {[dict get $registers sp] + 24}] 32 1]"}');
    commands.push('reset halt');
    emulator.reset(handle);
    const fpuInstructions = [0x0a00eeb7, 0x0a00ee30, 0x0a10ee10];
    fpuInstructions.forEach((value, index) => emulator.write32(handle, 0x20000000 + index * 4, value));
    emulator.write32(handle, 0xe000ed88, 0x00f00000);
    emulator.setReg(handle, 15, 0x20000000);
    for (let index = 0; index < fpuInstructions.length; index++) assert.ok(emulator.step(handle) > 0);
    const fpuExpected = [emulator.getReg(handle, 0), emulator.getReg(handle, 15)];
    assert.deepEqual(fpuExpected, [0x40000000, 0x2000000c]);
    commands.push('mww 0xe000ed88 0x00f00000', 'mww 0x20000000 0x0a00eeb7', 'mww 0x20000004 0x0a00ee30', 'mww 0x20000008 0x0a10ee10', 'mww 0x2000000c 0xe7febe00');
    commands.push('reg pc 0x20000000; resume; wait_halt 1000; set registers [get_reg {r0 pc}]; echo "WICRO_HARDWARE_FPU [dict get $registers r0] [dict get $registers pc]"');
    const variedFpuInstructions = [0x0a90ee02, 0x1a90ee05, 0xdaa5ee72, 0x2a90ee1d, 0xfa00eefe, 0x3a90ee1f];
    variedFpuInstructions.forEach((value, index) => {
      emulator.write32(handle, 0x20000000 + index * 4, value);
      commands.push(`mww ${0x20000000 + index * 4} ${value}`);
    });
    commands.push('mww 0x20000018 0xe7febe00');
    const fpuVectors = [
      [0xdaa5ee72, 0x3fc00000, 0x40100000, 0x40700000],
      [0xdaa5ee72, 0xc0a00000, 0x40000000, 0xc0400000],
      [0xdae5ee72, 0x3fc00000, 0x40100000, 0xbf400000],
      [0xdaa5ee62, 0x3fc00000, 0x40100000, 0x40580000],
      [0xdaa5eec2, 0x3fc00000, 0x3f000000, 0x40400000]
    ];
    /** @type {number[][]} */ const variedFpuExpected = [];
    fpuVectors.forEach(([instruction, left, right, expectedResult], vector) => {
      emulator.write32(handle, 0x20000008, instruction);
      emulator.setReg(handle, 0, left);
      emulator.setReg(handle, 1, right);
      emulator.setReg(handle, 15, 0x20000000);
      for (let index = 0; index < variedFpuInstructions.length; index++) assert.ok(emulator.step(handle) > 0);
      variedFpuExpected.push([emulator.getReg(handle, 2), emulator.getReg(handle, 3), emulator.getReg(handle, 15)]);
      assert.equal(variedFpuExpected[vector][0], expectedResult);
      commands.push(`mww 0x20000008 ${instruction}; reg r0 ${left}; reg r1 ${right}; reg pc 0x20000000; resume; wait_halt 1000; set registers [get_reg {r2 r3 pc}]; echo "WICRO_FPU_VECTOR_${vector} [dict get $registers r2] [dict get $registers r3] [dict get $registers pc]"`);
    });
    commands.push('mww 0x2000000c 0x20000101', 'mww 0x20000100 0xe7febe00', 'mww 0x20000200 0xbe006801', 'mww 0xe000ed08 0x20000000');
    commands.push('reg r0 0x20010000; reg pc 0x20000200; resume; wait_halt 1000; set registers [get_reg {pc xPSR}]; echo "WICRO_HARDWARE_OOB [dict get $registers pc] [dict get $registers xPSR] [read_memory 0xe000ed28 32 2]"');
    const words = [0, 8, 16].map((offset) => `0x${uid?.slice(offset, offset + 8)}`);
    const readWord = (/** @type {string} */ address) => `[lindex [read_memory ${address} 32 1] 0]`;
    const check = `if {(${readWord('0xe0042000')} & 0xfff) != 0x423 || ((${readWord('0x1fff7a20')} >> 16) & 0xffff) != 256 || ${readWord('0x1fff7a10')} != ${words[0]} || ${readWord('0x1fff7a14')} != ${words[1]} || ${readWord('0x1fff7a18')} != ${words[2]}} {error "target identity mismatch"}`;
    const script = `init; halt; set verified 0; set status [catch {${check}; set verified 1; reset halt; ${commands.join('; ')}} message]; if {$verified} {reset run} else {resume}; if {$status} {echo "WICRO_ERROR $message"; shutdown error} else {shutdown}`;
    const result = spawnSync('openocd', ['-f', 'interface/stlink.cfg', '-f', 'target/stm32f4x.cfg', '-c', script], { encoding: 'utf8', timeout: 50000 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.doesNotMatch(output, /WICRO_ERROR/);
    const observed = [...output.matchAll(/WICRO_REGISTER_(\d+) ([0-9a-f]{8})/gi)];
    assert.equal(observed.length, expected.length, output);
    observed.forEach((match, index) => {
      assert.equal(Number(match[1]), index);
      assert.equal(Number.parseInt(match[2], 16), expected[index], `Register sample ${index}\n${output}`);
    });
    const cpuObserved = [...output.matchAll(/WICRO_CPU_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
    assert.equal(cpuObserved.length, cpuExpected.length, output);
    cpuObserved.forEach((match, index) => {
      assert.equal(Number(match[1]), index);
      assert.deepEqual(match.slice(2).map((value) => Number.parseInt(value, 16)), cpuExpected[index], `CPU step ${index}\n${output}`);
    });
    const aluObserved = [...output.matchAll(/WICRO_ALU_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
    assert.equal(aluObserved.length, aluExpected.length, output);
    aluObserved.forEach((match, index) => {
      assert.equal(Number(match[1]), index);
      assert.deepEqual(match.slice(2).map((value) => Number.parseInt(value, 16)), aluExpected[index], `ALU step ${index}\n${output}`);
    });
    const cycleSamples = [...output.matchAll(/WICRO_CYCLES_(\d+) (0x[0-9a-f]+)/gi)];
    assert.equal(cycleSamples.length, 10, output);
    cycleSamples.forEach((match, index) => {
      assert.equal(Number(match[1]), index);
      assert.equal(Number.parseInt(match[2], 16), nopCycles, `SRAM NOP cycle sample ${index}`);
    });
    const timingSamples = [...output.matchAll(/WICRO_TIMING_(\d+)_(\d+) (0x[0-9a-f]+)/gi)];
    assert.equal(timingSamples.length, timingVectors.length * 10, output);
    const timingObserved = timingVectors.map((vector, index) => {
      const samples = timingSamples.filter((match) => Number(match[1]) === index).map((match) => Number.parseInt(match[3], 16));
      assert.deepEqual(samples, Array(10).fill(samples[0]), `${vector.name} must be repeatable`);
      return samples[0];
    });
    assert.deepEqual(timingObserved, timingVectors.map((vector) => vector.hardwareCycles));
    assert.deepEqual(timingExpected, timingVectors.map((vector) => vector.modeledCycles));
    const branchSamples = [...output.matchAll(/WICRO_BRANCH_(\d+)_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
    assert.equal(branchSamples.length, branchVectors.length * 5, output);
    const branchObserved = branchVectors.map((vector, index) => {
      const samples = branchSamples.filter((match) => Number(match[1]) === index).map((match) => match.slice(3).map((value) => Number.parseInt(value, 16)));
      for (const [cycles, remaining, pc] of samples) {
        assert.equal(remaining, 0, vector.name);
        assert.equal(pc, 0x20000000 + vector.offset + vector.instructions.length * 2, vector.name);
        assert.equal(cycles, samples[0][0], vector.name);
      }
      return samples[0][0];
    });
    assert.deepEqual(branchObserved, [398, 597, 597, 598]);
    assert.deepEqual(branchModeled, [398, 398, 498, 498]);
    const interruptSamples = [...output.matchAll(/WICRO_IRQ_TIMING_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
    assert.equal(interruptSamples.length, 5, output);
    const interruptObserved = interruptSamples.map((match) => match.slice(2).map((value) => Number.parseInt(value, 16)));
    for (const [cycles, pc, xpsr, stackedPc] of interruptObserved) {
      assert.equal(cycles, 17);
      assert.equal(pc, 0x20000100);
      assert.equal(xpsr & 0x1ff, 44);
      assert.equal(stackedPc, 0x20000008);
    }
    assert.equal(modeledInterruptCycles, 2);
    const hardwareFpu = output.match(/WICRO_HARDWARE_FPU (0x[0-9a-f]+) (0x[0-9a-f]+)/i);
    assert.ok(hardwareFpu, output);
    assert.deepEqual(hardwareFpu.slice(1).map((value) => Number.parseInt(value, 16)), fpuExpected);
    const observedFpuVectors = [...output.matchAll(/WICRO_FPU_VECTOR_(\d+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/gi)];
    assert.equal(observedFpuVectors.length, variedFpuExpected.length, output);
    observedFpuVectors.forEach((match, index) => {
      assert.equal(Number(match[1]), index);
      assert.deepEqual(match.slice(2).map((value) => Number.parseInt(value, 16)), variedFpuExpected[index]);
    });
    const hardwareOutOfBounds = output.match(/WICRO_HARDWARE_OOB (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+) (0x[0-9a-f]+)/i);
    assert.ok(hardwareOutOfBounds, output);
    const [faultPc, faultXpsr, cfsr, hfsr] = hardwareOutOfBounds.slice(1).map((value) => Number.parseInt(value, 16));
    assert.equal(faultPc, 0x20000100);
    assert.equal(faultXpsr & 0x1ff, 3);
    assert.equal(cfsr & 0x8200, 0x8200);
    assert.equal(hfsr & 0x40000000, 0x40000000);
  } finally { emulator.destroy(handle); }
});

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

test('Wicro-built timer interrupt firmware completes repeatedly in cortex-emu', { skip: process.env.WICRO_CORTEX_EMU !== '1', timeout: 300000 }, async () => {
  const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', '--project=examples/stm32f401rc/timer-interrupt-test', '--offline', '--json'], { encoding: 'utf8', timeout: 240000 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const result = JSON.parse(build.stdout);
  const firmware = await readFile(result.bin);
  const elf = await readFile(result.elf);
  assert.ok(elfSectionSize(elf, '.debug_info') > 0);
  assert.ok(elfSectionSize(elf, '.debug_line') > 0);
  const source = (await readFile('examples/stm32f401rc/timer-interrupt-test/main.ino', 'utf8')).split('\n');
  const generated = (await readFile(result.generatedCpp, 'utf8')).split('\n');
  const sourceMap = JSON.parse(await readFile(result.sourceMapFile, 'utf8'));
  for (const entry of sourceMap) {
    assert.equal(entry.source, 'main.ino');
    assert.equal(generated[entry.generatedLine - 1], source[entry.sourceLine - 1]);
  }
  const { emulator, handle } = await createF401Emulator();
  try {
    emulator.loadFirmware(handle, firmware);
    for (let run = 0; run < 3; run++) {
      emulator.reset(handle);
      emulator.write32(handle, 0x20000000, 0);
      for (let index = 0; index < 1000000 && emulator.read32(handle, 0x20000000) !== 0x50415353 && !emulator.isHalted(handle); index++) emulator.step(handle);
      assert.equal(emulator.isHalted(handle), false, `Stopped at peripheral 0x${emulator.getUnhandledPeripheral(handle).toString(16)}, PC 0x${emulator.getReg(handle, 15).toString(16)}`);
      assert.equal(emulator.getFaultCount(handle), 0);
      const observed = Array.from({ length: timerInterruptExpected.length }, (_, index) => emulator.read32(handle, 0x20000000 + index * 4));
      assert.deepEqual(observed, timerInterruptExpected);
      assert.equal(emulator.uartTxPending(handle, 1), 8);
      assert.deepEqual(Array.from({ length: 8 }, () => emulator.uartReadTx(handle, 1)), [0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37]);
    }
  } finally { emulator.destroy(handle); }
});

test('Wicro-built timer interrupt firmware matches STM32F401 hardware repeatedly', { skip: process.env.WICRO_STM32F401_HIL !== '1', timeout: 300000 }, async () => {
  const uid = process.env.WICRO_STM32F401_UID?.toLowerCase();
  assert.match(uid ?? '', /^[0-9a-f]{24}$/, 'Set the exact 24-hex-digit STM32F401 UID');
  const probes = (await usb.getDevices()).filter((device) => device.vendorId === 0x0483 && [0x3748, 0x374b, 0x3752].includes(device.productId));
  assert.equal(probes.length, 1, 'Connect exactly one ST-Link probe');
  const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', '--project=examples/stm32f401rc/timer-interrupt-test', '--offline', '--json'], { encoding: 'utf8', timeout: 240000 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const firmware = resolve(JSON.parse(build.stdout).bin);
  const disposable = process.env.WICRO_STM32F401_DISPOSABLE === '1';
  const backup = disposable ? '' : resolve(await mkdtemp(resolve(tmpdir(), 'wicro-f401-flash-')), 'flash.bin');
  if (backup) console.log(`STM32F401 flash recovery backup: ${backup}`);
  const words = [0, 8, 16].map((offset) => `0x${uid?.slice(offset, offset + 8)}`);
  const readWord = (/** @type {string} */ address) => `[lindex [read_memory ${address} 32 1] 0]`;
  const check = `if {(${readWord('0xe0042000')} & 0xfff) != 0x423 || ((${readWord('0x1fff7a20')} >> 16) & 0xffff) != 256 || ${readWord('0x1fff7a10')} != ${words[0]} || ${readWord('0x1fff7a14')} != ${words[1]} || ${readWord('0x1fff7a18')} != ${words[2]}} {error "target identity mismatch"}`;
  const run = `for {set run 0} {$run < 5} {incr run} {reset halt; mww 0x20000000 0; reset run; set result 0; for {set poll 0} {$poll < 100000 && $result != 0x50415353} {incr poll} {set result [lindex [read_memory 0x20000000 32 1] 0]}; halt; if {$result != 0x50415353} {error "firmware timed out"}; echo "WICRO_ISR_$run [read_memory 0x20000000 32 ${timerInterruptExpected.length}]"}`;
  const save = backup ? `dump_image {${backup}} 0x08000000 0x40000; set saved 1;` : '';
  const restore = backup ? `if {$saved} {reset halt; flash write_image erase {${backup}} 0x08000000 bin; verify_image {${backup}} 0x08000000 bin; reset run} elseif {$verified} {reset run} else {resume}` : 'if {$verified} {reset run} else {resume}';
  const script = `init; halt; set verified 0; set saved 0; set status [catch {${check}; set verified 1; ${save} reset halt; flash write_image erase {${firmware}} 0x08000000 bin; verify_image {${firmware}} 0x08000000 bin; ${run}} message]; set restore [catch {${restore}} restoreMessage]; if {$status || $restore} {echo "WICRO_ERROR test=$message restore=$restoreMessage backup=${backup}"; shutdown error} else {echo "WICRO_COMPLETE"; shutdown}`;
  const result = spawnSync('openocd', ['-f', 'interface/stlink.cfg', '-f', 'target/stm32f4x.cfg', '-c', script], { encoding: 'utf8' });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, `${backup ? `Backup retained at ${backup}\n` : ''}${output}`);
  assert.match(output, /WICRO_COMPLETE/);
  const samples = [...output.matchAll(new RegExp(`WICRO_ISR_(\\d+) ((?:0x[0-9a-f]+\\s*){${timerInterruptExpected.length}})`, 'gi'))];
  assert.equal(samples.length, 5, output);
  samples.forEach((sample, index) => {
    assert.equal(Number(sample[1]), index);
    assert.deepEqual(sample[2].trim().split(/\s+/).map((value) => Number.parseInt(value, 16)), timerInterruptExpected);
  });
});

test('cortex-emu loads and steps a Wicro-built STM32F401RC image', { skip: process.env.WICRO_CORTEX_EMU !== '1', timeout: 300000 }, async () => {
  const directory = process.env.CORTEX_EMU_DIR;
  assert.ok(directory, 'Set CORTEX_EMU_DIR to a built cortex-emu checkout');
  const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', '--project=examples/stm32f401rc/arduino-usb-heartbeat', '--offline', '--json'], { encoding: 'utf8', timeout: 240000 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const result = JSON.parse(build.stdout);
  const firmware = await readFile(result.bin);
  const elf = await readFile(result.elf);
  const { default: CortexEmu } = await import(pathToFileURL(resolve(directory, 'wasm/cortex_emu.js')).href);
  const emulator = await new CortexEmu(resolve(directory, 'wasm/dist/cortex_emu.wasm')).initialize();
  const handle = emulator.create();
  assert.ok(handle, 'Emulator allocation failed');
  try {
    emulator.configure(handle, CortexEmu.CORE_M4, 0x08000000, 262144, 0x20000000, 65536, 84000000);
    assert.equal(emulator.setDevice(handle, CortexEmu.DEVICE_STM32F401), 0);
    emulator.loadFirmware(handle, firmware);
    emulator.reset(handle);
    assert.equal(emulator.getReg(handle, 13), firmware.readUInt32LE(0));
    assert.equal(emulator.getReg(handle, 15), firmware.readUInt32LE(4) & 0xfffffffe);
    for (let index = 0; index < 2000000 && !emulator.isHalted(handle); index++) {
      assert.ok(emulator.step(handle) > 0);
      assert.equal(emulator.getFaultCount(handle), 0);
    }
    assert.equal(emulator.getUnhandledPeripheral(handle), 0x50000014, 'Firmware should reach the unimplemented USB status register');
    emulator.setHalted(handle, false);
    emulator.setReg(handle, 17, 1);
    emulator.setReg(handle, 13, 0x2000ff00);
    emulator.write32(handle, 0x20000000, 0xe7fee7fe);
    /** @type {number[]} */ const transmitted = [];
    const drain = () => {
      while (emulator.uartTxPending(handle, 1)) transmitted.push(emulator.uartReadTx(handle, 1));
    };
    const invoke = (/** @type {string} */ name, /** @type {number} */ value = 0) => {
      emulator.setReg(handle, 0, value);
      emulator.setReg(handle, 14, 0x20000001);
      emulator.setReg(handle, 15, elfSymbol(elf, name));
      for (let index = 0; index < 2000000 && emulator.getReg(handle, 15) !== 0x20000000; index++) {
        emulator.step(handle);
        if ((index & 255) === 0) drain();
        assert.equal(emulator.isHalted(handle), false, `${name} stopped at 0x${emulator.getUnhandledPeripheral(handle).toString(16)}`);
        assert.equal(emulator.getFaultCount(handle), 0, `${name} faulted`);
      }
      assert.equal(emulator.getReg(handle, 15), 0x20000000, `${name} did not return`);
    };
    invoke('wicro_uart_init');
    assert.equal(emulator.read32(handle, 0x40004408), 365);
    assert.equal(emulator.read32(handle, 0x4000440c), 0x2008);
    for (const value of [0, 42, 0xffffffff]) {
      invoke('wicro_uart_emit_tick', value);
      for (let index = 0; index < 10000 && !(emulator.read32(handle, 0x40004400) & 0x40); index++) {
        emulator.step(handle);
        drain();
        assert.equal(emulator.isHalted(handle), false);
      }
      assert.ok(emulator.read32(handle, 0x40004400) & 0x40, 'USART2 transmission did not finish');
      drain();
    }
    assert.equal(Buffer.from(transmitted).toString('ascii'), 'WICRO_STM32_ARDUINO_TICK 0\r\nWICRO_STM32_ARDUINO_TICK 42\r\nWICRO_STM32_ARDUINO_TICK 4294967295\r\n');
  } finally {
    emulator.destroy(handle);
  }
});