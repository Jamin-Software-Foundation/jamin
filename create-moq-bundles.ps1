# 1. Create the output directory
New-Item -ItemType Directory -Force -Path vendor\moq | Out-Null

# 2. Install the packages and esbuild
npm install --save-dev @moq/publish @moq/watch esbuild

# 3. Bundle both modules via esbuild's Node API
@'
const esbuild = require('esbuild');

(async () => {
  await esbuild.build({
    stdin: {
      contents: "export * as Moq from '@moq/net'; export * as Publish from '@moq/publish';",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    minify: true,
    platform: 'browser',
    outfile: 'vendor/moq/moq-publish.bundle.js',
  });

  await esbuild.build({
    stdin: {
      contents: "import '@moq/watch/element'; export * as Watch from '@moq/watch'; export * as Moq from '@moq/net';",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    minify: true,
    platform: 'browser',
    outfile: 'vendor/moq/moq-watch-element.bundle.js',
  });


  console.log('MoQ bundles created successfully.');
})();
'@ | node
