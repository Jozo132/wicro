import { resolveStm32ArduinoCompileConfig, prepareStm32ArduinoLinkPlan } from './stm32-arduino.js';
import { resolveStm32FreeRtosCompileConfig } from './stm32-freertos.js';

/**
 * STM32 bare-metal platform adapter (ARM Cortex-M3/M4/M7).
 * Validates that the canonical Wicro platform API cleanly supports a second,
 * substantially different architecture (ARM Thumb bare-metal + flat BIN/HEX)
 * without any STM32-specific conditionals in the shared build engine.
 */

/** @type {import('./registry.js').PlatformAdapter} */
export const stm32BareMetalPlatformAdapter = Object.freeze({
  id: 'st-stm32-bare-metal',
  family: 'stm32',
  architectures: Object.freeze(['armv7-m', 'armv7e-m']),
  frameworks: Object.freeze(['bare-metal', 'arduino']),
  defaultFirmwareFormat: 'bin',
  programmerId: 'stm32-stlink',

  matchesBoard(board) {
    return (
      board.build.kind === 'bare-metal' &&
      (board.architecture === 'armv7-m' || board.architecture === 'armv7e-m' || /^stm32/i.test(board.mcu))
    );
  },

  async resolveCompileConfig(context) {
    const { host, board, project, projectManifest, sourcePaths, sdk } = context;
    if (board.framework === 'arduino' && board.metadata.arduino) return resolveStm32ArduinoCompileConfig(context);
    if (board.framework === 'freertos') return resolveStm32FreeRtosCompileConfig(context);
    const buildSection = /** @type {{flags?:string[],defines?:string[],stm32DriverSources?:string[]}|undefined} */ (projectManifest.build);
    const extraFlags = Array.isArray(buildSection?.flags) ? buildSection.flags : [];
    const extraDefines = Array.isArray(buildSection?.defines) ? buildSection.defines : [];

    /** @type {Array<{name:string,source:string,language:'c'|'c++'|'assembly',compilerFlags?:string[]}>} */
    const extraUnits = [];
    if (board.build.startupSource && !sourcePaths?.includes(board.build.startupSource.replace(/^\.\//, ''))) {
      const startupText = await host.readFile(`${project}/${board.build.startupSource}`, { encoding: 'utf8' });
      if (typeof startupText !== 'string') {
        throw new Error(`Startup source for '${board.id}' must be a text file: ${board.build.startupSource}`);
      }
      const startupPath = board.build.startupSource;
      const language = /\.(cpp|cxx|cc)$/i.test(startupPath) ? 'c++' : /\.(s|asm)$/i.test(startupPath) ? 'assembly' : 'c';
      const compilerFlags = ['-iquote', `/tmp/project/${startupPath.split('/').slice(0, -1).join('/')}`];
      if (startupPath.endsWith('.S')) compilerFlags.push('-x', 'assembler-with-cpp');
      extraUnits.push({ name: 'startup.o', source: startupText, language, compilerFlags });
    }

    if (board.framework === 'cmsis' || board.framework === 'stm32-hal') {
      const recipe = /** @type {{series?:string,productLine?:string,systemSource?:string}} */ (board.metadata.cmsis ?? {});
      if (!host.sdkCacheDirectory || !recipe.series || !recipe.productLine || !recipe.systemSource) throw new Error(`Board '${board.id}' requires a complete CMSIS SDK recipe`);
      const systemSource = await host.readFile(`${host.sdkCacheDirectory}/${recipe.systemSource}`, { encoding: 'utf8' });
      if (typeof systemSource !== 'string') throw new Error(`Missing CMSIS system source: ${recipe.systemSource}`);
      extraUnits.push({ name: 'cmsis-system.o', source: systemSource, language: 'c' });
      const hal = board.framework === 'stm32-hal';
      /** @type {string[]} */
      const driverDefines = [];
      if (hal) {
        const drivers = buildSection?.stm32DriverSources ?? [];
        const prefix = recipe.series.toLowerCase();
        if (!Array.isArray(drivers) || !drivers.every((driver) => typeof driver === 'string' && new RegExp(`^${prefix}_(hal(?:_[a-z0-9]+)*|ll_[a-z0-9]+(?:_[a-z0-9]+)*)\\.c$`).test(driver))) throw new Error(`build.stm32DriverSources must list ${recipe.series} HAL/LL driver filenames`);
        if (drivers.some((driver) => driver.startsWith(`${prefix}_hal`))) driverDefines.push('USE_HAL_DRIVER');
        if (drivers.some((driver) => driver.startsWith(`${prefix}_ll_`))) driverDefines.push('USE_FULL_LL_DRIVER');
        for (const driver of new Set(drivers)) {
          const path = `framework/system/Drivers/${recipe.series}_HAL_Driver/Src/${driver}`;
          const source = await host.readFile(`${host.sdkCacheDirectory}/${path}`, { encoding: 'utf8' });
          if (typeof source !== 'string') throw new Error(`Missing STM32 driver: ${driver}`);
          extraUnits.push({ name: `${driver}.o`, source, language: 'c' });
        }
      }
      return {
        compilerFlags: ['-ffreestanding', '-Os', '-ffunction-sections', '-fdata-sections', ...extraFlags],
        includeDirs: ['/sdk/clang/include', '/sdk/gcc/include', '/sdk/gcc/include-fixed', '/sdk/sysroot/include', '/sdk/cmsis/Core/Include', `/sdk/framework/system/Drivers/CMSIS/Device/ST/${recipe.series}/Include`, ...(hal ? [`/sdk/framework/system/Drivers/${recipe.series}_HAL_Driver/Inc`] : [])],
        defines: [recipe.productLine, `F_CPU=${board.clockHz}L`, ...driverDefines, ...extraDefines],
        extraUnits,
        preopens: { '/sdk': host.sdkCacheDirectory }
      };
    }

    return {
      compilerFlags: ['-ffreestanding', '-Os', '-ffunction-sections', '-fdata-sections', ...extraFlags],
      includeDirs: [...sdk.includeDirs],
      defines: [`F_CPU=${board.clockHz}L`, ...extraDefines],
      files: sdk.files,
      extraUnits
    };
  },

  async prepareLinkPlan(context) {
    const { host, board, project, compiledObjects } = context;
    if (board.framework === 'arduino' && board.metadata.arduino) return prepareStm32ArduinoLinkPlan(context);
    if (!board.build.linkerScript) {
      throw new Error(`Board '${board.id}' has an incomplete bare-metal build recipe: missing linkerScript`);
    }
    const linkerText = await host.readFile(`${project}/${board.build.linkerScript}`, { encoding: 'utf8' });
    if (typeof linkerText !== 'string') {
      throw new Error(`Linker script for '${board.id}' must be a text file: ${board.build.linkerScript}`);
    }

    return {
      objects: compiledObjects,
      linkerScripts: { 'firmware.ld': linkerText },
      extraLinkerArgs: ['-nostdlib'],
      entry: ['freertos', 'cmsis', 'stm32-hal'].includes(board.framework) ? 'Reset_Handler' : undefined,
      ...(board.framework === 'freertos' && host.sdkCacheDirectory ? {
        preopens: { '/sdk': host.sdkCacheDirectory },
        archivePaths: ['/sdk/lib/libc_nano.a', '/sdk/lib/libgcc.a']
      } : {}),
      firmwareFormat: board.build.firmwareFormat ?? 'bin'
    };
  }
});
