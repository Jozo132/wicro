import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elfToBin, extractArchiveMember } from '../src/elf-utils.js';
import { elfToEsp8266ArduinoBin, elfToEsp8266ArduinoOtaBin, validateEsp8266ArduinoImage, validateEsp8266ArduinoOtaImage } from '../src/esp8266-arduino-image.js';
import { validateRp2350Image } from '../src/rp2350-image.js';

const makeXtensaElf = () => {
  const encoder = new TextEncoder();
  const names = ['', '.shstrtab', '.text', '.rodata', '.irom0.text', '.text1', '.data'];
  const stringTable = encoder.encode(`${names.join('\0')}\0`);
  const nameOffsets = new Map();
  let nameOffset = 0;
  for (const name of names) {
    nameOffsets.set(name, nameOffset);
    nameOffset += encoder.encode(name).length + 1;
  }
  const sections = [
    { name: '.text', address: 0x40100000, data: Uint8Array.of(1, 2, 3) },
    { name: '.rodata', address: 0x3ffe8000, data: Uint8Array.of(4, 5) },
    { name: '.irom0.text', address: 0x40201010, data: Uint8Array.of(6, 7, 8, 9) },
    { name: '.text1', address: 0x40100010, data: Uint8Array.of(10, 11) },
    { name: '.data', address: 0x3ffe8010, data: Uint8Array.of(12, 13) }
  ];
  const sectionTableOffset = 52;
  const stringTableOffset = sectionTableOffset + names.length * 40;
  let dataOffset = stringTableOffset + stringTable.length;
  const offsets = sections.map((section) => {
    const offset = dataOffset;
    dataOffset += section.data.length;
    return offset;
  });
  const elf = new Uint8Array(dataOffset);
  const view = new DataView(elf.buffer);
  view.setUint32(0, 0x464c457f, true);
  elf[4] = 1; elf[5] = 1;
  view.setUint16(18, 94, true);
  view.setUint32(24, 0x40100000, true);
  view.setUint32(32, sectionTableOffset, true);
  view.setUint16(46, 40, true);
  view.setUint16(48, names.length, true);
  view.setUint16(50, 1, true);
  elf.set(stringTable, stringTableOffset);
  const stringHeader = sectionTableOffset + 40;
  view.setUint32(stringHeader, nameOffsets.get('.shstrtab') ?? 0, true);
  view.setUint32(stringHeader + 4, 3, true);
  view.setUint32(stringHeader + 16, stringTableOffset, true);
  view.setUint32(stringHeader + 20, stringTable.length, true);
  sections.forEach((section, index) => {
    const header = sectionTableOffset + (index + 2) * 40;
    view.setUint32(header, nameOffsets.get(section.name) ?? 0, true);
    view.setUint32(header + 4, 1, true);
    view.setUint32(header + 12, section.address, true);
    view.setUint32(header + 16, offsets[index] ?? 0, true);
    view.setUint32(header + 20, section.data.length, true);
    elf.set(section.data, offsets[index] ?? 0);
  });
  return elf;
};

test('ESP8266 Arduino OTA output is a valid app-only ROM image', () => {
  const image = elfToEsp8266ArduinoOtaBin(makeXtensaElf());
  assert.equal(image[0], 0xe9);
  assert.equal(image[1], 5);
  assert.equal(validateEsp8266ArduinoOtaImage(image).valid, true);
  const oneMegabyte = elfToEsp8266ArduinoOtaBin(makeXtensaElf(), { flashSizeCode: 2 });
  assert.equal(oneMegabyte[3], 0x20);
  assert.equal(validateEsp8266ArduinoOtaImage(oneMegabyte).flashSizeBytes, 1048576);

  const corrupt = image.slice();
  corrupt[corrupt.length - 1] = (corrupt[corrupt.length - 1] ?? 0) ^ 1;
  assert.throws(() => validateEsp8266ArduinoOtaImage(corrupt), /checksum/);
});

test('ESP8266 Arduino combined image preserves both ROM checksums', () => {
  const image = elfToEsp8266ArduinoBin(makeXtensaElf(), makeXtensaElf());
  assert.equal(image[0], 0xe9);
  assert.equal(image[4096], 0xe9);
  assert.equal(validateEsp8266ArduinoImage(image).valid, true);
  const oneMegabyte = elfToEsp8266ArduinoBin(makeXtensaElf(), makeXtensaElf(), { flashSizeCode: 2 });
  assert.equal(oneMegabyte[3], 0x20);
  assert.equal(oneMegabyte[4099], 0x20);
  assert.equal(validateEsp8266ArduinoImage(oneMegabyte).flashSizeBytes, 1048576);

  const corrupt = image.slice();
  corrupt[corrupt.length - 1] = (corrupt[corrupt.length - 1] ?? 0) ^ 1;
  assert.throws(() => validateEsp8266ArduinoImage(corrupt), /checksum/);
});

