// Git extension, the local part without Electron (tested in test/git.test.js): the branch each repo
// of an office is on, and how its files on disk compare with the remote. It only reads the repo;
// the one command that changes something is fetchRepo, which runs when the user asks for it.
//
// "Remote" is the copy git keeps of it (refs/remotes/...), as of the last fetch or push. The two
// sides are compared from the commit they have in common, so what is new on the remote never shows
// up as if you had deleted it:
//   files:    common commit -> files on disk (commits not pushed, uncommitted and new files)
//   incoming: common commit -> remote branch (what a pull would bring)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { repoDirs, inBatches } = require('./prs');

const MAX_FILES = 1000; // listed per side of a repo
const COUNT_FILES = 200; // new files whose lines are counted
const COUNT_BYTES = 1024 * 1024;
const PATCH_MAX = 2 * 1024 * 1024; // a bigger diff of one file is not shown
const PARALLEL = 4;
const STATUS = { M: 'modified', T: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'added', U: 'conflict' };

// Agents run git in the same repos: never take the index lock, never ask for a password, and take
// paths as they are (a file called "*.js" is one file).
const gitEnv = (env) => ({ ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' });

// git(dir, args, { ok: [codes besides 0], timeout, maxBuffer }) -> stdout; throws with .kind and .stderr.
function gitRunner(env = process.env) {
  return (dir, args, { ok = [], timeout = 30000, maxBuffer = 32 * 1024 * 1024 } = {}) =>
    new Promise((resolve, reject) => {
      const all = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args];
      execFile('git', all, { cwd: dir, env: gitEnv(env), timeout, maxBuffer, windowsHide: true }, (err, out, stderr) => {
        if (!err || ok.includes(err.code)) return resolve(out);
        err.stderr = String(stderr || '');
        err.kind = err.code === 'ENOENT' && fs.existsSync(dir) ? 'noGit' : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'tooBig' : 'failed';
        reject(err);
      });
    });
}

// The repos of an office: the same as for the PRs, or the repo its folder is inside of (an office on
// a folder of a monorepo). A home folder kept in git doesnt count, everything is inside it.
function officeRepos(cwd, { home = os.homedir() } = {}) {
  const dirs = repoDirs(cwd);
  if (dirs.length || !cwd) return dirs;
  for (let dir = path.dirname(cwd); dir !== path.dirname(dir) && dir !== home; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return [dir];
  }
  return [];
}

// `git status --porcelain=v2 --branch -z` -> { branch (null when detached), head (null before the
// first commit), dirty: Set of paths, untracked, conflicts: Set }
function parseStatus(out) {
  const res = { branch: null, head: null, dirty: new Set(), untracked: [], conflicts: new Set() };
  const items = String(out).split('\0');
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const kind = item[0];
    const after = (n) => item.split(' ').slice(n).join(' '); // the path comes after n fields
    if (item.startsWith('# branch.oid ')) res.head = item.slice(13) === '(initial)' ? null : item.slice(13);
    else if (item.startsWith('# branch.head ')) res.branch = item.slice(14) === '(detached)' ? null : item.slice(14);
    else if (kind === '1') res.dirty.add(after(8));
    else if (kind === '2') {
      res.dirty.add(after(9));
      i++; // the old name
    } else if (kind === 'u') {
      res.dirty.add(after(10));
      res.conflicts.add(after(10));
    } else if (kind === '?') {
      res.dirty.add(item.slice(2));
      res.untracked.push(item.slice(2));
    }
  }
  return res;
}

// `git diff --raw --numstat -z` -> [{ path, from, status, added, removed }] (null counts: binary)
function parseFiles(out) {
  const items = String(out).split('\0');
  const files = new Map();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.startsWith(':')) {
      const code = item.split(' ')[4]?.[0];
      const from = code === 'R' || code === 'C' ? items[++i] : undefined;
      const file = items[++i];
      // A conflicted file comes twice, as U and as M.
      if (!files.has(file)) files.set(file, { path: file, from: code === 'R' ? from : undefined, status: STATUS[code] || 'modified', added: 0, removed: 0 });
      continue;
    }
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(item);
    if (!m) continue;
    let file = m[3];
    if (!file) {
      i += 2;
      file = items[i];
    }
    const entry = files.get(file);
    if (entry) Object.assign(entry, { added: m[1] === '-' ? null : Number(m[1]), removed: m[2] === '-' ? null : Number(m[2]) });
  }
  return [...files.values()];
}

