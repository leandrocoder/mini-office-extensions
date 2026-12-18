// Git extension, main part. Nothing runs by itself, it only looks when a window asks.
// - Pull requests (prs.js): asks gh for the open PRs about you in one office's repos, keeps each
//   answer for a minute (every window and the office panel share it) and tells the windows when a new
//   one arrives. The files of a PR are kept by its last commit.
// - Changes (git.js): the branch of each repo and its files compared with the remote.
// The id is still "pull-requests", what the extension was at first: with another id the people who
// have it would not get the update.
const { collect, ghRunner, inBatches, prFiles, isRepoName } = require('./prs');
const { gitRunner, officeRepos, officeState, fileDiff, fetchRepo, parsePatch, markChanges, PARALLEL } = require('./git');

const FRESH_MS = 60 * 1000;
const PRS_KEPT = 20; // PRs whose files stay in memory

const marked = (diff) => (diff.hunks ? { ...diff, hunks: markChanges(diff.hunks) } : diff);

function activate(ctx) {
  const results = new Map(); // office folder -> result
  const pending = new Map(); // same key -> promise
  const repoOf = new Map(); // folder -> { name, url } | null (a folder's remote rarely changes)
  const files = new Map(); // `${repo}#${number}@${head}` -> promise of the PR's files
  const env = async () => (await ctx.toolEnv?.()) || process.env;

  // ---------- Pull requests ----------

  function list(cwd, force = false) {
    if (typeof cwd !== 'string' || !cwd) return null;
    if (pending.has(cwd)) return pending.get(cwd);
    const hit = results.get(cwd);
    if (!force && hit && Date.now() - hit.at < FRESH_MS) return hit;
    if (force) for (const [dir, info] of repoOf) if (!info) repoOf.delete(dir); // it may have a remote now
    const job = env()
      .then((vars) => collect(cwd, { gh: ghRunner(vars), dirs: officeRepos(cwd), repoOf }))
      .then((result) => {
        results.set(cwd, result);
        ctx.send('updated', result);
        return result;
      })
      .finally(() => pending.delete(cwd));
    pending.set(cwd, job);
    return job;
  }

  function filesOf({ repo, number, head } = {}) {
    if (!isRepoName(repo) || !Number.isInteger(number)) throw new Error('bad PR');
    const key = `${repo}#${number}@${head}`;
    if (!files.has(key)) {
      const job = env().then((vars) => prFiles(ghRunner(vars), repo, number));
      job.catch(() => files.delete(key)); // the next look tries again
      files.set(key, job);
      if (files.size > PRS_KEPT) files.delete(files.keys().next().value);
    }
    return files.get(key);
  }

  ctx.handle('list', (cwd, force) => list(cwd, !!force));
  // -> { files } without the patches, or { error }
  ctx.handle('prFiles', async (pr) => {
    try {
      return { files: (await filesOf(pr)).map(({ patch, ...file }) => file) };
    } catch (err) {
      return { error: err.kind || 'failed' };
    }
  });
  ctx.handle('prDiff', async (pr, path) => {
    try {
      const file = (await filesOf(pr)).find((f) => f.path === path);
      if (!file) return { error: 'gone' };
      if (file.patch === null) return file.added || file.removed ? { error: 'tooBig' } : { hunks: [], binary: file.status !== 'renamed' };
      return marked(parsePatch(file.patch));
    } catch {
      return { error: 'failed' };
    }
  });

  // ---------- Changes ----------

  const reading = new Map(); // `${cwd}\n${against}` -> promise, so two windows share one look
  const git = async () => gitRunner(await env());

  function changes(cwd, against) {
    if (typeof cwd !== 'string' || !cwd) return null;
    against = against === 'default' ? 'default' : 'upstream';
    const key = `${cwd}\n${against}`;
    if (reading.has(key)) return reading.get(key);
    const job = git()
      .then((run) => officeState(cwd, against, { git: run }))
      .finally(() => reading.get(key) === job && reading.delete(key));
    reading.set(key, job);
    return job;
  }

  ctx.handle('changes', changes);
  ctx.handle('diff', async (cwd, dir, file) => {
    if (!officeRepos(cwd).includes(dir)) return { error: 'failed' };
    return marked(await fileDiff(await git(), dir, file || {}));
  });
  // -> { [repo folder]: { ok } or { error, detail } }
  ctx.handle('fetch', async (cwd) => {
    const run = await git();
    const dirs = officeRepos(cwd);
    const done = await inBatches(dirs, PARALLEL, (dir) => fetchRepo(run, dir));
    for (const key of reading.keys()) if (key.startsWith(`${cwd}\n`)) reading.delete(key); // started before the fetch
    return Object.fromEntries(dirs.map((dir, i) => [dir, done[i]]));
  });

  ctx.on('officeRelinked', () => {
    repoOf.clear();
    results.clear();
  });
}

module.exports = { activate };
