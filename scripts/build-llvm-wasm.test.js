import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  buildDefaults,
  collectClangResources,
  downloadPrebuiltCompilerArtifacts,
  findWindowsSdk,
  loadNewlibHeaders,
  parseVsDevShellOutput,
  selectNewlibHeaders,
  toGitBashPath,
  verifyWasiSdk,
  validateWasmArtifact,
  verifyCachedArtifacts,
  wasiSdkAsset,
  wasiSdkDownloadUrl
} from './build-llvm-wasm.js';

const manifest = JSON.parse(await readFile(new URL('../toolchain/llvm-wasm/manifest.json', import.meta.url), 'utf8'));

test('legacy builder preserves an existing compiler artifact', { skip: process.platform === 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wicro-existing-compiler-'));
  try {
    const compiler = join(directory, 'llvm.wasm');
    await writeFile(compiler, 'existing compiler');
    const result = spawnSync('bash', [fileURLToPath(new URL('../toolchain/llvm-wasm/build-common.sh', import.meta.url)), directory], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Refusing to overwrite/);
    assert.equal(await readFile(compiler, 'utf8'), 'existing compiler');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('newlib header selection rejects unverified archives', () => {
  assert.throws(() => selectNewlibHeaders(new Uint8Array()), /SHA-256 mismatch/);
});

test('newlib offline builds reject missing cached archives', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wicro-newlib-offline-'));
  try {
    await assert.rejects(loadNewlibHeaders(directory, { offline: true }), /archive is unavailable/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('pinned newlib archive supplies C headers and licenses without binaries', {
  skip: !process.env.WICRO_TEST_NEWLIB_ARCHIVE && 'Set WICRO_TEST_NEWLIB_ARCHIVE'
}, async () => {
  const headers = await loadNewlibHeaders('', { offline: true, archivePath: process.env.WICRO_TEST_NEWLIB_ARCHIVE });
  assert.ok(headers['include/stdio.h']);
  assert.ok(headers['include/sys/config.h']);
  assert.ok(headers['licenses/COPYING.NEWLIB']);
  assert.equal(Object.keys(headers).some((name) => name.startsWith('include/c++/') || name.endsWith('.a')), false);
});

test('Clang resource collection preserves generated headers and checks completeness', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wicro-clang-headers-'));
  try {
    await writeFile(join(directory, 'stdint.h'), 'stdint');
    await assert.rejects(collectClangResources(directory), /incomplete/);
    await writeFile(join(directory, 'stddef.h'), 'stddef');
    await mkdir(join(directory, 'nested'));
    await writeFile(join(directory, 'nested', 'intrinsic.h'), 'intrinsic');
    assert.deepEqual(await collectClangResources(directory), {
      'nested/intrinsic.h': 'intrinsic', 'stddef.h': 'stddef', 'stdint.h': 'stdint'
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('pinned LLVM source revisions and targets remain reproducible', () => {
  assert.equal(buildDefaults.espWasmRef, 'dceb9e3126898359bff8ab9e44bec5b65d87b5d3');
  assert.equal(buildDefaults.llvmRef, 'esp-20.1.1_20250829');
  assert.equal(buildDefaults.llvmProjectCommit, '9c5957ba799de3fbba31fa4521f9725e76a0bd69');
  assert.equal(buildDefaults.llvmTargets, 'ARM;AVR;RISCV');
  assert.equal(buildDefaults.wasiSdkVersion, '34.0');
});

test('WASI SDK asset mapping covers native Windows, Linux, and macOS', () => {
  assert.equal(wasiSdkAsset('win32', 'x64'), 'wasi-sdk-34.0-x86_64-windows.tar.gz');
  assert.equal(wasiSdkAsset('linux', 'x64'), 'wasi-sdk-34.0-x86_64-linux.tar.gz');
  assert.equal(wasiSdkAsset('linux', 'arm64'), 'wasi-sdk-34.0-arm64-linux.tar.gz');
  assert.equal(wasiSdkAsset('darwin', 'x64'), 'wasi-sdk-34.0-x86_64-macos.tar.gz');
  assert.equal(wasiSdkAsset('darwin', 'arm64'), 'wasi-sdk-34.0-arm64-macos.tar.gz');
  assert.equal(wasiSdkAsset('aix', 'x64'), null);
  assert.equal(wasiSdkDownloadUrl('34.0', 'wasi-sdk-34.0-x86_64-linux.tar.gz'), 'https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-x86_64-linux.tar.gz');
});

test('GitHub release fallback downloads and verifies prebuilt llvm.wasm and ld.wasm', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'wicro-release-fallback-'));
  try {
    const llvm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const ld = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const fallbackManifest = structuredClone(manifest);
    fallbackManifest.integrity['llvm.wasm'] = createHash('sha256').update(llvm).digest('hex');
    fallbackManifest.integrity['ld.wasm'] = createHash('sha256').update(ld).digest('hex');
    fallbackManifest.artifacts.clang.url = 'https://example.invalid/llvm.wasm';
    fallbackManifest.artifacts.clang.filename = 'llvm.wasm';
    fallbackManifest.artifacts.clang.uncompressedSha256 = fallbackManifest.integrity['llvm.wasm'];
    fallbackManifest.artifacts.ld.url = 'https://example.invalid/ld.wasm';
    fallbackManifest.artifacts.ld.filename = 'ld.wasm';
    fallbackManifest.artifacts.ld.uncompressedSha256 = fallbackManifest.integrity['ld.wasm'];

    const fetchImpl = async (/** @type {string|URL|Request} */ url) => {
      const bytes = String(url).endsWith('ld.wasm') ? ld : llvm;
      return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.byteLength) } });
    };
    const result = await downloadPrebuiltCompilerArtifacts(cache, fallbackManifest, { fetchImpl });
    assert.equal(result.downloaded, true);
    assert.equal(result.sha256, fallbackManifest.integrity['llvm.wasm']);
    assert.equal(result.ldSha256, fallbackManifest.integrity['ld.wasm']);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test('GitHub release fallback rejects SHA-256 mismatch without caching artifacts', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'wicro-release-mismatch-'));
  try {
    const llvm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const fallbackManifest = structuredClone(manifest);
    fallbackManifest.integrity['llvm.wasm'] = '0'.repeat(64);
    fallbackManifest.artifacts.clang.uncompressedSha256 = '0'.repeat(64);
    fallbackManifest.artifacts.ld = null;
    const fetchImpl = async () => new Response(llvm, { status: 200 });
    const result = await downloadPrebuiltCompilerArtifacts(cache, fallbackManifest, { fetchImpl });
    assert.equal(result.downloaded, false);
    assert.match(result.diagnostics[0], /SHA-256 mismatch/);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test('cache verifies the manifest SHA-256 and distinguishes mismatches', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'wicro-llvm-cache-test-'));
  try {
    await mkdir(cache, { recursive: true });
    const wasm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    await writeFile(join(cache, 'llvm.wasm'), wasm);

    const mismatch = await verifyCachedArtifacts(cache, manifest);
    assert.equal(mismatch.llvmStatus, 'mismatch');

    const verifiedManifest = structuredClone(manifest);
    verifiedManifest.integrity['llvm.wasm'] = createHash('sha256').update(wasm).digest('hex');
    const verified = await verifyCachedArtifacts(cache, verifiedManifest);
    assert.equal(verified.llvmStatus, 'verified');
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test('Windows paths convert consistently to Git Bash paths', () => {
  assert.equal(toGitBashPath('C:\\Program Files\\LLVM\\bin\\cl.exe'), '/c/Program Files/LLVM/bin/cl.exe');
  assert.equal(toGitBashPath('D:\\SDK\\bin\\rc.exe'), '/d/SDK/bin/rc.exe');
  assert.equal(toGitBashPath('/c/llvm-tools/ninja.exe'), '/c/llvm-tools/ninja.exe');
});

test('Windows SDK discovery reports missing rc.exe and SDK paths separately', () => {
  const sdk = findWindowsSdk({});
  assert.equal(sdk.rc, null);
  assert.equal(sdk.windowsSdk, null);

  const initialized = findWindowsSdk({
    WindowsSdkDir: 'C:\\Program Files (x86)\\Windows Kits\\10\\',
    INCLUDE: 'C:\\Include',
    LIB: 'C:\\Lib'
  });
  assert.equal(initialized.windowsSdk, 'C:\\Program Files (x86)\\Windows Kits\\10\\');
  assert.equal(initialized.sdkInclude, 'C:\\Include');
  assert.equal(initialized.sdkLib, 'C:\\Lib');
});

test('WASI SDK validation names every missing component', async () => {
  const wasi = await mkdtemp(join(tmpdir(), 'wicro-wasi-test-'));
  try {
    const result = verifyWasiSdk(wasi, manifest);
    assert.equal(result.valid, false);
    assert.equal(result.missing.length, 4);
    assert.match(result.diagnostics[0], /WASI SDK 34\.0 is incomplete/);
  } finally {
    await rm(wasi, { recursive: true, force: true });
  }
});

test('VsDevCmd environment output preserves MSVC and Windows SDK variables', () => {
  const parsed = parseVsDevShellOutput('INCLUDE=C:\\Include\r\nLIB=C:\\Lib\r\nWindowsSdkDir=C:\\SDK\\\r\nVCToolsInstallDir=C:\\VC\\\r\nPATH=C:\\VS\\bin;C:\\Windows\\System32');
  assert.equal(parsed.INCLUDE, 'C:\\Include');
  assert.equal(parsed.LIB, 'C:\\Lib');
  assert.equal(parsed.WindowsSdkDir, 'C:\\SDK\\');
  assert.equal(parsed.VCToolsInstallDir, 'C:\\VC\\');
  assert.match(parsed.PATH ?? '', /C:\\VS\\bin/);
});

test('artifact validation rejects non-WASM bytes', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'wicro-llvm-artifact-test-'));
  try {
    await writeFile(join(cache, 'llvm.wasm'), Buffer.from('not wasm'));
    const result = await validateWasmArtifact(cache, manifest);
    assert.equal(result.valid, false);
    assert.match(result.diagnostics[0], /invalid WASM header/);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});