// The patch of one file -> { hunks: [{ header, lines: [{ type: ' ' | '+' | '-' | '\\', old, new, text }] }], binary }
function parsePatch(out) {
  const hunks = [];
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  let binary = false;
  const lines = String(out).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  for (const line of lines) {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (at) {
      hunk = { header: line, lines: [] };
      hunks.push(hunk);
      oldNo = Number(at[1]);
      newNo = Number(at[2]);
    } else if (line.startsWith('diff --git ')) {
      hunk = null; // a file that became a link comes as two patches
    } else if (!hunk) {
      if (/^Binary files .* differ$/.test(line)) binary = true;
    } else {
      const type = line[0] || ' ';
      hunk.lines.push({
        type,
        old: type === ' ' || type === '-' ? oldNo++ : null,
        new: type === ' ' || type === '+' ? newNo++ : null,
        text: line.slice(1),
      });
    }
  }
  return { hunks, binary };
}

const LOW = /[\uDC00-\uDFFF]/;

// In a block of removed lines followed by added ones, pairs them in order and marks what changed
// inside each: mark is the [start, end) of the text that is different. Lines with little in common stay whole.
function markChanges(hunks) {
  for (const { lines } of hunks) {
    for (let i = 0; i < lines.length; ) {
      let del = i;
      while (lines[del]?.type === '-') del++;
      let add = del;
      while (lines[add]?.type === '+') add++;
      const n = Math.min(del - i, add - del);
      if (n) {
        for (let k = 0; k < n; k++) {
          const a = lines[i + k];
          const b = lines[del + k];
          const min = Math.min(a.text.length, b.text.length);
          let start = 0;
          while (start < min && a.text[start] === b.text[start]) start++;
          let end = 0;
          while (end < min - start && a.text[a.text.length - 1 - end] === b.text[b.text.length - 1 - end]) end++;
          // Never half of an emoji.
          if (start && LOW.test(a.text[start] || b.text[start] || '')) start--;
          if (end && LOW.test(a.text[a.text.length - end])) end--;
          const same = a.text.slice(0, start).trim().length + (end ? a.text.slice(-end).trim().length : 0);
          if (same * 3 < Math.max(a.text.trim().length, b.text.trim().length)) continue;
          a.mark = [start, a.text.length - end];
          b.mark = [start, b.text.length - end];
        }
      }
      i = Math.max(add, i + 1);
    }
  }
  return hunks;
}

