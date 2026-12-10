import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

for (const example of ['blink', 'blink-without-delay', 'button', 'analog-read-serial', 'serial-echo']) {
  for (const board of ['arduino-nano', 'esp32-c3-supermini', 'stm32f103c8', 'stm32f401rc']) {
    test(`classic Arduino firmware: ${example} / ${board}`, {
      skip: process.env.WICRO_ARDUINO_EXAMPLES_BUILD !== '1' ? 'Set WICRO_ARDUINO_EXAMPLES_BUILD=1 with the LLVM and target SDK caches populated' : false,
      timeout: 120_000
    }, async () => {
      const directory = await mkdtemp(join(tmpdir(), 'wicro-arduino-examples-'));
      try {
        const project = join(directory, example);
        await cp(resolve('examples/arduino', example), project, { recursive: true, filter: (source) => !source.split('/').includes('.wicro') });
        const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', `--project=${project}`, `--board=${board}`, '--offline', '--json'], { encoding: 'utf8', timeout: 120_000 });
        assert.equal(build.status, 0, `${example} / ${board}: ${build.stdout}\n${build.stderr}`);
        const result = JSON.parse(build.stdout);
        assert.equal(result.kind, 'firmware', `${example} / ${board}`);
        assert.ok(result.binBytes > 0, `${example} / ${board}`);
      } finally { await rm(directory, { recursive: true, force: true }); }
    });
  }
}

for (const [board, examples] of [
  ['esp32-c3-supermini', ['ssd1306-display', 'ethernet-w5500', 'dht-temperature', 'vovk-plc-runtime']],
  ['arduino-nano', ['ssd1306-display', 'ethernet-w5500', 'dht-temperature']],
  ['stm32f103c8', ['ssd1306-display', 'ethernet-w5500', 'dht-temperature', 'vovk-plc-runtime']],
  ['stm32f401rc', ['vovk-plc-runtime']],
  ['rp2040', ['vovk-plc-runtime']],
  ['raspberry-pi-pico-2', ['ssd1306-display', 'ethernet-w5500', 'dht-temperature', 'vovk-plc-runtime']],
  ['rp2350-riscv', ['ssd1306-display', 'ethernet-w5500', 'dht-temperature']]
]) {
  for (const example of examples) {
    test(`Arduino library firmware: ${example} / ${board}`, {
      skip: process.env.WICRO_ARDUINO_LIBRARY_EXAMPLES_BUILD !== '1' ? 'Set WICRO_ARDUINO_LIBRARY_EXAMPLES_BUILD=1 to build with real SDKs and library dependencies' : false,
      timeout: 120_000
    }, async () => {
      const directory = await mkdtemp(join(tmpdir(), 'wicro-arduino-libraries-'));
      try {
        const project = join(directory, example);
        await cp(resolve('examples/arduino', example), project, { recursive: true, filter: (source) => !source.split('/').includes('.wicro') && !source.endsWith('wicro-libraries.lock.json') });
        const build = spawnSync(process.execPath, ['packages/wicro/bin/wicro.js', 'build', `--project=${project}`, `--board=${board}`, '--json'], { encoding: 'utf8', timeout: 120_000 });
        assert.equal(build.status, 0, `${example} / ${board}: ${build.stdout}\n${build.stderr}`);
        const result = JSON.parse(build.stdout);
        assert.equal(result.kind, 'firmware', `${example} / ${board}`);
        assert.ok(result.binBytes > 0, `${example} / ${board}`);
        assert.ok(result.libraries.length > 0, `${example} / ${board}`);
        if (example === 'vovk-plc-runtime' && (board === 'rp2040' || board === 'raspberry-pi-pico-2')) {
          const elf = await readFile(result.elf);
          assert.ok(elf.includes(Buffer.from('_ZN11EEPROMClass5beginEj')), 'Pico EEPROM initialization must be linked');
          assert.ok(elf.includes(Buffer.from('_ZN11EEPROMClass6commitEv')), 'Pico EEPROM commit must be linked');
        }
        if (board === 'arduino-nano' && example === 'ssd1306-display') assert.ok(result.memory.totalRamBytes < 1024, 'OLED font and splash data must be placed in AVR flash');
      } finally { await rm(directory, { recursive: true, force: true }); }
    });
  }
}