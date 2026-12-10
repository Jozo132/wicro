import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBrowserAssetUrl } from '../apps/web/src/workers/asset-url.js';

test('direct browser asset fetching never routes through the relay', () => {
  const url = 'https://github.com/example/project/releases/download/v1/asset.zip';
  assert.equal(resolveBrowserAssetUrl('https://editor.example', url, { direct: true }), url);
  assert.equal(resolveBrowserAssetUrl('https://editor.example', url, { direct: true, relay: 'https://relay.example' }), url);
  assert.equal(resolveBrowserAssetUrl('https://editor.example', url, { direct: true, mirrors: { [url]: 'https://static.example/asset.zip' } }), 'https://static.example/asset.zip');
  assert.throws(() => resolveBrowserAssetUrl('https://editor.example', url, { direct: true, mirrors: { [url]: 'file:///asset.zip' } }), /Invalid browser asset mirror URL/);
  assert.equal(resolveBrowserAssetUrl('https://editor.example', url), `https://editor.example/api/asset-download?url=${encodeURIComponent(url)}`);
});