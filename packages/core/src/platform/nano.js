export const NANO_LINKER_SCRIPT = `ENTRY(__vectors)
MEMORY { text (rx) : ORIGIN = 0, LENGTH = 30720
 data (rw) : ORIGIN = 0x800100, LENGTH = 2048 }
SECTIONS {
 .text : { KEEP(*(.vectors)) *(.progmem*) . = ALIGN(2); *(.trampolines*) *(.lowtext*) __ctors_start = .; KEEP(*(.ctors .ctors.*)) KEEP(*(.init_array .init_array.*)) __ctors_end = .; __dtors_start = .; KEEP(*(.dtors .dtors.*)) __dtors_end = .; KEEP(*(.init0)) KEEP(*(.init1)) KEEP(*(.init2)) KEEP(*(.init3)) KEEP(*(.init4)) KEEP(*(.init5)) KEEP(*(.init6)) KEEP(*(.init7)) KEEP(*(.init8)) KEEP(*(.init9)) *(.text .text.*) *(.fini*) . = ALIGN(2); _etext = .; } >text
 .data : { __data_start = .; *(.data .data.*) *(.rodata .rodata.*) . = ALIGN(2); __data_end = .; } >data AT>text
 __data_load_start = LOADADDR(.data); __data_load_end = LOADADDR(.data)+SIZEOF(.data);
 .bss (NOLOAD) : { __bss_start = .; *(.bss .bss.*) *(COMMON) __bss_end = .; } >data
 .noinit (NOLOAD) : { *(.noinit*) __heap_start = .; } >data
 __stack = 0x8ff;
 PROVIDE(_Z11serialEventv = 0);
 /DISCARD/ : { *(.comment) *(.note*) *(.debug*) *(.stab*) }
}`;

/** @type {import('./registry.js').PlatformAdapter} */
export const nanoArduinoPlatformAdapter = Object.freeze({
  id: 'arduino-nano-avr', family: 'avr', architectures: Object.freeze(['avr']), frameworks: Object.freeze(['arduino']),
  defaultFirmwareFormat: 'avr-bin', programmerId: 'nano-stk500v1',
  matchesBoard: (board) => board.metadata.platform === 'arduino-nano-avr',
  async resolveCompileConfig({ host, projectManifest, project, libraryFiles }) {
    const root = host.sdkCacheDirectory;
    if (!root) throw new Error('The genuine AVR Arduino SDK is required');
    const inventory = /** @type {string[]} */ (JSON.parse(String(await host.readFile(`${root}/inventory.json`, { encoding: 'utf8' }))));
    const names = inventory.filter((name) => /^core\/[^/]+\.(c|cpp)$/.test(name) && !['core/CDC.cpp', 'core/USBCore.cpp', 'core/PluggableUSB.cpp'].includes(name));
    const includeDirs = ['compat', '/sdk/core', '/sdk/variants/eightanaloginputs', '/sdk/avr/include', '/sdk/gcc/include'];
    const pgmspace = String(await host.readFile(`${root}/avr/include/avr/pgmspace.h`, { encoding: 'utf8' }))
      .replace('#define __ATTR_PROGMEM__ __attribute__((__progmem__))', '#define __ATTR_PROGMEM__ __attribute__((__section__(".progmem.data")))')
      .replace(/^(typedef\s+[^;\n]+)\s+PROGMEM\s+(prog_\w+;)/gm, '$1 $2');
    const build = /** @type {{sources?:string[],flags?:string[],defines?:string[]}} */ (projectManifest.build ?? {});
    let scan = '';
    for (const path of build.sources ?? ['main.ino']) scan += String(await host.readFile(`${project}/${path}`, { encoding: 'utf8' }));
    const librarySources = Object.entries(libraryFiles ?? {}).filter(([path]) => /\.(c|cpp|h|hpp)$/.test(path) && !/\/(examples|tests?|extras)\//i.test(path));
    for (const [, bytes] of librarySources) scan += '\n' + new TextDecoder().decode(bytes);
    const selected = new Set();
    for (;;) {
      let added = false;
      for (const match of scan.matchAll(/^\s*#\s*include\s*[<"]([^">]+)[">]/gm)) {
        if (librarySources.some(([path]) => path.endsWith('/' + match[1]))) continue;
        const candidate = inventory.find((path) => path.startsWith('libraries/') && path.endsWith('/' + match[1]) && path.includes('/src/'));
        const library = candidate?.split('/')[1];
        if (!library || selected.has(library)) continue;
        selected.add(library); added = true; includeDirs.push(`/sdk/libraries/${library}/src`);
        for (const path of inventory.filter((path) => path.startsWith(`libraries/${library}/src/`))) {
          if (/\.(c|cpp|S)$/.test(path)) names.push(path);
          if (/\.(h|hpp|c|cpp)$/.test(path)) scan += '\n' + String(await host.readFile(`${root}/${path}`, { encoding: 'utf8' }));
        }
      }
      if (!added) break;
    }
    /** @type {Array<{name:string,source:string,language:'c'|'c++'|'assembly',includeDirs:string[],compilerFlags:string[]}>} */
    const extraUnits = [];
    for (const name of [...new Set(names)].sort()) {
      const source = await host.readFile(`${root}/${name}`, { encoding: 'utf8' });
      if (typeof source !== 'string') throw new Error(`Missing Arduino core source ${name}`);
      extraUnits.push({ name: `${name}.o`, source, language: name.endsWith('.S') ? 'assembly' : name.endsWith('.cpp') ? 'c++' : 'c', includeDirs: [`/sdk/${name.split('/').slice(0, -1).join('/')}`], compilerFlags: name.endsWith('.S') ? ['-x', 'assembler-with-cpp'] : [] });
    }
    return {
      compilerFlags: ['-std=gnu++11', '-Os', '-ffunction-sections', '-fdata-sections', '-fno-builtin', '-Wno-unknown-attributes', '-fno-exceptions', '-fno-rtti', '-fno-threadsafe-statics', ...(build.flags ?? [])],
      defines: ['F_CPU=16000000L', 'ARDUINO=10819', 'ARDUINO_AVR_NANO', 'ARDUINO_ARCH_AVR', '__DELAY_BACKWARD_COMPATIBLE__', '__STDC_LIMIT_MACROS', ...(build.defines ?? [])],
      includeDirs, files: { 'compat/avr/pgmspace.h': pgmspace }, preopens: { '/sdk': root }, extraUnits
    };
  },
  async prepareLinkPlan({ host, compiledObjects }) {
    const root = host.sdkCacheDirectory;
    if (!root) throw new Error('Nano Arduino SDK is missing');
    const crt = await host.readFile(`${root}/lib/avr5/crtatmega328p.o`, { encoding: 'binary' });
    if (!(crt instanceof Uint8Array)) throw new Error('Genuine AVR C runtime startup is required');
    return { preObjects: { 'crt.o': crt }, objects: compiledObjects, preopens: { '/sdk': root },
      archivePaths: ['libatmega328p.a', 'libc.a', 'libm.a', 'libgcc.a'].map((name) => `/sdk/lib/avr5/${name}`),
      linkerScripts: { 'nano.ld': NANO_LINKER_SCRIPT }, entry: '__vectors', firmwareFormat: 'avr-bin' };
  }
});
