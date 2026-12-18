// Git extension, the pull requests part without Electron (tested in test/pull-requests.test.js).
// Finds the GitHub repos of an office (its folder, or the repos one level inside it when the folder
// is not a repo) and lists their open PRs with the GitHub CLI (gh).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const FIELDS = 'number,title,url,isDraft,headRefName,baseRefName,reviewDecision,statusCheckRollup,author,updatedAt,reviewRequests';
const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
const PENDING = new Set(['PENDING', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED', 'EXPECTED']);
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build']);
const MAX_SUBREPOS = 30;
const PR_LIMIT = 100;
const PARALLEL = 4;

// A folder is a repo when it has .git (a folder, or a file in worktrees and submodules).
const isRepo = (dir) => fs.existsSync(path.join(dir, '.git'));

// The repos of an office: its folder when it is one, else the repos right inside it.
function repoDirs(cwd, { exists = isRepo, readdir = (d) => fs.readdirSync(d, { withFileTypes: true }) } = {}) {
  if (!cwd) return [];
  if (exists(cwd)) return [cwd];
  let entries = [];
  try {
    entries = readdir(cwd);
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name))
    .map((e) => path.join(cwd, e.name))
    .filter((dir) => exists(dir))
    .sort()
    .slice(0, MAX_SUBREPOS);
}

// The PR's checks in one word: fail, pending, pass or none (no checks).
function checksState(rollup) {
  const list = Array.isArray(rollup) ? rollup : [];
  if (!list.length) return 'none';
  const states = list.map((c) => String(c?.conclusion || c?.state || c?.status || '').toUpperCase());
  if (states.some((s) => FAILED.has(s))) return 'fail';
  if (states.some((s) => PENDING.has(s) || !s)) return 'pending';
  return 'pass';
}

function summarize(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((pr) => ({
      number: pr.number,
      title: String(pr.title || ''),
      url: String(pr.url || ''),
      branch: String(pr.headRefName || ''),
      base: String(pr.baseRefName || ''),
      author: String(pr.author?.login || ''),
      draft: !!pr.isDraft,
      review: String(pr.reviewDecision || '').toLowerCase() || null, // approved, changes_requested, review_required
      checks: checksState(pr.statusCheckRollup),
      updatedAt: String(pr.updatedAt || ''),
      reviewers: (Array.isArray(pr.reviewRequests) ? pr.reviewRequests : []).map((r) => String(r?.login || r?.name || '')).filter(Boolean),
    }))
    .filter((pr) => Number.isInteger(pr.number) && /^https:\/\//.test(pr.url))
    .sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : b.updatedAt < a.updatedAt ? -1 : b.number - a.number));
}

// gh's error in one word, for the screen.
function errorKind(err) {
  const text = `${err?.message || ''}\n${err?.stderr || ''}`;
  if (err?.code === 'ENOENT' || /ENOENT|command not found/i.test(text)) return 'noGh';
  if (/gh auth login|not logged|authentication/i.test(text)) return 'noAuth';
  return 'failed';
}

// gh with the app's PATH. -> parsed JSON or text; throws with .kind on error.
function ghRunner(env) {
  return (args, cwd) =>
    new Promise((resolve, reject) => {
      execFile('gh', args, { cwd, env, timeout: 60000, maxBuffer: 32 * 1024 * 1024 }, (err, out, stderr) => {
        if (err) {
          err.stderr = stderr;
          err.kind = errorKind(err);
          return reject(err);
        }
        resolve(out);
      });
    });
}

async function inBatches(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

// What `gh pr list` gets for each filter: the search happens on GitHub, so "mine" only brings yours.
const FILTER_ARGS = {
  mine: ['--author', '@me'],
  review: ['--search', 'review-requested:@me'],
  all: [],
};
const FILTERS = Object.keys(FILTER_ARGS);

// The open PRs of one office's repos.
// gh(args, cwd) -> stdout. repoOf caches folder -> { name, url } | null. login: who you are on
// GitHub, when already known (asked once otherwise).
// -> { at, cwd, filter, login, error, repos: [{ repo, url, dirs: [dir], prs, error }] }
async function collect(cwd, filter, { gh, repoOf = new Map(), login = '', now = Date.now } = {}) {
  if (!FILTERS.includes(filter)) filter = 'mine';
  const base = { cwd, filter };
  if (!login) {
    try {
      login = String(await gh(['api', 'user', '--jq', '.login'])).trim();
    } catch (err) {
      if (err.kind === 'noGh' || err.kind === 'noAuth') return { ...base, at: now(), login: '', error: err.kind, repos: [] };
    }
  }

  // Folder -> GitHub repo. A folder whose remote is not on GitHub stays out (null).
  const dirs = repoDirs(cwd);
  await inBatches(dirs, PARALLEL, async (dir) => {
    if (repoOf.has(dir)) return;
    try {
      const info = JSON.parse(await gh(['repo', 'view', '--json', 'nameWithOwner,url'], dir));
      repoOf.set(dir, info?.nameWithOwner ? { name: info.nameWithOwner, url: String(info.url || '') } : null);
    } catch (err) {
      if (err.kind === 'noGh') throw err;
      repoOf.set(dir, null);
    }
  });

  const byRepo = new Map();
  for (const dir of dirs) {
    const info = repoOf.get(dir);
    if (!info) continue;
    const entry = byRepo.get(info.name) || { repo: info.name, url: info.url, dirs: [], prs: [], error: null };
    entry.dirs.push(dir);
    byRepo.set(info.name, entry);
  }

  const repos = [...byRepo.values()];
  await inBatches(repos, PARALLEL, async (entry) => {
    try {
      const args = ['pr', 'list', '-R', entry.repo, '--state', 'open', ...FILTER_ARGS[filter], '--limit', String(PR_LIMIT), '--json', FIELDS];
      entry.prs = summarize(JSON.parse(await gh(args)));
    } catch (err) {
      entry.error = err.kind || 'failed';
    }
  });
  repos.sort((a, b) => a.repo.localeCompare(b.repo));
  return { ...base, at: now(), login, error: null, repos };
}

module.exports = { inBatches, collect, FILTERS, summarize, checksState, repoDirs, errorKind, ghRunner, FIELDS };
