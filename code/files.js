// Code extension, the files part (main process): lists the office folder one folder at a time
// (marking git repos and what git ignores), finds the repos, reads files for the editor and saves
// them. Every path is checked to stay inside the office folder.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const REPO_DEPTH = 4; // how deep under the office folder repos are looked for
const MAX_DIRS = 4000; // folders visited per repo search, so a huge folder cant hang it
const MAX_ENTRIES = 3000; // entries listed per folder
const TEXT_MAX = 5 * 1024 * 1024;
const IMAGE_MAX = 10 * 1024 * 1024;

// Folders that never hold a repo, and that count as ignored outside git.
const SKIP = new Set([
  'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', 'coverage',
  'Pods', 'DerivedData', '__pycache__', 'venv', '.venv', 'site-packages',
]);
// Never listed: git's own folder and the Finder's litter.
const HIDDEN = new Set(['.git', '.DS_Store', 'Thumbs.db']);
const README = /^readme(\.(md|markdown|mdx|txt|rst))?$/i;
const IMAGES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif',
};

const toPosix = (p) => p.split(path.sep).join('/');
const skipDir = (name) => name.startsWith('.') || SKIP.has(name);
const exists = (p) => fs.promises.access(p).then(() => true, () => false);

async function readDir(dir) {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// The README a folder shows first: README.md before README.markdown, README, README.txt...
function pickReadme(names) {
  const rank = (n) => ['.md', '.markdown', '.mdx', '', '.txt', '.rst'].indexOf(path.extname(n).toLowerCase());
  return names.filter((n) => README.test(n)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] || null;
}

// The git repos under root (root itself when it is one), as paths relative to root. A repo is a
// folder with a .git (folder or file, as in worktrees and submodules); the walk doesnt go inside one.
async function findRepos(root) {
  const repos = [];
  let visited = 0;
  async function walk(dir, depth) {
    if (++visited > MAX_DIRS) return;
    const entries = await readDir(dir);
    if (entries.some((e) => e.name === '.git')) return void repos.push(toPosix(path.relative(root, dir)));
    if (depth >= REPO_DEPTH) return;
    for (const e of entries) {
      if (e.isDirectory() && !skipDir(e.name)) await walk(path.join(dir, e.name), depth + 1);
    }
  }
  await walk(root, 0);
  return repos.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

// What the office shows when the screen opens: its repos and the README to start with (the
// office's own, else the first repo's).
async function scanOffice(root) {
  const stat = await fs.promises.stat(root).catch(() => null);
  if (!stat?.isDirectory()) return { missing: true, repos: [], readme: null };
  const repos = await findRepos(root);
  let readme = null;
  for (const dir of ['', ...repos]) {
    const names = (await readDir(path.join(root, dir))).filter((e) => e.isFile()).map((e) => e.name);
    const found = pickReadme(names);
    if (found) {
      readme = dir ? `${dir}/${found}` : found;
      break;
    }
  }
  return { repos, readme };
}

// The real path of rel inside root, or null when it is outside (.., absolute, a link that leaves).
async function inside(root, rel) {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  try {
    const base = await fs.promises.realpath(root);
    const full = await fs.promises.realpath(path.resolve(root, rel));
    const back = path.relative(base, full);
    if (back.startsWith('..') || path.isAbsolute(back)) return null;
    return { base, full, rel: toPosix(back) };
  } catch {
    return null;
  }
}

// The repo dir is in: the closest folder up to root with a .git.
async function repoAbove(base, full) {
  for (let dir = full; ; dir = path.dirname(dir)) {
    if (await exists(path.join(dir, '.git'))) return dir;
    if (dir === base || path.dirname(dir) === dir) return null;
  }
}

// Which of names (in dir, inside repo) git ignores. null when git could not tell.
function gitIgnored(repo, dir, names) {
  if (!names.length) return Promise.resolve(new Set());
  const rels = names.map((n) => toPosix(path.relative(repo, path.join(dir, n))));
  return new Promise((resolve) => {
    const child = execFile(
      'git',
      ['-C', repo, 'check-ignore', '-z', '--stdin'],
      { maxBuffer: 8 * 1024 * 1024, timeout: 10000, windowsHide: true },
      (err, stdout) => {
        // Exit code 1 means nothing is ignored; anything else is a failure.
        if (err && err.code !== 1) return resolve(null);
        const hit = new Set(String(stdout).split('\0').filter(Boolean));
        resolve(new Set(names.filter((n, i) => hit.has(rels[i]))));
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(rels.join('\0') + '\0');
  });
}

// One folder of the tree: folders first, then files, each with { name, dir, repo, ignored }.
// ignored is what git ignores (or, outside git, node_modules, dist and the like).
async function listDir(root, rel) {
  const at = await inside(root, rel || '');
  if (!at) return { error: 'notFound' };
  const stat = await fs.promises.stat(at.full).catch(() => null);
  if (!stat?.isDirectory()) return { error: 'notFound' };
  const entries = (await readDir(at.full)).filter((e) => !HIDDEN.has(e.name));
  const repo = await repoAbove(at.base, at.full);
  const names = entries.map((e) => e.name);
  const ignored = (repo && (await gitIgnored(repo, at.full, names))) || new Set(names.filter((n) => SKIP.has(n)));
  const items = await Promise.all(
    entries.map(async (e) => {
      let dir = e.isDirectory();
      if (e.isSymbolicLink()) dir = (await fs.promises.stat(path.join(at.full, e.name)).catch(() => null))?.isDirectory() || false;
      return {
        name: e.name,
        dir,
        repo: dir && (await exists(path.join(at.full, e.name, '.git'))),
        ignored: ignored.has(e.name),
      };
    }),
  );
  const cmp = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  items.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : cmp(a, b)));
  return { rel: at.rel, items: items.slice(0, MAX_ENTRIES), more: Math.max(0, items.length - MAX_ENTRIES) };
}

// A file for the editor: { text, mtime } for text, { dir, readme } for a folder, { image } for a
// picture (see readImage), { binary } or { error } otherwise.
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

// Saves text over a file of the office that exists (this never creates files). When the file
// changed on disk after mtime (the one the editor read), it answers { conflict } and keeps the
// disk's version, unless force. Writes in place, so the file keeps its permissions and links.
async function writeFile(root, rel, text, { mtime, force } = {}) {
  if (typeof text !== 'string') return { error: 'failed' };
  const at = await inside(root, rel);
  if (!at) return { error: 'notFound' };
  const stat = await fs.promises.stat(at.full).catch(() => null);
  if (!stat?.isFile()) return { error: 'notFound' };
  if (!force && mtime != null && Math.abs(stat.mtimeMs - mtime) > 1) return { conflict: true, mtime: stat.mtimeMs };
  try {
    await fs.promises.writeFile(at.full, text, 'utf8');
  } catch (err) {
    return { error: err.code === 'EACCES' || err.code === 'EPERM' ? 'readOnly' : 'failed' };
  }
  return { ok: true, mtime: (await fs.promises.stat(at.full)).mtimeMs };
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

module.exports = { scanOffice, findRepos, listDir, readFile, writeFile, readImage, inside, pickReadme, SKIP, HIDDEN, IMAGES, TEXT_MAX, toPosix };
