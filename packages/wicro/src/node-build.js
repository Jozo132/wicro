import { access } from 'node:fs/promises';

/** @param {Parameters<typeof import('../../core/src/node-build.js').buildNodeProject>[0]} options */
export const buildNodeProject = async (options) => {
  let moduleUrl = new URL('../../core/src/node-build.js', import.meta.url);
  try {
    await access(moduleUrl);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
    moduleUrl = new URL('../vendor/core/src/node-build.js', import.meta.url);
  }
  const { buildNodeProject: build } = await import(moduleUrl.href);
  return build(options);
};