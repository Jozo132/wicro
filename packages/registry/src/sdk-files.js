import { downloadBytes } from './download.js';
import { sha256Bytes } from './sdk.js';

/** @typedef {{name:string,url:string,sha256:string,size:number}} SdkFile */

/** @param {import('../../core/src/index.js').WicroHostAdapter} host
 * @param {string} cacheRoot @param {readonly SdkFile[]} files
 * @returns {Promise<Record<string,Uint8Array>>}
 */
export const ensureSdkFiles = async (host, cacheRoot, files) => {
  if (!host.libraryStorage) throw new Error('SDK files require a persistent libraryStorage host adapter');
  if (!/^[a-z0-9][a-z0-9./-]*$/i.test(cacheRoot) || cacheRoot.split('/').includes('..')) throw new Error('Unsafe SDK file cache path');
  /** @type {Record<string,Uint8Array>} */ const result = {};
  for (const file of files) {
    if (!/^[a-z0-9][a-z0-9._+-]*$/i.test(file.name) || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size <= 0) throw new Error('Invalid SDK file identity');
    const cache = `${cacheRoot}/${file.name}`;
    /** @type {Uint8Array|undefined} */ let bytes;
    if (await host.libraryStorage.exists(cache)) {
      const cached = await host.libraryStorage.readBytes(cache);
      if (cached.length === file.size && await sha256Bytes(cached) === file.sha256) bytes = cached;
    }
    if (!bytes) {
      if (host.offline) throw new Error(`SDK file ${file.name} is not cached or is corrupt in offline mode`);
      bytes = await downloadBytes(file.url, { fetch: host.fetch, control: host.downloadControl, progress: host.downloadProgress, name: file.name, maxBytes: file.size });
      if (bytes.length !== file.size || await sha256Bytes(bytes) !== file.sha256) throw new Error(`SDK file checksum mismatch: ${file.name}`);
      await host.libraryStorage.writeBytes(cache, bytes);
    }
    result[file.name] = bytes;
  }
  return result;
};