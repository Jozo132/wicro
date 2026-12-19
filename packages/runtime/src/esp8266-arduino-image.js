const FLASH_PROFILES = Object.freeze({
  2: Object.freeze({ flashSizeBytes: 1048576, maxCombinedBytes: 0xe9ff0 }),
  4: Object.freeze({ flashSizeBytes: 4194304, maxCombinedBytes: 0xfeff0 })
});

/** @param {number} code */
const flashProfile = (code) => {
  const profile = FLASH_PROFILES[code];
  if (!profile) throw new Error(`Unsupported ESP8266 Arduino flash-size code ${code}`);
  return profile;
};

/** @param {Uint8Array} elf */
const sections = (elf) => {
  if (elf.length < 52) throw new Error('Truncated ESP8266 ELF');
  const v = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  if (v.getUint32(0,true)!==0x464c457f || v.getUint16(18,true)!==94 || elf[4]!==1 || elf[5]!==1) throw new Error('Expected Xtensa ELF32');
  const base=v.getUint32(32,true), size=v.getUint16(46,true), count=v.getUint16(48,true), strings=v.getUint16(50,true);
  if(size<40||!count||strings>=count||base+size*count>elf.length)throw new Error('Invalid ELF section table');
  const names=v.getUint32(base+strings*size+16,true);
  /** @type {Map<string,{address:number,data:Uint8Array}>} */const result=new Map();
  for(let i=0;i<count;i++){
    const at=base+i*size, offset=v.getUint32(at+16,true), length=v.getUint32(at+20,true);if(v.getUint32(at+4,true)===8||!length)continue;
    let n=names+v.getUint32(at,true),end=n;while(end<elf.length&&elf[end])end++;
    if(end===elf.length||offset+length>elf.length)throw new Error('Truncated ELF section');
    const name=new TextDecoder().decode(elf.subarray(n,end));result.set(name,{address:v.getUint32(at+12,true),data:elf.subarray(offset,offset+length)});
  }
  return {entry:v.getUint32(24,true),sections:result};
};
/** @param {Uint8Array} elf @param {string[]} names */
const romImage = (elf,names,flashSizeCode=4) => {
  flashProfile(flashSizeCode);
  const parsed=sections(elf), segments=names.map((name)=>parsed.sections.get(name)??{address:0,data:new Uint8Array()});
  const paddedSize=(segment)=>(segment.data.length+3)&~3;
  const length=8+segments.reduce((sum,segment)=>sum+8+paddedSize(segment),0), bytes=new Uint8Array(Math.floor(length/16)*16+16),v=new DataView(bytes.buffer);
  bytes.set([0xe9,segments.length,2,flashSizeCode<<4]);v.setUint32(4,parsed.entry,true);let offset=8,checksum=0xef;
  for(const segment of segments){const size=paddedSize(segment);v.setUint32(offset,segment.address,true);v.setUint32(offset+4,size,true);bytes.set(segment.data,offset+8);offset+=8+size;for(const byte of segment.data)checksum^=byte;}
  bytes[bytes.length-1]=checksum;return bytes;
};
/** Genuine Arduino ESP8266 eboot + application image at flash offsets 0 and 0x1000.
 * @param {Uint8Array} elf @param {Uint8Array} eboot @param {{flashSizeCode?:number}} [options]
 */
export const elfToEsp8266ArduinoBin = (elf,eboot,options={}) => {
  const flashSizeCode=options.flashSizeCode??4,profile=flashProfile(flashSizeCode);
  const boot=romImage(eboot,['.text','.rodata'],flashSizeCode), app=romImage(elf,['.irom0.text','.text','.text1','.data','.rodata'],flashSizeCode);
  if(boot.length+8>4096||app.length<32||4096+app.length>profile.maxCombinedBytes)throw new Error('ESP8266 Arduino image exceeds its eboot/application profile');
  const bytes=new Uint8Array(4096+app.length).fill(0xaa);bytes.set(boot);bytes.set(app,4096);
  validateEsp8266ArduinoImage(bytes);return bytes;
};
/** Application-only image accepted by the ESP8266 Update API.
 * @param {Uint8Array} elf @param {{flashSizeCode?:number}} [options]
 */
