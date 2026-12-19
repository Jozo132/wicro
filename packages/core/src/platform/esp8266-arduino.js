/** @typedef {{variant:string}} Esp8266ArduinoRecipe */
/** @param {import('../index.js').WicroHostAdapter} host @param {string} root @param {string} path */
const text = async (host, root, path) => {
  const value = await host.readFile(`${root}/${path}`, { encoding: 'utf8' });
  if (typeof value !== 'string') throw new Error(`Missing ESP8266 Arduino input ${path}`);
  return value;
};

/** Fold GNU xtensa-lx106-elf-as in-place R_XTENSA_32 addends into Elf32_Rela.r_addend
 * so LLD (which uses S + A without adding *loc) produces identical relocation results.
 * Works on both single Xtensa ELF32 relocatable objects and GNU ar (.a) archives.
 * @param {Uint8Array} bytes
 */
const normalizeXtensaElfSlice = (bytes, start, length) => {
  if (length < 52 || bytes[start] !== 0x7f || bytes[start + 1] !== 0x45 || bytes[start + 2] !== 0x4c || bytes[start + 3] !== 0x46 || bytes[start + 4] !== 1 || bytes[start + 5] !== 1) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, length);
  if (view.getUint16(18, true) !== 94) return; // EM_XTENSA
  const shoff = view.getUint32(32, true), shentsize = view.getUint16(46, true), shnum = view.getUint16(48, true);
  if (shentsize < 40 || !shnum || shoff + shentsize * shnum > length) return;
  for (let i = 0; i < shnum; i++) {
    const sh = shoff + i * shentsize;
    if (view.getUint32(sh + 4, true) !== 4) continue; // SHT_RELA
    const relaOff = view.getUint32(sh + 16, true), relaSize = view.getUint32(sh + 20, true);
    const targetIdx = view.getUint32(sh + 28, true), entSize = view.getUint32(sh + 36, true) || 12;
    if (targetIdx >= shnum || entSize < 12 || relaOff + relaSize > length) continue;
    const tsh = shoff + targetIdx * shentsize;
    if (view.getUint32(tsh + 4, true) !== 1) continue; // SHT_PROGBITS
    const targetOff = view.getUint32(tsh + 16, true), targetSize = view.getUint32(tsh + 20, true);
    if (targetOff + targetSize > length) continue;
    for (let pos = relaOff; pos + entSize <= relaOff + relaSize; pos += entSize) {
      const rOff = view.getUint32(pos, true), rInfo = view.getUint32(pos + 4, true);
      if ((rInfo & 0xff) !== 1 || rOff + 4 > targetSize) continue; // R_XTENSA_32
      const inplace = view.getInt32(targetOff + rOff, true);
      if (inplace === 0) continue;
      const addend = view.getInt32(pos + 8, true);
      view.setInt32(pos + 8, (addend + inplace) | 0, true);
      view.setUint32(targetOff + rOff, 0, true);
    }
  }
};

/** @param {Uint8Array} input */
export const normalizeXtensaRelocations = (input) => {
  const bytes = new Uint8Array(input);
  if (bytes.length >= 8 && bytes[0] === 0x21 && bytes[1] === 0x3c && bytes[2] === 0x61 && bytes[3] === 0x72 && bytes[4] === 0x63 && bytes[5] === 0x68 && bytes[6] === 0x3e && bytes[7] === 0x0a) {
    let pos = 8;
    while (pos + 60 <= bytes.length) {
      let size = 0;
      for (let i = 48; i < 58; i++) {
        const c = bytes[pos + i];
        if (c >= 48 && c <= 57) size = size * 10 + (c - 48);
      }
      pos += 60;
      if (pos + size > bytes.length) break;
      normalizeXtensaElfSlice(bytes, pos, size);
      pos += size + (size & 1);
    }
  } else {
    normalizeXtensaElfSlice(bytes, 0, bytes.length);
  }
  return bytes;
};

/** Expand only the checksum-pinned upstream ESP8266 linker template's declared
 * vtable/FP branches. Unknown directives fail instead of running Python hooks.
 * @param {string} source @param {string} vtables
 */