// Lines of a new file: null when it is binary, too big or not a plain file.
async function countLines(file) {
  try {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size > COUNT_BYTES) return null;
    const buf = await fs.promises.readFile(file);
    if (buf.includes(0)) return null;
    let n = 0;
    for (const byte of buf) if (byte === 10) n++;
    return buf.length && buf[buf.length - 1] !== 10 ? n + 1 : n;
  } catch {
    return null;
  }
}

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const shortRef = (ref) => (ref ? ref.replace(/^refs\/remotes\//, '') : null);
const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-relative', '-M'];

// One repo: its branch, what it is compared with and the files of each side.
// against: 'upstream' (your branch on the remote) or 'default' (the remote's main branch); when the
// one asked doesnt exist, the other is used. compare is null when there is nothing to compare with,
// and then files has only what is not committed.
async function repoState(git, dir, against = 'upstream') {
  const ask = async (...args) => {
    try {
      return (await git(dir, args)).trim() || null;
    } catch (err) {
      if (err.kind === 'noGit') throw err;
      return null;
    }
  };
  const exists = async (ref) => (ref && (await ask('rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) ? ref : null);

  const status = parseStatus(await git(dir, ['status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z']));
  const { branch, head } = status;

  const remotes = ((await ask('remote')) || '').split('\n').filter(Boolean);
  const configured = branch && (await ask('config', '--get', `branch.${branch}.remote`));
  const remote = remotes.includes(configured) ? configured : remotes.includes('origin') ? 'origin' : remotes[0] || null;

  // A branch can follow a local one: that is not the remote.
  const follows = branch && (await ask('for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`));
  const upstream =
    (follows?.startsWith('refs/remotes/') && (await exists(follows))) || (remote && branch && (await exists(`refs/remotes/${remote}/${branch}`))) || null;
  let main = null;
  if (remote) {
    for (const ref of [await ask('symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`), `refs/remotes/${remote}/main`, `refs/remotes/${remote}/master`]) {
      main = main || (await exists(ref));
    }
  }

  const ref = against === 'default' ? main || upstream : upstream || main;
  const target = ref && (await ask('rev-parse', '--verify', `${ref}^{commit}`));
  let ahead = 0;
  let behind = 0;
  if (target && head) {
    const counts = ((await ask('rev-list', '--left-right', '--count', `${target}...${head}`)) || '0\t0').split(/\s+/).map(Number);
    [behind, ahead] = counts;
  }
  // No commit in common (or no commit at all here): compare straight with the remote.
  const base = target ? (head && (await ask('merge-base', target, head))) || target : head || (await git(dir, ['hash-object', '-t', 'tree', os.devNull])).trim();

  const files = parseFiles(await git(dir, ['diff', ...DIFF, '--raw', '--numstat', '-z', base, '--']));
  for (const f of files) {
    if (status.conflicts.has(f.path)) f.status = 'conflict';
    f.uncommitted = status.dirty.has(f.path);
  }
  const known = new Set(files.map((f) => f.path));
  const fresh = status.untracked.filter((p) => !known.has(p)).map((p) => ({ path: p, status: 'untracked', added: null, removed: 0, uncommitted: true }));
  await inBatches(fresh.slice(0, COUNT_FILES), 8, async (f) => {
    f.added = await countLines(path.join(dir, f.path));
  });
  files.push(...fresh);
  const incoming = behind && target !== base ? parseFiles(await git(dir, ['diff', ...DIFF, '--raw', '--numstat', '-z', base, target, '--'])) : [];

  const fetchHead = await ask('rev-parse', '--git-path', 'FETCH_HEAD');
  // A fetch that failed leaves the file empty: that doesnt count.
  const fetched = fetchHead && (await fs.promises.stat(path.resolve(dir, fetchHead)).catch(() => null));

  return {
    branch,
    head,
    remote,
    compare: ref ? { name: shortRef(ref), kind: ref === upstream ? 'upstream' : 'default' } : null,
    options: { upstream: shortRef(upstream), default: shortRef(main) },
    ahead,
    behind,
    base,
    target: target || null,
    files: files.sort(byPath).slice(0, MAX_FILES),
    fileCount: files.length,
    uncommitted: status.dirty.size,
    incoming: incoming.sort(byPath).slice(0, MAX_FILES),
    incomingCount: incoming.length,
    fetchedAt: fetched?.size ? fetched.mtime.toISOString() : null,
  };
}

// git's own words about an error, without a password that may be in the remote's address.
function errorDetail(err) {
  const lines = String(err?.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /^(fatal|error):/i.test(l)) || lines[0] || '';
  return line.replace(/(\w+:\/\/)[^/@\s]+@/g, '$1').slice(0, 300);
}

// Every repo of an office. -> { cwd, against, at, error, repos: [{ dir, name, error, detail, ...repoState }] }
async function officeState(cwd, against, { git, now = Date.now } = {}) {
  const repos = await inBatches(officeRepos(cwd), PARALLEL, async (dir) => {
    const base = { dir, name: path.basename(dir), error: null };
    try {
      return { ...base, ...(await repoState(git, dir, against)) };
    } catch (err) {
      return { ...base, error: err.kind || 'failed', detail: errorDetail(err) };
    }
  });
  const noGit = repos.some((r) => r.error === 'noGit');
  return { cwd, against, at: now(), error: noGit ? 'noGit' : null, repos: noGit ? [] : repos };
}

const isOid = (s) => /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(String(s));

// The diff of one file, with the base and target repoState gave.
// side: 'local' (base -> file on disk) or 'incoming' (base -> target).
async function fileDiff(git, dir, { side, base, target, path: file, from, status }) {
  if (typeof file !== 'string' || !file || !isOid(base) || (side === 'incoming' && !isOid(target))) return { error: 'failed' };
  try {
    const opts = { maxBuffer: PATCH_MAX };
    if (status === 'untracked') {
      // Only a file git lists as new: the path cant point outside the repo.
      const listed = (await git(dir, ['ls-files', '--others', '--exclude-standard', '-z', '--', file])).split('\0');
      if (!listed.includes(file)) return { error: 'gone' };
      if (file.endsWith('/')) return { hunks: [], binary: false }; // another repo inside this one
      return parsePatch(await git(dir, ['diff', ...DIFF, '--no-index', '--', os.devNull, file], { ...opts, ok: [1] }));
    }
    const paths = [file, from].filter((p) => typeof p === 'string' && p);
    return parsePatch(await git(dir, ['diff', ...DIFF, base, ...(side === 'incoming' ? [target] : []), '--', ...paths], opts));
  } catch (err) {
    return { error: err.kind || 'failed' };
  }
}

// Updates git's copy of the remote. The files, the branch and the commits here stay as they are.
async function fetchRepo(git, dir) {
  try {
    const remotes = (await git(dir, ['remote'])).split('\n').filter(Boolean);
    if (!remotes.length) return { ok: true };
    const branch = (await git(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { ok: [1] })).trim();
    const configured = branch && (await git(dir, ['config', '--get', `branch.${branch}.remote`], { ok: [1] })).trim();
    const remote = remotes.includes(configured) ? configured : remotes.includes('origin') ? 'origin' : remotes[0];
    await git(dir, ['fetch', '--quiet', remote], { timeout: 90000 });
    return { ok: true };
  } catch (err) {
    return { error: err.kind || 'failed', detail: errorDetail(err) };
  }
}

module.exports = { gitRunner, officeRepos, officeState, repoState, fileDiff, fetchRepo, parseStatus, parseFiles, parsePatch, markChanges, errorDetail, PARALLEL };
