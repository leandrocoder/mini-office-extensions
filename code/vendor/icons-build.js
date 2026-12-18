// Builds icons.json: the Codicons the window draws, and VS Code's Seti file icons (which icon and
// color each file name and extension gets). Usage, see README.md:
//   node icons-build.js <VS Code's extensions folder> <@vscode/codicons folder>
const fs = require('fs');
const path = require('path');

const [extensionsDir, codiconsDir] = process.argv.slice(2);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const CODICONS = [
  'arrow-down', 'arrow-left', 'arrow-right', 'arrow-up', 'case-sensitive', 'chevron-down', 'chevron-right',
  'close', 'collapse-all', 'eye', 'eye-closed', 'folder', 'folder-opened', 'list-selection', 'preserve-case', 'refresh', 'regex',
  'replace', 'replace-all', 'repo', 'search', 'whole-word',
];
const codicons = {};
for (const name of CODICONS) {
  const svg = fs.readFileSync(path.join(codiconsDir, 'src/icons', `${name}.svg`), 'utf8');
  codicons[name] = [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]).join('');
}

const theme = readJson(path.join(extensionsDir, 'theme-seti/icons/vs-seti-icon-theme.json'));
const icons = {}; // name -> [character code in seti.woff, color]
const names = {};
const exts = {};
function use(id) {
  const { fontCharacter, fontColor } = theme.iconDefinitions[id];
  const key = id.replace(/^_/, '');
  icons[key] = [parseInt(fontCharacter.slice(1), 16), fontColor];
  return key;
}
// The theme gives some icons by language: take the names and extensions of VS Code's languages.
for (const dir of fs.readdirSync(extensionsDir)) {
  const file = path.join(extensionsDir, dir, 'package.json');
  if (!fs.existsSync(file)) continue;
  for (const lang of readJson(file).contributes?.languages || []) {
    const id = theme.languageIds[lang.id];
    if (!id) continue;
    for (const e of lang.extensions || []) exts[e.replace(/^\./, '').toLowerCase()] = use(id);
    for (const n of lang.filenames || []) names[n.toLowerCase()] = use(id);
  }
}
// The theme's own names and extensions win.
for (const [e, id] of Object.entries(theme.fileExtensions)) exts[e.toLowerCase()] = use(id);
for (const [n, id] of Object.entries(theme.fileNames)) names[n.toLowerCase()] = use(id);

const seti = { version: theme.version, file: use(theme.file), icons, names, exts };
fs.writeFileSync(path.join(__dirname, 'icons.json'), `${JSON.stringify({ codicons, seti })}\n`);
