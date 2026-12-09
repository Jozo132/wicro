# Wicro

The minimal Wicro command-line package.

The Node.js build engine is also available as `@jozo132/wicro/node-build`:

```js
import { buildNodeProject } from '@jozo132/wicro/node-build';

const result = await buildNodeProject({ project: '/path/to/project' });
```

The project requires a `wicro.json` manifest. SDK and compiler assets are downloaded on demand and cached; the build uses WASM and does not invoke PlatformIO.

## Install

```sh
npm install -g @jozo132/wicro
```

Or run it without a global install:

```sh
npx @jozo132/wicro --help
```

## Usage

```sh
wicro --help
wicro --version
```
