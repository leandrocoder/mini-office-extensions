// Builds excalidraw/ (the editor, its styles and fonts) and LICENSES.txt. See README.md.
// Usage, from a folder with the packages installed: node <repo>/draw/vendor/build.js
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const here = __dirname;
const work = process.cwd();
const esbuild = createRequire(path.join(work, 'package.json'))('esbuild');
const out = path.join(here, 'excalidraw');
const dist = path.join(work, 'node_modules/@excalidraw/excalidraw/dist/prod');

// Languages of Mini Office; the others become empty (Excalidraw falls back to English).
const LOCALES = /^(en|pt-BR|es-ES|percentages)-/;
// Xiaolai (Chinese, 12 MB) stays out: that text uses a font of the computer.
const SKIP_FONTS = ['Xiaolai'];

// Small changes in Excalidraw's own code. Each one has to be found, so a new version cannot lose it unnoticed.
const PATCHES = [
  {
    // It also asks esm.sh for each font. The fonts are here, and nothing comes from the internet.
    name: 'the font fallback to esm.sh',
    find: /return (\w+)\.push\(new URL\(\w+,\w+\.ASSETS_FALLBACK_URL\)\),\1\}/,
    put: 'return $1}',
  },
  {
    // It measures pictures through a blob: address, which the window's Content Security Policy
    // blocks; its own other way, a data: address, works.
    name: 'the blob: address of pictures',
    find: /\w+\?\.createObjectURL\?\w+=\w+\.createObjectURL\((\w+)\):await (\w+)\(\1\)/,
    put: 'await $2($1)',
  },
];
const patched = new Set();
const plugin = {
  name: 'mini-office',
  setup(build) {
    build.onResolve({ filter: /^(pica|image-blob-reduce)$/ }, () => ({ path: path.join(here, 'image-resize.js') }));
    build.onLoad({ filter: /dist\/prod\/(index|chunk-[^/]+)\.js$/ }, (args) => {
      let contents = fs.readFileSync(args.path, 'utf8');
      for (const { name, find, put } of PATCHES) {
        if (find.test(contents)) patched.add(name);
        contents = contents.replace(find, put);
      }
      return { contents, loader: 'js' };
    });
    build.onLoad({ filter: /dist\/prod\/locales\/[^/]+\.js$/ }, (args) =>
      LOCALES.test(path.basename(args.path)) ? null : { contents: 'export default {};', loader: 'js' },
    );
  },
};

async function main() {
  fs.rmSync(out, { recursive: true, force: true });
  const result = await esbuild.build({
    entryPoints: { editor: path.join(here, 'excalidraw-entry.js') },
    outdir: out,
    nodePaths: [path.join(work, 'node_modules')],
    bundle: true,
    splitting: true,
    format: 'esm',
    minify: true,
    target: 'chrome120',
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
    chunkNames: 'chunks/[hash]',
    plugins: [plugin],
    metafile: true,
    logLevel: 'warning',
  });
  for (const { name } of PATCHES) if (!patched.has(name)) throw new Error(`Not found in this version of Excalidraw: ${name}`);
  fs.copyFileSync(path.join(dist, 'index.css'), path.join(out, 'editor.css'));
  fs.cpSync(path.join(dist, 'fonts'), path.join(out, 'fonts'), {
    recursive: true,
    filter: (src) => !SKIP_FONTS.includes(path.basename(src)),
  });

  // The license of every package that went in.
  const packages = new Map();
  for (const input of Object.keys(result.metafile.inputs)) {
    const m = path.resolve(work, input).match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (m) packages.set(m[1], JSON.parse(fs.readFileSync(path.join(m[1], 'package.json'), 'utf8')));
  }
  const texts = [...packages]
    .sort(([, a], [, b]) => a.name.localeCompare(b.name))
    .map(([dir, pkg]) => {
      const file = fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
      const text = file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : `License: ${JSON.stringify(pkg.license || 'see its repository')}`;
      return `${pkg.name} ${pkg.version}\n${'-'.repeat(60)}\n${text}\n`;
    });
  fs.writeFileSync(path.join(here, 'LICENSES.txt'), `${texts.join('\n\n')}`);
  console.log(`${packages.size} packages, ${fs.readdirSync(path.join(out, 'chunks')).length} chunks`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
