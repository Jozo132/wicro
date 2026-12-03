import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { usb } from 'usb';
import { buildNodeProject } from '../packages/core/src/node-build.js';

const fixture = resolve('tests/fixtures/freertos-stress');
const enabled = process.env.WICRO_FREERTOS_STRESS === '1';
let imagePromise;

const build = async () => {
  const result = await buildNodeProject({ project: fixture, llvmPath: resolve('toolchain/llvm-wasm/cache/llvm.wasm'), offline: process.env.WICRO_OFFLINE === '1' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return readFile(/** @type {{bin:string}} */ (result.value).bin);
};

const firmwareImage = () => imagePromise ??= build();
const featureNames = ['counting semaphore', 'mutexes', 'notification', 'event group', 'stream buffer', 'message buffer', 'dynamic queue', 'software timer', 'semaphore timeout', 'ISR notification', 'ISR queue', 'priority inheritance'];

const verifySample = (/** @type {number[]} */ values) => {
  assert.deepEqual(values.slice(0, 3), [0x50415353, 512, 512]);
  assert.ok(values[3] >= 32);
  assert.ok(values[4] > 0);
  assert.equal(values[5], 256);
  assert.ok(values[6] > 0 && values[7] > 0 && values[11] > 0);
  assert.ok(values[8] >= 256);
  assert.ok(values[9] > 0, 'TIM2 interrupt must overlap an active DMA transfer');
  assert.equal(values[10], 256);
  featureNames.forEach((name, index) => {
    assert.ok(values[12 + index] > 0, `${name}: missing timing`);
    assert.equal(values[24 + index], 16, `${name}: incomplete iterations`);
    assert.ok(values[36 + index] > 0, `${name}: no background interrupts`);
    assert.equal(values[50 + index], 16, `${name}: DMA was not active at every scenario start`);
  });
  assert.equal(values[49], 16, 'priority inheritance was not observed on every contention');
};

const reportSample = (/** @type {import('node:test').TestContext} */ context, /** @type {string} */ target, /** @type {number} */ run, /** @type {number[]} */ values) => {
  context.diagnostic(`${target} run ${run}: queue=${values[6]} cycles; semaphore+DMA=${values[7]} cycles; ISR max=${values[11]} cycles; DMA/ISR overlap=${values[9]}`);
  context.diagnostic(`${target} run ${run} feature cycles (16 iterations): ${featureNames.map((name, index) => `${name}=${values[12 + index]}`).join(', ')}`);
  context.diagnostic(`${target} run ${run} DMA-active scenario starts: ${values.slice(50, 62).join(',')}`);
};

test('real FreeRTOS queue and scheduling stress on STM32F401 hardware', { skip: !enabled || process.env.WICRO_STM32F401_HIL !== '1', timeout: 300000 }, async (context) => {
  const uid = process.env.WICRO_STM32F401_UID?.toLowerCase();
  assert.match(uid ?? '', /^[0-9a-f]{24}$/);
  assert.equal((await usb.getDevices()).filter((device) => device.vendorId === 0x0483 && [0x3748, 0x374b, 0x3752].includes(device.productId)).length, 1);
  const image = await firmwareImage();
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const directory = await mkdtemp(resolve(tmpdir(), 'wicro-freertos-'));
  const firmware = resolve(directory, 'firmware.bin');
  await writeFile(firmware, image);
  const backup = process.env.WICRO_STM32F401_DISPOSABLE === '1' ? '' : resolve(directory, 'flash.bin');
  const words = [0, 8, 16].map((offset) => `0x${uid?.slice(offset, offset + 8)}`);
  const read = (/** @type {string} */ address) => `[lindex [read_memory ${address} 32 1] 0]`;
  const check = `if {(${read('0xe0042000')} & 0xfff) != 0x423 || ((${read('0x1fff7a20')} >> 16) & 0xffff) != 256 || ${read('0x1fff7a10')} != ${words[0]} || ${read('0x1fff7a14')} != ${words[1]} || ${read('0x1fff7a18')} != ${words[2]}} {error "target identity mismatch"}`;
  const save = backup ? `dump_image {${backup}} 0x08000000 0x40000; set saved 1;` : '';
  const restore = backup ? `if {$saved} {reset halt; flash write_image erase {${backup}} 0x08000000 bin; verify_image {${backup}} 0x08000000 bin; reset run} elseif {$verified} {reset run} else {resume}` : 'if {$verified} {reset run} else {resume}';
  const run = 'for {set run 0} {$run < 5} {incr run} {reset halt; mww 0x20000000 0; reset run; set result 0; for {set poll 0} {$poll < 100000 && $result != 0x50415353 && $result != 0x4641494c} {incr poll} {set result [lindex [read_memory 0x20000000 32 1] 0]}; halt; echo "WICRO_FREERTOS_$run [read_memory 0x20000000 32 62]"; if {$result != 0x50415353} {error "FreeRTOS stress failed or timed out"}}';
  const script = `init; halt; set verified 0; set saved 0; set status [catch {${check}; set verified 1; ${save} reset halt; flash write_image erase {${firmware}} 0x08000000 bin; verify_image {${firmware}} 0x08000000 bin; ${run}} message]; set restore [catch {${restore}} restoreMessage]; if {$status || $restore} {echo "WICRO_ERROR test=$message restore=$restoreMessage backup=${backup}"; shutdown error} else {echo "WICRO_COMPLETE"; shutdown}`;
  const result = spawnSync('openocd', ['-f', 'interface/stlink.cfg', '-f', 'target/stm32f4x.cfg', '-c', script], { encoding: 'utf8', timeout: 120000 });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  const samples = [...output.matchAll(/WICRO_FREERTOS_(\d+) ((?:0x[0-9a-f]+\s*){62})/gi)];
  assert.equal(samples.length, 5, output);
  samples.forEach((sample, index) => {
    assert.equal(Number(sample[1]), index);
    const values = sample[2].trim().split(/\s+/).map((value) => Number.parseInt(value, 16));
    reportSample(context, 'hardware', index, values);
    verifySample(values);
  });
});

test('real FreeRTOS queue and scheduling stress in cortex-emu', { skip: !enabled || process.env.WICRO_CORTEX_EMU !== '1', timeout: 300000 }, async (context) => {
  const image = await firmwareImage();
  const directory = process.env.CORTEX_EMU_DIR;
  assert.ok(directory);
  const { default: CortexEmu } = await import(pathToFileURL(resolve(directory, 'wasm/cortex_emu.js')).href);
  const emulator = await new CortexEmu(resolve(directory, 'wasm/dist/cortex_emu.wasm')).initialize();
  const handle = emulator.create();
  try {
    emulator.configure(handle, CortexEmu.CORE_M4, 0x08000000, 262144, 0x20000000, 65536, 16000000);
    assert.equal(emulator.setDevice(handle, CortexEmu.DEVICE_STM32F401), 0);
    emulator.loadFirmware(handle, image);
    for (let run = 0; run < 5; run++) {
      emulator.write32(handle, 0x20000000, 0);
      emulator.reset(handle);
      for (let index = 0; index < 5000000 && !emulator.isHalted(handle) && emulator.read32(handle, 0x20000000) === 0; index++) emulator.step(handle);
      assert.equal(emulator.read32(handle, 0x20000000), 0x50415353, `run=${run} PC=0x${emulator.getReg(handle, 15).toString(16)} last=0x${emulator.getLastPc(handle).toString(16)} peripheral=0x${emulator.getUnhandledPeripheral(handle).toString(16)} faults=${emulator.getFaultCount(handle)} code=${emulator.getFaultCode(handle)} trace=${Array.from({ length: 16 }, (_, index) => emulator.getPcTrace(handle, index).toString(16)).join(',')}`);
      const values = Array.from({ length: 62 }, (_, index) => emulator.read32(handle, 0x20000000 + index * 4));
      reportSample(context, 'emulator', run, values);
      verifySample(values);
      assert.equal(emulator.getFaultCount(handle), 0);
    }
  } finally { emulator.destroy(handle); }
});