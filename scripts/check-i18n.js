// Checks the extensions' languages: every <id>/locales/*.json has the keys of its en.json, and
// every t('key') in the extension's code is in its en.json.
// Usage: npm run check:i18n
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const keysOf = (c) => new Set(Object.keys(c).filter((k) => k !== '_meta'));
const problems = [];

function sources(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return e.name === 'locales' || e.name === 'node_modules' ? [] : sources(p);
    return /\.(js|html)$/.test(e.name) ? [p] : [];
  });
}

let count = 0;
for (const id of fs.readdirSync(root)) {
  const extDir = path.join(root, id);
  if (!fs.existsSync(path.join(extDir, 'extension.json'))) continue;
  count++;
  const locDir = path.join(extDir, 'locales');
  if (!fs.existsSync(locDir)) continue;
  const cats = Object.fromEntries(
    fs
      .readdirSync(locDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => [path.basename(f, '.json'), JSON.parse(fs.readFileSync(path.join(locDir, f), 'utf8'))]),
  );
  const base = keysOf(cats.en || {});
  for (const code of ['en', 'pt-BR', 'es']) if (!cats[code]) problems.push(`${id}/locales/${code}.json: missing`);
  for (const [code, catalog] of Object.entries(cats)) {
    const keys = keysOf(catalog);
    const missing = [...base].filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !base.has(k));
    if (missing.length) problems.push(`${id}/locales/${code}.json: missing ${missing.join(', ')}`);
    if (extra.length) problems.push(`${id}/locales/${code}.json: extra ${extra.join(', ')}`);
  }
  const used = new Set();
  for (const file of sources(extDir)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(m[1]);
  }
  const unknown = [...used].filter((k) => !base.has(k));
  if (unknown.length) problems.push(`${id}: used in the code but not in en.json: ${unknown.join(', ')}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`OK: ${count} extensions`);
