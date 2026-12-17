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

let fallbackRemoved = false;
const plugin = {
  name: 'mini-office',
  setup(build) {
    build.onResolve({ filter: /^(pica|image-blob-reduce)$/ }, () => ({ path: path.join(here, 'image-resize.js') }));
    // Excalidraw also asks esm.sh for each font. The fonts are here, and nothing comes from the internet.
    build.onLoad({ filter: /dist\/prod\/chunk-[^/]+\.js$/ }, (args) => {
      const code = fs.readFileSync(args.path, 'utf8');
      const contents = code.replace(/return (\w+)\.push\(new URL\(\w+,\w+\.ASSETS_FALLBACK_URL\)\),\1\}/, 'return $1}');
      if (contents !== code) fallbackRemoved = true;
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
  if (!fallbackRemoved) throw new Error('The font fallback to esm.sh was not found: check it in this version of Excalidraw');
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
