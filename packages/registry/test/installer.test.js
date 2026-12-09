import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { MemoryFilesystem } from '../../filesystem/src/index.js';
import { PackageInstaller, safeArchivePath, verifySha256 } from '../src/installer.js';
import { NodeSdkStorage } from '../src/node-cache.js';
import { ensureSdkFiles } from '../src/sdk-files.js';
import { sha256Bytes } from '../src/sdk.js';

test('installs a ZIP package into a virtual filesystem', async () => {
  const filesystem = new MemoryFilesystem();
  const installer = new PackageInstaller({ files: filesystem });
  const archive = zipSync({
    'manifest.json': strToU8('{"name":"demo","version":"1.0.0"}')
  });

  const result = await installer.installZip(archive, { name: 'demo' });
  assert.equal(result.count, 1);
  const manifest = await filesystem.readFile('/demo/manifest.json');
  assert.equal(new TextDecoder().decode(/** @type {Uint8Array} */ (manifest)), '{"name":"demo","version":"1.0.0"}');
});

test('rejects archive traversal and SHA mismatches', async () => {
  assert.throws(() => safeArchivePath('../secret'), /Unsafe archive path/);
  assert.throws(() => verifySha256(new Uint8Array([1, 2, 3]), '0'.repeat(64)), /SHA-256 mismatch/);
});

test('individual SDK files are verified, cached, and usable offline', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wicro-sdk-files-'));
  const bytes = strToU8('verified SDK archive');
  let requests = 0;
  const server = createServer((_request, response) => { requests++; response.end(bytes); });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
    const files = [{ name: 'libtest.a', url: `http://127.0.0.1:${port}/libtest.a`, size: bytes.length, sha256: await sha256Bytes(bytes) }];
    const storage = new NodeSdkStorage({ root });
    const host = { host: /** @type {const} */ ('node'), libraryStorage: storage, readFile: async () => '', writeFile: async () => {} };
    assert.deepEqual((await ensureSdkFiles(host, 'sdk-files/test', files))['libtest.a'], bytes);
    assert.deepEqual((await ensureSdkFiles({ ...host, offline: true }, 'sdk-files/test', files))['libtest.a'], bytes);
    assert.equal(requests, 1);
    await storage.writeBytes('sdk-files/test/libtest.a', strToU8('corrupt'));
    await assert.rejects(ensureSdkFiles({ ...host, offline: true }, 'sdk-files/test', files), /corrupt in offline mode/);
    await assert.rejects(ensureSdkFiles(host, 'sdk-files/test', [{ ...files[0], size: 2 }]), /size limit/);
    await assert.rejects(ensureSdkFiles(host, 'sdk-files/test', [{ ...files[0], sha256: '0'.repeat(64) }]), /checksum mismatch/);
    assert.deepEqual((await ensureSdkFiles(host, 'sdk-files/test', files))['libtest.a'], bytes);
    assert.equal(requests, 4);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('installs a local package directory', async () => {
  const source = await mkdtemp(join(tmpdir(), 'wicro-package-'));
  const cache = await mkdtemp(join(tmpdir(), 'wicro-cache-'));

  try {
    await mkdir(join(source, 'include'), { recursive: true });
    await writeFile(join(source, 'include', 'demo.h'), '#pragma once\n');

    const result = await new PackageInstaller().installLocal(source, {
      name: 'demo',
      cacheDirectory: cache
    });

    assert.equal(result.kind, 'directory');
    assert.ok(result.target.endsWith('/demo'));
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  }
});