export const prepareEsp8266ArduinoScript = (source, vtables) => {
  const active = [true], output = [];
  for (const line of source.split('\n')) {
    const condition = line.match(/^#if(?:def)?\s+(.+)$/);
    if (condition) {
      const expr = condition[1].trim();
      if (!['VTABLES_IN_DRAM','VTABLES_IN_FLASH','VTABLES_IN_IRAM','FP_IN_IROM','defined(VTABLES_IN_IRAM) || defined(VTABLES_IN_FLASH)'].includes(expr)) throw new Error(`Unknown ESP8266 linker condition ${expr}`);
      active.push(Boolean(active.at(-1)) && expr.includes('VTABLES_IN_FLASH')); continue;
    }
    if (line.startsWith('#endif')) { if (active.length === 1) throw new Error('Unbalanced linker template'); active.pop(); continue; }
    if (!active.at(-1)) continue;
    if (line.startsWith('#include "eagle.app.v6.common.ld.vtables.h"')) output.push(vtables);
    else if (line.startsWith('#')) throw new Error(`Unknown linker directive ${line}`);
    else output.push(line);
  }
  if (active.length !== 1) throw new Error('Unclosed linker template');
  return output.join('\n').replaceAll('MMU_IRAM_SIZE', '32768')
    .replace('  irom0_0_phdr PT_LOAD;\n}', '  irom0_0_phdr PT_LOAD;\n  iram1_1_phdr PT_LOAD;\n  dram0_1_phdr PT_LOAD;\n  iram1_2_phdr PT_LOAD;\n}')
    .replace('    *(.ver_number)', String.raw`    *cont_S.S.o(.irom0.text.literal .irom0.text)
    *(.ver_number)`)
    .replace('    *libgcc.a:_umoddi3.o(.literal .text)', '    *libgcc.a:_umoddi3.o(.literal .text)\n    *libgcc.a:_moddi3.o(.literal .text)\n    *libgcc.a:_divdi3.o(.literal .text)')
    .replace('    KEEP (*(.ctors))', '    KEEP (*(.ctors))\n    KEEP (*(SORT_BY_INIT_PRIORITY(.init_array.*)))\n    KEEP (*(.init_array))')
    .replace('    *(.irom0.literal .irom.literal .irom.text.literal .irom0.text .irom0.text.* .irom.text .irom.text.*)', '    *(.irom0.literal .irom.literal .irom.text.literal .irom0.text .irom0.text.* *irom0.text.* .irom.text .irom.text.*)')
    .replace('    *(.text.app_entry*)', '    *.cpp.o(.literal.app_entry* .text.app_entry*)\n    *(.text.app_entry*)')
    .replace(String.raw`     *(.UserEnter.text)
    . = ALIGN(16);
    *(.DebugExceptionVector.text)
    . = ALIGN(16);
    *(.NMIExceptionVector.text)
    . = ALIGN(16);
    *(.KernelExceptionVector.text)
    LONG(0)
    LONG(0)
    LONG(0)
    LONG(0)
    . = ALIGN(16);
    *(.UserExceptionVector.text)
    LONG(0)
    LONG(0)
    LONG(0)
    LONG(0)
    . = ALIGN(16);
    *(.DoubleExceptionVector.text)
    LONG(0)
    LONG(0)
    LONG(0)
    LONG(0)
    . = ALIGN (16);`, String.raw`    . = _text_start + 0x10;
    *(.DebugExceptionVector.text)
    . = _text_start + 0x1c;
    *(.NMIExceptionVector.text)
    . = _text_start + 0x30;
    *(.KernelExceptionVector.text)
    . = _text_start + 0x4c;
    *(.UserExceptionVector.text)
    . = _text_start + 0x70;
    *(.DoubleExceptionVector.text)
    . = _text_start + 0x80;
    *(.UserEnter.text)
    . = ALIGN(16);`)
    .replace('*.c.o(.literal* .text*)', '*.c.o(.literal* .text* *irom.text.*)')
    .replace('*.cpp.o(EXCLUDE_FILE (umm_malloc.cpp.o) .literal* EXCLUDE_FILE (umm_malloc.cpp.o) .text*)', '*.cpp.o(EXCLUDE_FILE (*umm_malloc*.cpp.o) .literal* EXCLUDE_FILE (*umm_malloc*.cpp.o) .text* EXCLUDE_FILE (*umm_malloc*.cpp.o) *irom.text.*)')
    .replace('*.cc.o(.literal* .text*)', '*.cc.o(.literal* .text* *irom.text.*)')
    .replace('    *(.literal .text .iram.literal .iram.text .iram.text.* .literal.* .text.* .stub .gnu.warning .gnu.linkonce.literal.* .gnu.linkonce.t.*.literal .gnu.linkonce.t.*)', '    *(.literal .text .iram.literal .iram.text .iram.text.* .literal.* .text.* .stub .gnu.warning .gnu.linkonce.literal.* .gnu.linkonce.t.*.literal .gnu.linkonce.t.*)\n    *(*iram.text.*)')
    .replace('    _etext = .;\n  } >iram1_0_seg :iram1_0_phdr', '    _etext = .;\n  } >iram1_0_seg :iram1_1_phdr')
    .replace('    _rodata_end = ABSOLUTE(.);\n  } >dram0_0_seg :dram0_0_phdr', '    _rodata_end = ABSOLUTE(.);\n  } >dram0_0_seg :dram0_1_phdr')
    .replace('    _lit4_end = ABSOLUTE(.);\n  } >iram1_0_seg :iram1_0_phdr', '    _lit4_end = ABSOLUTE(.);\n  } >iram1_0_seg :iram1_2_phdr')
    .replace('INCLUDE "../ld/eagle.rom.addr.v6.ld"', 'INCLUDE "rom.ld"');
};

/** @type {import('./registry.js').PlatformAdapter} */
export const esp8266ArduinoPlatformAdapter = Object.freeze({
  id:'espressif-esp8266-arduino', family:'esp8266', architectures:Object.freeze(['xtensa']), frameworks:Object.freeze(['arduino']), defaultFirmwareFormat:'esp8266-arduino',
  matchesBoard:(board)=>board.metadata.platform==='espressif-esp8266-arduino',
  async resolveCompileConfig({host,board,project,projectManifest,libraryFiles}) {
    const root=host.sdkCacheDirectory, recipe=/** @type {Esp8266ArduinoRecipe} */(board.metadata.esp8266Arduino);
    if(!root||!recipe?.variant)throw new Error('Genuine ESP8266 Arduino SDK and variant required');
    const inventory=/** @type {string[]} */(JSON.parse(await text(host,root,'inventory.json')));
    const files={'wicro-esp8266-compat.h':'#ifndef PSTRN\n#define PSTRN(s,n) (__extension__({static const char __pstr__[] __attribute__((__aligned__(n))) __attribute__((section(".irom0.pstr.wicro"))) = (s); &__pstr__[0];}))\n#endif\n'};
    const core='framework/cores/esp8266', paths=inventory.filter((path)=>path.startsWith(core+'/')&&/\.(c|cpp|S)$/.test(path));
    const includeDirs=[`/sdk/${core}`,`/sdk/framework/variants/${recipe.variant}`,'/sdk/framework/tools/sdk/include','/sdk/framework/tools/sdk/lwip2/include','/sdk/sysroot/include/c++/10.3.0','/sdk/sysroot/include/c++/10.3.0/xtensa-lx106-elf','/sdk/gcc/include','/sdk/sysroot/include','/sdk/gcc/include-fixed','/sdk/tool/include'];
    const build=/** @type {{sources?:string[],flags?:string[],defines?:string[]}} */(projectManifest.build??{});
    let scan='';for(const path of build.sources??['main.ino'])scan+=await text(host,project,path);for(const value of Object.values(libraryFiles??{}))scan+='\n'+new TextDecoder().decode(value);
    const selected=new Set();
    for(;;){let added=false;for(const match of scan.matchAll(/^\s*#\s*include\s*[<"]([^">]+)[">]/gm)){
      const candidate=inventory.find((path)=>path.startsWith('framework/libraries/')&&path.endsWith('/'+match[1])&&!/\/(examples|tests?)\//.test(path));const library=candidate?.split('/')[2];
      if(!library||selected.has(library))continue;selected.add(library);added=true;includeDirs.push(`/sdk/framework/libraries/${library}/src`,`/sdk/framework/libraries/${library}`);
      for(const path of inventory.filter((path)=>path.startsWith(`framework/libraries/${library}/`)&&!/\/(examples|tests?)\//.test(path))){
        if(library==='LittleFS'&&(path.includes('/lib/littlefs/bd/')||path==='framework/libraries/LittleFS/src/lfs.c'||path==='framework/libraries/LittleFS/src/lfs_util.c'))continue;
        if(/\.(c|cpp|S)$/.test(path))paths.push(path);if(/\.(h|hpp|c|cpp)$/.test(path))scan+='\n'+await text(host,root,path);
      }
    }if(!added)break;}
    /** @type {Array<{name:string,source:string,language:'c'|'c++'|'assembly',includeDirs:string[],compilerFlags:string[]}>} */const extraUnits=[];
    for(const path of [...new Set(paths)].sort()){
      let source=(await text(host,root,path)).replace(/, nothrow(?=\)\))/g,'');
      if(path===`${core}/gdb_hooks.cpp`)source=source.replace('static bool IRAM_ATTR __gdb_no_op()', 'bool IRAM_ATTR __gdb_no_op()');
      if(path===`${core}/core_esp8266_postmortem.cpp`)source=source.replace('static void postmortem_report(uint32_t sp_dump)', 'extern "C" __attribute__((used)) void postmortem_report(uint32_t sp_dump)');
      if(path===`${core}/cont.S`)source=source.replaceAll('.section .irom0.text','.section .irom0.text,"ax"').replace(/^\s*\.text\s*$/gm,'    .section .text,"ax"');
      const extension=path.slice(path.lastIndexOf('.')+1);
      extraUnits.push({name:path.replace(/\W/g,'_')+'.'+extension+'.o',source,language:extension==='S'?'assembly':extension==='cpp'?'c++':'c',includeDirs:['/sdk/'+path.split('/').slice(0,-1).join('/')],compilerFlags:extension==='S'?['-x','assembler-with-cpp']:[]});
    }
    extraUnits.push({name:'wicro-esp8266-atomic.c.o',source:'unsigned char __atomic_load_1(const volatile void *address, int order) { (void)order; __asm__ __volatile__("" ::: "memory"); unsigned char value = *(const volatile unsigned char *)address; __asm__ __volatile__("" ::: "memory"); return value; }',language:'c',includeDirs:[],compilerFlags:[]});
    return {compilerFlags:['-std=gnu++17','-include','/tmp/wicro-esp8266-compat.h','-Os','-fintegrated-as','-mlongcalls','-mtext-section-literals','-fno-rtti','-fno-exceptions','-fno-builtin','-ffunction-sections','-fdata-sections','-falign-functions=4','-Wno-unknown-attributes','-Wno-ignored-attributes',...(build.flags??[])],defines:['__ets__','ICACHE_FLASH','_GNU_SOURCE','ESP8266','ARDUINO=10819','ARDUINO_ARCH_ESP8266',`ARDUINO_BOARD="${board.id}"`,`F_CPU=${board.clockHz}L`,'NONOSDK22x_190703=1','LWIP_OPEN_SRC','TCP_MSS=1460','LWIP_FEATURES=1','LWIP_IPV6=0','VTABLES_IN_FLASH','MMU_IRAM_SIZE=0x8000','MMU_ICACHE_SIZE=0x8000',...(build.defines??[])],includeDirs,extraUnits,files,preopens:{'/sdk':root}};
  },
  async prepareLinkPlan({host,compiledObjects,projectManifest}) {
    const root=host.sdkCacheDirectory;if(!root)throw new Error('ESP8266 Arduino SDK missing');
    const flashLayout=projectManifest.build?.flashLayout??'4m1m';
    const flashProfiles={'1m64':2,'4m1m':4};
    const flashSizeCode=flashProfiles[flashLayout];
    if(!flashSizeCode)throw new Error(`Unsupported ESP8266 Arduino flash layout ${flashLayout}`);
    const rom=await text(host,root,'framework/tools/sdk/ld/eagle.rom.addr.v6.ld');
    const common=prepareEsp8266ArduinoScript(await text(host,root,'framework/tools/sdk/ld/eagle.app.v6.common.ld.h'),await text(host,root,'framework/tools/sdk/ld/eagle.app.v6.common.ld.vtables.h')).replace('INCLUDE "rom.ld"',rom);
    const flash=(await text(host,root,`framework/tools/sdk/ld/eagle.flash.${flashLayout}.ld`)).replace('INCLUDE "local.eagle.app.v6.common.ld"',common);
    const eboot=await host.readFile(`${root}/framework/bootloaders/eboot/eboot.elf`,{encoding:'binary'});if(!(eboot instanceof Uint8Array))throw new Error('Genuine ESP8266 eboot ELF required');
    const libraries=['hal','phy','pp','net80211','lwip2-1460-feat','wpa','crypto','main','wps','bearssl','espnow','smartconfig','airkiss','wpa2','stdc++','m','c','gcc'];
    const sdkLibDirs=['framework/tools/sdk/lib/NONOSDK22x_190703','framework/tools/sdk/lib','lib'];
    /** @type {Record<string, Uint8Array>} */const archives={};
    for(const lib of libraries){
      for(const dir of sdkLibDirs){
        try{
          const raw=await host.readFile(`${root}/${dir}/lib${lib}.a`,{encoding:'binary'});
          if(raw instanceof Uint8Array){archives[`xtensa-lib/lib${lib}.a`]=normalizeXtensaRelocations(raw);break;}
        }catch{/* Try next library search directory. */}
      }
    }
    /** @type {Record<string, Uint8Array>} */const objects={};
    for(const [name,data] of Object.entries(compiledObjects))objects[name]=normalizeXtensaRelocations(data);
    return {objects,archives,preopens:{'/sdk':root},libraryPaths:['xtensa-lib','/sdk/framework/tools/sdk/lib/NONOSDK22x_190703','/sdk/framework/tools/sdk/lib','/sdk/lib'],libraries,linkerScripts:{'flash.ld':flash},entry:'app_entry',undefinedSymbols:['app_entry'],extraLinkerArgs:['--gc-sections','--no-check-sections','--wrap=system_restart_local','--wrap=spi_flash_read'],firmwareFormat:'esp8266-arduino',imageOptions:{eboot,flashSizeCode}};
  }
});
