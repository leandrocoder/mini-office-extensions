// Git extension, the pull requests part without Electron (tested in test/pull-requests.test.js).
// Finds the GitHub repos of an office (its folder, or the repos one level inside it when the folder
// is not a repo), the open PRs in them that are about you, and the files of a PR, all with the
// GitHub CLI (gh).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const FAILED = new Set(['FAILURE', 'ERROR']);
const PENDING = new Set(['PENDING', 'EXPECTED']);
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build']);
const MAX_SUBREPOS = 30;
const FILE_PAGES = 100; // files asked per call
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
function checksState(state) {
  if (!state) return 'none';
  return FAILED.has(state) ? 'fail' : PENDING.has(state) ? 'pending' : 'pass';
}

// Why a PR is on the list, the one that asks something of you first. Each is a search on GitHub.
const REASONS = { review: 'review-requested:@me', mine: 'author:@me', mentions: 'mentions:@me' };

const PR_QUERY = `query(${Object.keys(REASONS).map((r) => `$${r}: String!`).join(', ')}) {
  ${Object.keys(REASONS).map((r) => `${r}: search(type: ISSUE, first: 50, query: $${r}) { nodes { ...Pr } }`).join('\n  ')}
}
fragment Pr on PullRequest {
  number title url isDraft headRefName headRefOid baseRefName reviewDecision updatedAt
  author { login }
  repository { nameWithOwner }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`;

// The answer of PR_QUERY -> Map of repo -> its PRs, each once with all its reasons: the ones asking
// your review first, then by the last update.
function summarize(data) {
  const prs = new Map(); // url -> pr
  for (const reason of Object.keys(REASONS)) {
    for (const pr of data?.[reason]?.nodes || []) {
      if (!Number.isInteger(pr?.number) || !/^https:\/\//.test(pr.url) || !pr.repository?.nameWithOwner) continue;
      if (prs.has(pr.url)) {
        prs.get(pr.url).reasons.push(reason);
        continue;
      }
      prs.set(pr.url, {
        number: pr.number,
        title: String(pr.title || ''),
        url: pr.url,
        repo: pr.repository.nameWithOwner,
        branch: String(pr.headRefName || ''),
        base: String(pr.baseRefName || ''),
        head: String(pr.headRefOid || ''),
        author: String(pr.author?.login || ''),
        draft: !!pr.isDraft,
        review: String(pr.reviewDecision || '').toLowerCase() || null, // approved, changes_requested, review_required
        checks: checksState(pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state),
        updatedAt: String(pr.updatedAt || ''),
        reasons: [reason],
      });
    }
  }
  const asks = (pr) => Number(pr.reasons.includes('review'));
  const byRepo = new Map();
  for (const pr of [...prs.values()].sort((a, b) => asks(b) - asks(a) || b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number)) {
    if (!byRepo.has(pr.repo)) byRepo.set(pr.repo, []);
    byRepo.get(pr.repo).push(pr);
  }
  return byRepo;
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
          err.stdout = out;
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

// gh says this when a folder has no repo on GitHub. Any other error (no network) is not an answer.
const notOnGitHub = (err) => /git remotes?\b|could not resolve to a repository/i.test(`${err?.message || ''}\n${err?.stderr || ''}`);

// The repos of one office with open PRs about you: opened by you, asking your review or mentioning you.
// gh(args, cwd) -> stdout. dirs: the office's repo folders. repoOf caches folder -> { name, url } |
// null (not on GitHub).
// -> { at, cwd, error, unread: [dir], repos: [{ repo, url, dirs: [dir], prs }] }
async function collect(cwd, { gh, dirs = repoDirs(cwd), repoOf = new Map(), now = Date.now } = {}) {
  const unread = []; // folders gh could not tell the repo of
  try {
    await inBatches(dirs, PARALLEL, async (dir) => {
      if (repoOf.has(dir)) return;
      try {
        const info = JSON.parse(await gh(['repo', 'view', '--json', 'nameWithOwner,url'], dir));
        repoOf.set(dir, info?.nameWithOwner ? { name: info.nameWithOwner, url: String(info.url || '') } : null);
      } catch (err) {
        if (err.kind === 'noGh' || err.kind === 'noAuth') throw err;
        if (notOnGitHub(err)) repoOf.set(dir, null);
        else unread.push(dir);
      }
    });

    const byRepo = new Map();
    for (const dir of dirs) {
      const info = repoOf.get(dir);
      if (!info) continue;
      const entry = byRepo.get(info.name) || { repo: info.name, url: info.url, dirs: [], prs: [] };
      entry.dirs.push(dir);
      byRepo.set(info.name, entry);
    }
    if (!byRepo.size) return { cwd, at: now(), error: unread.length ? 'failed' : null, unread, repos: [] };

    const where = ['is:pr', 'is:open', ...[...byRepo.keys()].map((name) => `repo:${name}`)].join(' ');
    const args = ['api', 'graphql', '-f', `query=${PR_QUERY}`];
    for (const [reason, search] of Object.entries(REASONS)) args.push('-f', `${reason}=${search} ${where}`);
    let out;
    try {
      out = await gh(args);
    } catch (err) {
      // gh fails when part of the answer does (an organization that blocks the login): use the rest.
      if (!/"nodes"/.test(err.stdout || '')) throw err;
      out = err.stdout;
    }
    const found = summarize(JSON.parse(out).data);
    const repos = [...byRepo.values()].map((entry) => ({ ...entry, prs: found.get(entry.repo) || [] })).filter((entry) => entry.prs.length);
    repos.sort((a, b) => a.repo.localeCompare(b.repo));
    return { cwd, at: now(), error: null, unread, repos };
  } catch (err) {
    return { cwd, at: now(), error: err.kind || 'failed', unread, repos: [] };
  }
}

const FILE_STATUS = { added: 'added', removed: 'deleted', renamed: 'renamed', copied: 'added' };

// The files of a PR -> [{ path, from, status, added, removed, patch }]. GitHub sends no patch for
// binary files and very big diffs (null).
async function prFiles(gh, repo, number) {
  const list = JSON.parse(await gh(['api', '--paginate', `repos/${repo}/pulls/${number}/files?per_page=${FILE_PAGES}`]));
  return list.map((f) => ({
    path: String(f.filename),
    from: f.status === 'renamed' ? f.previous_filename : undefined,
    status: FILE_STATUS[f.status] || 'modified',
    added: f.additions || 0,
    removed: f.deletions || 0,
    patch: typeof f.patch === 'string' ? f.patch : null,
  }));
}

const isRepoName = (s) => typeof s === 'string' && /^[\w-][\w.-]*\/[\w.-]+$/.test(s) && !/\/\.{1,2}$/.test(s);

module.exports = { inBatches, collect, summarize, checksState, repoDirs, errorKind, ghRunner, prFiles, isRepoName };
