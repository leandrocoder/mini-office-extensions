// Readme extension, the files part (main process): finds the git repos inside an office folder,
// lists the Markdown files of each one, and reads files for the window, never outside the office.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const REPO_DEPTH = 4; // how deep under the office folder repos are looked for
const WALK_DEPTH = 6; // how deep a folder without git is walked for Markdown files
const MAX_DIRS = 4000; // folders visited per scan, so a huge folder cant hang it
const MAX_DOCS = 1000; // Markdown files listed per repo
const TEXT_MAX = 2 * 1024 * 1024;
const IMAGE_MAX = 10 * 1024 * 1024;

// Folders that never hold a repo or docs worth reading.
const SKIP = new Set([
  'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', 'coverage',
  'Pods', 'DerivedData', '__pycache__', 'venv', 'site-packages',
]);
const MD = /\.(md|markdown|mdx)$/i;
const README = /^readme(\.(md|markdown|mdx|txt|rst))?$/i;
const IMAGES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif',
};

const toPosix = (p) => p.split(path.sep).join('/');
const skipDir = (name) => name.startsWith('.') || SKIP.has(name);

async function readDir(dir) {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// The README a folder shows first: README.md before README.markdown, README, README.txt...
function pickReadme(names) {
  const found = names.filter((n) => README.test(n));
  const rank = (n) => {
    const ext = path.extname(n).toLowerCase();
    return ['.md', '.markdown', '.mdx', '', '.txt', '.rst'].indexOf(ext);
  };
  return found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] || null;
}

// The repos under root (root itself when it is one). A repo is a folder with a .git (folder or
// file, as in worktrees and submodules); the walk doesnt go inside one.
async function findRepos(root) {
  const repos = [];
  let visited = 0;
  async function walk(dir, depth) {
    if (++visited > MAX_DIRS) return;
    const entries = await readDir(dir);
    if (entries.some((e) => e.name === '.git')) {
      repos.push(dir);
      return;
    }
    if (depth >= REPO_DEPTH) return;
    for (const e of entries) {
      if (e.isDirectory() && !skipDir(e.name)) await walk(path.join(dir, e.name), depth + 1);
    }
  }
  await walk(root, 0);
  return repos;
}

function gitFiles(repo) {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', repo, 'ls-files', '-co', '--exclude-standard', '-z', '--', '*.md', '*.markdown', '*.mdx'],
      { maxBuffer: 16 * 1024 * 1024, timeout: 15000, windowsHide: true },
      (err, stdout) => resolve(err ? null : stdout.split('\0').filter(Boolean)),
    );
  });
}

// Markdown files of a folder without git (or when git is not there), skipping the usual heavy ones.
async function walkFiles(dir) {
  const files = [];
  let visited = 0;
  async function walk(sub, depth) {
    if (++visited > MAX_DIRS || files.length >= MAX_DOCS) return;
    for (const e of await readDir(path.join(dir, sub))) {
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < WALK_DEPTH && !skipDir(e.name)) await walk(rel, depth + 1);
      } else if (MD.test(e.name)) files.push(rel);
    }
  }
  await walk('', 0);
  return files;
}

// The Markdown files of a repo, README first, then by folder and name. Files in skipped folders
// (node_modules, vendor...) are left out even when git tracks them.
function sortDocs(files) {
  const keep = files
    .map(toPosix)
    .filter((f) => !f.split('/').slice(0, -1).some(skipDir))
    .slice(0, MAX_DOCS);
  const depth = (f) => f.split('/').length;
  return keep.sort((a, b) => {
    const ra = depth(a) === 1 && README.test(a);
    const rb = depth(b) === 1 && README.test(b);
    if (ra !== rb) return ra ? -1 : 1;
    return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  });
}

async function repoInfo(root, dir, isGit) {
  const names = (await readDir(dir)).filter((e) => e.isFile()).map((e) => e.name);
  const listed = isGit ? await gitFiles(dir) : null;
  const docs = sortDocs(listed || (await walkFiles(dir)));
  const readme = pickReadme(names);
  if (readme && !docs.includes(readme)) docs.unshift(readme); // README.txt, README without extension
  return {
    path: toPosix(path.relative(root, dir)), // '' for the office folder itself
    name: path.basename(dir),
    git: isGit,
    readme,
    docs,
  };
}

// What the side bar shows for an office: its repos with their Markdown files. An office folder
// that has no repo shows as one, with the Markdown files found in it.
async function scanOffice(root) {
  const stat = await fs.promises.stat(root).catch(() => null);
  if (!stat?.isDirectory()) return { root, missing: true, repos: [] };
  const found = await findRepos(root);
  const dirs = found.length ? found : [root];
  const repos = await Promise.all(dirs.map((dir) => repoInfo(root, dir, found.length > 0)));
  repos.sort((a, b) => (a.path === '' ? -1 : b.path === '' ? 1 : a.path.localeCompare(b.path, undefined, { numeric: true })));
  return { root, repos: repos.filter((r) => r.docs.length || r.git) };
}

// The real path of rel inside root, or null when it is outside (.., absolute, a link that leaves).
async function inside(root, rel) {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  try {
    const base = await fs.promises.realpath(root);
    const full = await fs.promises.realpath(path.resolve(root, rel));
    const back = path.relative(base, full);
    if (back.startsWith('..') || path.isAbsolute(back)) return null;
    return { full, rel: toPosix(back) };
  } catch {
    return null;
  }
}

// A file for the viewer: { text } for text, { dir, readme } for a folder, { image } for a picture
// (see readImage), { binary } or { error } otherwise.
async function readFile(root, rel) {
  const at = await inside(root, rel);
  if (!at) return { error: 'notFound' };
  const stat = await fs.promises.stat(at.full).catch(() => null);
  if (!stat) return { error: 'notFound' };
  if (stat.isDirectory()) {
    const names = (await readDir(at.full)).filter((e) => e.isFile()).map((e) => e.name);
    const readme = pickReadme(names);
    return { rel: at.rel, dir: true, readme: readme ? (at.rel ? `${at.rel}/${readme}` : readme) : null };
  }
  if (IMAGES[path.extname(at.full).toLowerCase()]) return { rel: at.rel, image: true, size: stat.size };
  if (stat.size > TEXT_MAX) return { rel: at.rel, error: 'tooBig', size: stat.size };
  const buf = await fs.promises.readFile(at.full);
  if (buf.subarray(0, 8000).includes(0)) return { rel: at.rel, binary: true, size: stat.size };
  return { rel: at.rel, text: buf.toString('utf8'), mtime: stat.mtimeMs };
}

// A picture of the office as a data: URL (the window only loads images from the app or data:).
async function readImage(root, rel) {
  const at = await inside(root, rel);
  const type = at && IMAGES[path.extname(at.full).toLowerCase()];
  if (!type) return null;
  const stat = await fs.promises.stat(at.full).catch(() => null);
  if (!stat?.isFile() || stat.size > IMAGE_MAX) return null;
  return `data:${type};base64,${(await fs.promises.readFile(at.full)).toString('base64')}`;
}

module.exports = { scanOffice, readFile, readImage, inside, sortDocs, pickReadme };
