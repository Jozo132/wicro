import { SdkLifecycleManager } from '../../../registry/src/sdk.js';

/** @type {import('./registry.js').PlatformAdapter['resolveCompileConfig']} */
export const resolveStm32FreeRtosCompileConfig = async ({ host, board, project, projectManifest }) => {
  if (!host.sdkCacheDirectory || !host.libraryStorage) throw new Error('FreeRTOS requires persistent SDK storage and the STM32 ARM runtime');
  if (board.id !== 'stm32f401rc') throw new Error(`FreeRTOS is not supported on board '${board.id}'`);
  const storage = host.libraryStorage;
  const manifestText = await host.readFile('registry/freertos-kernel-sdk/package.json', { encoding: 'utf8' });
  if (typeof manifestText !== 'string') throw new Error('FreeRTOS SDK manifest must be text');
  const manifest = /** @type {import('../../../registry/src/index.js').WicroPackageManifest} */ (JSON.parse(manifestText));
  const kernel = await new SdkLifecycleManager({ storage, fetch: host.fetch }).ensure(manifest, { offline: host.offline });
  const marker = JSON.parse(await storage.readText(`${kernel.target}/package.json`));
  /** @type {Record<string, string|Uint8Array>} */
  const files = {};
  for (const name of Object.keys(marker.files)) {
    if (/\.h$/.test(name)) files[`freertos/${name}`] = await storage.readBytes(`${kernel.target}/${name}`);
  }
  const config = await host.readFile(`${project}/FreeRTOSConfig.h`, { encoding: 'utf8' });
  if (typeof config !== 'string') throw new Error('FreeRTOSConfig.h must be a text file');
  files['project/FreeRTOSConfig.h'] = config;
  const projectIncludes = new Set(['project']);
  const readHeaders = async (/** @type {string} */ relative) => {
    if (!host.readdir) return;
    const root = relative ? `${project}/${relative}` : project;
    for (const name of await host.readdir(root)) {
      if (name.startsWith('.')) continue;
      const path = relative ? `${relative}/${name}` : name;
      if (/\.(h|hpp|inc)$/i.test(name)) {
        const content = await host.readFile(`${project}/${path}`, { encoding: 'utf8' });
        if (typeof content !== 'string') throw new Error(`Project header must be text: ${path}`);
        files[`project/${path}`] = content;
        projectIncludes.add(`project${relative ? `/${relative}` : ''}`);
      } else {
        try { await host.readdir(`${project}/${path}`); } catch { continue; }
        await readHeaders(path);
      }
    }
  };
  await readHeaders('');
  if (projectManifest.freertos !== undefined && (!projectManifest.freertos || typeof projectManifest.freertos !== 'object' || Array.isArray(projectManifest.freertos))) throw new Error('freertos must be an object');
  const settings = /** @type {{heap?:number|null}} */ (projectManifest.freertos ?? {});
  if (settings.heap !== undefined && settings.heap !== null && ![1, 2, 3, 4, 5].includes(settings.heap)) throw new Error('freertos.heap must be 1 through 5 or null');
  const sources = ['tasks.c', 'queue.c', 'list.c', 'timers.c', 'event_groups.c', 'stream_buffer.c', 'portable/GCC/ARM_CM4F/port.c'];
  if (settings.heap !== null) sources.push(`portable/MemMang/heap_${settings.heap ?? 4}.c`);
  const startup = board.build.startupSource;
  if (!startup) throw new Error('FreeRTOS board requires a startup source');
  const startupSource = await host.readFile(`${project}/${startup}`, { encoding: 'utf8' });
  if (typeof startupSource !== 'string') throw new Error(`Startup source must be text: ${startup}`);
  const extraUnits = await Promise.all(sources.map(async (path) => ({
    name: `freertos-${path.replace(/[^a-zA-Z0-9_.-]/g, '_')}.o`,
    source: await storage.readText(`${kernel.target}/${path}`),
    language: /** @type {'c'} */ ('c')
  })));
  extraUnits.push({ name: 'startup.o', source: startupSource, language: 'c' });
  const build = /** @type {{flags?:string[],defines?:string[]}} */ (projectManifest.build ?? {});
  return {
    compilerFlags: ['-ffreestanding', '-fno-builtin', '-Os', '-ffunction-sections', '-fdata-sections', '-mfpu=fpv4-sp-d16', '-mfloat-abi=softfp', ...(build.flags ?? [])],
    defines: [`F_CPU=${board.clockHz}L`, ...(build.defines ?? [])],
    includeDirs: [...projectIncludes, 'freertos/include', 'freertos/portable/GCC/ARM_CM4F', '/sdk/gcc/include', '/sdk/sysroot/include'],
    files,
    extraUnits,
    preopens: { '/sdk': host.sdkCacheDirectory }
  };
};