export const elfToEsp8266ArduinoOtaBin = (elf,options={}) => {
  const flashSizeCode=options.flashSizeCode??4,profile=flashProfile(flashSizeCode);
  const image=romImage(elf,['.irom0.text','.text','.text1','.data','.rodata'],flashSizeCode);
  if(image.length<32||image.length>profile.maxCombinedBytes-4096)throw new Error('ESP8266 Arduino OTA image exceeds its application profile');
  validateEsp8266ArduinoOtaImage(image);return image;
};
/** @param {Uint8Array} bytes */
export const validateEsp8266ArduinoImage = (bytes) => {
  if(bytes.length<4128||bytes.length%16||bytes[0]!==0xe9||bytes[1]!==2||bytes[2]!==2||bytes[4096]!==0xe9||bytes[4097]!==5||bytes[4098]!==2)throw new Error('Invalid ESP8266 Arduino eboot/application image');
  const flashSizeCode=bytes[3]>>4,profile=flashProfile(flashSizeCode);
  if(bytes[3]!==flashSizeCode<<4||bytes[4099]!==bytes[3]||bytes.length>profile.maxCombinedBytes)throw new Error('ESP8266 Arduino image flash profile mismatch');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let appEnd=0;
  for(const start of [0,4096]){
    let at=start+8,checksum=0xef;
    for(let i=0;i<bytes[start+1];i++){
      if(at+8>bytes.length)throw new Error('Truncated Arduino image segment');
      const address=v.getUint32(at,true),size=v.getUint32(at+4,true);at+=8;
      if(at+size>bytes.length||size&&!(address>=0x3ffe8000&&address+size<=0x40000000||address>=0x40100000&&address+size<=0x40110000||address>=0x40201010&&address+size<=0x40300000))throw new Error('ESP8266 Arduino segment outside memory profile');
      for(const byte of bytes.subarray(at,at+size))checksum^=byte;at+=size;
    }
    const end=start+Math.floor((at-start)/16)*16+15;
    if(end>=bytes.length||bytes[end]!==checksum)throw new Error('ESP8266 Arduino segment checksum mismatch');
    if(start===0&&end>=4096)throw new Error('ESP8266 eboot overlaps application');if(start===4096)appEnd=end+1;
  }
  if(appEnd!==bytes.length)throw new Error('Trailing ESP8266 Arduino payload');
  return {valid:true,errors:[],entry:v.getUint32(4100,true),segmentCount:5,flashSizeCode,flashSizeBytes:profile.flashSizeBytes};
};
/** @param {Uint8Array} bytes */
export const validateEsp8266ArduinoOtaImage = (bytes) => {
  if(bytes.length<32||bytes.length%16||bytes[0]!==0xe9||bytes[1]!==5||bytes[2]!==2)throw new Error('Invalid ESP8266 Arduino OTA image');
  const flashSizeCode=bytes[3]>>4,profile=flashProfile(flashSizeCode);
  if(bytes[3]!==flashSizeCode<<4||bytes.length>profile.maxCombinedBytes-4096)throw new Error('ESP8266 OTA image flash profile mismatch');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let at=8,checksum=0xef;
  for(let i=0;i<5;i++){
    if(at+8>bytes.length)throw new Error('Truncated ESP8266 OTA image segment');
    const address=v.getUint32(at,true),size=v.getUint32(at+4,true);at+=8;
    if(at+size>bytes.length||size&&!(address>=0x3ffe8000&&address+size<=0x40000000||address>=0x40100000&&address+size<=0x40110000||address>=0x40201010&&address+size<=0x40300000))throw new Error('ESP8266 OTA segment outside memory profile');
    for(const byte of bytes.subarray(at,at+size))checksum^=byte;at+=size;
  }
  const end=Math.floor(at/16)*16+15;if(end!==bytes.length-1||bytes[end]!==checksum)throw new Error('ESP8266 OTA segment checksum mismatch');
  return {valid:true,errors:[],entry:v.getUint32(4,true),segmentCount:5,flashSizeCode,flashSizeBytes:profile.flashSizeBytes};
};
