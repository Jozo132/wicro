import { zlibSync, unzlibSync } from 'fflate';

export const clangResourceSection = 'wicro.clang.resources.v1';
export const newlibResourceSection = 'wicro.newlib.arm.headers.v1';
/** @type {WeakMap<WebAssembly.Module, Map<string, Record<string,string>|null>>} */
const decodedResources = new WeakMap();

/** @param {number} value */
const encodeLength = (value) => {
  const bytes = [];
  do {
    let byte = value & 0x7f;
    value = Math.floor(value / 128);
    if (value) byte |= 0x80;
    bytes.push(byte);
  } while (value);
  return bytes;
};

/** @param {Uint8Array} wasm @param {Record<string, string>} headers @param {string} [section] */
export const embedClangResources = (wasm, headers, section = clangResourceSection) => {
  const encoder = new TextEncoder();
  const name = encoder.encode(section);
  const body = zlibSync(encoder.encode(JSON.stringify(Object.fromEntries(Object.entries(headers).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)))), { level: 9 });
  const nameLength = encodeLength(name.length);
  const sectionLength = encodeLength(nameLength.length + name.length + body.length);
  if (wasm.length < 8) throw new Error('Invalid WASM module');
  /** @param {number} offset */
  const readLength = (offset) => {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      if (offset >= wasm.length) throw new Error('Invalid WASM section length');
      const byte = wasm[offset++];
      value += (byte & 0x7f) * 2 ** (index * 7);
      if ((byte & 0x80) === 0 && value <= 0xffffffff) return { value, offset };
    }
    throw new Error('Invalid WASM section length');
  };
  const parts = [wasm.subarray(0, 8)];
  let cursor = 8;
  while (cursor < wasm.length) {
    const start = cursor;
    const id = wasm[cursor++];
    const size = readLength(cursor);
    const end = size.offset + size.value;
    if (end > wasm.length) throw new Error('Invalid WASM section length');
    let replace = false;
    if (id === 0) {
      const customName = readLength(size.offset);
      const nameEnd = customName.offset + customName.value;
      if (nameEnd > end) throw new Error('Invalid WASM custom section');
      replace = customName.value === name.length && name.every((byte, index) => byte === wasm[customName.offset + index]);
    }
    if (!replace) parts.push(wasm.subarray(start, end));
    cursor = end;
  }
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0) + 1 + sectionLength.length + nameLength.length + name.length + body.length);
  let offset = 0;
  for (const part of [...parts, [0], sectionLength, nameLength, name, body]) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** @param {WebAssembly.Module} module @param {string} [section] @returns {Record<string, string> | null} */
export const readClangResources = (module, section = clangResourceSection) => {
  let cached = decodedResources.get(module);
  if (!cached) {
    cached = new Map();
    decodedResources.set(module, cached);
  }
  if (cached.has(section)) return cached.get(section) ?? null;
  const sections = WebAssembly.Module.customSections(module, section);
  if (sections.length === 0) {
    cached.set(section, null);
    return null;
  }
  if (sections.length !== 1) throw new Error('LLVM WASM has multiple Clang resource sections');
  const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unzlibSync(new Uint8Array(sections[0]))));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid Clang resource section');
  for (const [name, content] of Object.entries(parsed)) {
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some((part) => !part || part === '.' || part === '..') || typeof content !== 'string') {
      throw new Error('Invalid Clang resource path or contents');
    }
  }
  cached.set(section, parsed);
  return parsed;
};

/** @param {string[]} args */
export const useArmNewlibHeaders = (args) => {
  if (args.includes('-nostdinc') || args.includes('-nostdlibinc')) return false;
  let target = '';
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--target' || args[index] === '-target') target = args[++index] ?? '';
    else if (args[index].startsWith('--target=')) target = args[index].slice(9);
  }
  return /^(arm|thumb)(?:v[0-9]|-)/.test(target);
};