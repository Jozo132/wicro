import { parsePlatformIoIni } from '../../arduino/src/index.js';
import { assertNoPlatformIoHooks } from '../../registry/src/libraries.js';

/** @param {string} value */
const splitFlags = (value) => {
  const tokens = value.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  for (const token of tokens) {
    if (!/^-D[A-Za-z_]\w*(?:=.*)?$/.test(token) || /["']/.test(token.replace(/"[^"]*"|'[^']*'/g, ''))) throw new Error(`Unsupported PlatformIO build flag: ${token}`);
  }
  return tokens;
};

/** @param {string} value */
const parseLibraries = (value) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
  const match = line.match(/^([A-Za-z0-9_.-]+)\/([^@]+?)(?:\s*@\s*(\S+))?$/);
  if (!match) throw new Error(`Unsupported PlatformIO library dependency: ${line}`);
  return { provider: /** @type {const} */ ('platformio'), owner: match[1], name: match[2].trim(), ...(match[3] ? { version: match[3] } : {}) };
});

/** @template {{board?:string,framework?:string,libraries?:import('../../registry/src/library-catalog.js').LibraryRequest[],build?:{sources?:string[],sourceDir?:string,flags?:string[],defines?:string[],formats?:string[]}}} T
 * @param {T} manifest @param {string} ini @returns {T & {build:{flags:string[]},libraries:import('../../registry/src/library-catalog.js').LibraryRequest[]}}
 */
export const applyPlatformIoSettings = (manifest, ini) => {
  assertNoPlatformIoHooks({ 'platformio.ini': ini }, manifest);
  const sections = parsePlatformIoIni(ini);
  if (Object.keys(sections.default).length || Object.keys(sections.platformio ?? {}).length) throw new Error('Unsupported global PlatformIO settings; configure them explicitly in Wicro');
  const environments = Object.keys(sections).filter((name) => name.startsWith('env:'));
  if (environments.length !== 1) throw new Error('platformio.ini must contain exactly one environment for Wicro');
  const environment = environments[0];
  const values = { ...sections.env, ...sections[environment] };
  const supported = new Set(['board', 'framework', 'build_flags', 'lib_deps']);
  for (const key of Object.keys(values)) if (!supported.has(key)) throw new Error(`Unsupported PlatformIO setting '${key}'; configure it explicitly in Wicro`);
  /** @param {string} value @param {string[]} stack @returns {string} */
  const expand = (value, stack = []) => value.replace(/\$\{([^}]+)\}/g, (_match, reference) => {
    const dot = reference.lastIndexOf('.');
    const section = reference.slice(0, dot), key = reference.slice(dot + 1);
    const identity = `${section}.${key}`;
    if (dot < 1 || stack.includes(identity) || !Object.hasOwn(sections[section] ?? {}, key)) throw new Error(`Unsupported or cyclic PlatformIO variable: ${reference}`);
    return expand(sections[section][key], [...stack, identity]);
  });
  for (const [key, value] of Object.entries(values)) {
    values[key] = expand(value);
    if (values[key].includes('${') || values[key].includes('$')) throw new Error(`Unsupported PlatformIO variable in ${key}`);
  }
  const aliases = { lolin_c3_mini: 'esp32-c3-supermini' };
  const board = values.board ? (aliases[/** @type {keyof typeof aliases} */ (values.board)] ?? values.board) : manifest.board;
  if (values.board && manifest.board && board !== manifest.board) throw new Error(`PlatformIO board '${values.board}' does not match Wicro board '${manifest.board}'`);
  if (values.framework && values.framework !== 'arduino') throw new Error(`Unsupported PlatformIO framework: ${values.framework}`);
  if (values.framework && manifest.framework && values.framework !== manifest.framework) throw new Error('PlatformIO and Wicro frameworks do not match');
  const flags = values.build_flags ? splitFlags(values.build_flags) : [];
  const libraries = values.lib_deps ? parseLibraries(values.lib_deps) : [];
  return { ...manifest, board, framework: manifest.framework ?? values.framework, build: { ...manifest.build, flags: [...(manifest.build?.flags ?? []), ...flags] }, libraries: [...(manifest.libraries ?? []), ...libraries] };
};