test('RP2350 Arduino OTA image validation checks architecture and both block links', () => {
  for (const riscv of [false, true]) {
    const image = new Uint8Array(4096), view = new DataView(image.buffer);
    const head = riscv ? 0 : 0x124, tail = 0x800, end = head + (riscv ? 20 : 8);
    view.setUint32(head, 0xffffded3, true);
    view.setUint32(head + 4, riscv ? 0x11010142 : 0x10210142, true);
    if (riscv) view.setUint32(head + 8, 0x344, true);
    view.setUint32(riscv ? head + 12 : 4, 0x10000401 - Number(riscv), true);
    view.setUint32(riscv ? head + 16 : 0, 0x20082000, true);
    view.setUint32(end, riscv ? 0x4ff : 0x1ff, true);
    view.setInt32(end + 4, tail - head, true);
    view.setUint32(end + 8, 0xab123579, true);
    view.setUint32(tail, 0xffffded3, true);
    view.setUint32(tail + 4, 0x1fe, true);
    view.setUint32(tail + 8, 0x1ff, true);
    view.setInt32(tail + 12, head - tail, true);
    view.setUint32(tail + 16, 0xab123579, true);
    assert.equal(validateRp2350Image(image).architecture, riscv ? 'riscv32' : 'armv8m-mainline');
    for (const offset of [end + 4, tail, tail + 4, tail + 8, tail + 12, tail + 16]) {
      const corrupt = image.slice();
      new DataView(corrupt.buffer).setUint32(offset, 0, true);
      assert.throws(() => validateRp2350Image(corrupt));
    }
  }
});

test('ar archive extraction resolves GNU long member names', () => {
  const encoder = new TextEncoder();
  /** @param {string} name @param {string} body */
  const member = (name, body) => `${name.padEnd(16)}${''.padEnd(12)}${''.padEnd(6)}${''.padEnd(6)}${''.padEnd(8)}${String(body.length).padEnd(10)}\`\n${body}${body.length % 2 ? '\n' : ''}`;
  const archive = encoder.encode(`!<arch>\n${member('//', 'crypto_ops.c.obj/\n')}${member('short.o/', 'one')}${member('/0', 'two')}`);
  assert.equal(new TextDecoder().decode(extractArchiveMember(archive, 'short.o')), 'one');
  assert.equal(new TextDecoder().decode(extractArchiveMember(archive, 'crypto_ops.c.obj')), 'two');
  const invalid = encoder.encode(`!<arch>\n${member('//', 'name/\n')}${member('/99', 'bad')}`);
  assert.throws(() => extractArchiveMember(invalid, 'name'), /Invalid ar long member name/);
});

test('ARM ELF RAM initializers are placed at the PT_LOAD flash address', async () => {
  // ELF32 format fixture: vectors in flash, .data VMA in RAM and LMA in flash.
  const elf = new Uint8Array(512);
  const v = new DataView(elf.buffer);
  v.setUint32(0, 0x464c457f, true); elf[4] = 1; elf[5] = 1;
  v.setUint16(18, 40, true); v.setUint32(28, 52, true); v.setUint32(32, 160, true);
  v.setUint16(42, 32, true); v.setUint16(44, 2, true); v.setUint16(46, 40, true); v.setUint16(48, 3, true);
  for (let i = 0; i < 2; i++) {
    const p = 52 + i * 32;
    v.setUint32(p, 1, true); v.setUint32(p + 4, 400 + i * 4, true);
    v.setUint32(p + 8, i ? 0x20000000 : 0x08000000, true);
    v.setUint32(p + 12, 0x08000000 + i * 4, true); v.setUint32(p + 16, 4, true);
    const s = 160 + i * 40;
    v.setUint32(s + 4, 1, true); v.setUint32(s + 8, 2, true);
    v.setUint32(s + 12, i ? 0x20000000 : 0x08000000, true);
    v.setUint32(s + 16, 400 + i * 4, true); v.setUint32(s + 20, 4, true);
  }
  // NOBITS RAM must not add a huge zero-filled gap to the firmware.
  v.setUint32(240 + 4, 8, true); v.setUint32(240 + 8, 2, true);
  v.setUint32(240 + 12, 0x20000004, true); v.setUint32(240 + 20, 1024, true);
  elf.set([1, 2, 3, 4, 5, 6, 7, 8], 400);
  assert.deepEqual([...await elfToBin(elf)], [1, 2, 3, 4, 5, 6, 7, 8]);
  v.setUint32(84 + 16, 500, true);
  v.setUint32(200 + 16, 510, true);
  await assert.rejects(elfToBin(elf), /Truncated/);
});
