/** @param {string} origin @param {string} url @param {{direct?:boolean, relay?:string, mirrors?:Record<string,string>}} [options] */
export const resolveBrowserAssetUrl = (origin, url, options = {}) => {
  if (options.direct) {
    const mirror = options.mirrors?.[url];
    if (!mirror) return url;
    const target = new URL(mirror);
    if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) throw new Error('Invalid browser asset mirror URL');
    return target.href;
  }
  const publicArtifactHosts = new Set(['dl.registry.platformio.org', 'github.com', 'codeload.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
  if (!publicArtifactHosts.has(new URL(url).hostname)) return url;
  const endpoint = options.relay ?? `${origin}/api/asset-download`;
  return `${endpoint}${endpoint.includes('?') ? '&' : '?'}url=${encodeURIComponent(url)}`;
};