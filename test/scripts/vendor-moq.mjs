import { build } from 'esbuild';

await Promise.all([
  build({
    stdin: {
      contents: 'export * as Moq from "@moq/net"; export * as Publish from "@moq/publish";',
      resolveDir: process.cwd()
    },
    bundle: true, format: 'esm', minify: true,
    outfile: 'docs/vendor/moq/moq-publish.bundle.js'
  }),
  build({
    stdin: {
      contents: 'import "@moq/watch/element"; export * as Moq from "@moq/net";',
      resolveDir: process.cwd()
    },
    bundle: true, format: 'esm', minify: true,
    outfile: 'docs/vendor/moq/moq-watch-element.bundle.js'
  })
]);
