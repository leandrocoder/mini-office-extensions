// Git extension, main part. Nothing runs by itself, it only looks when a window asks.
// - Pull requests (prs.js): asks gh for the open PRs of one office's repos with one filter (mine,
//   asking my review, all), keeps each answer for a minute (every window and the office panel share
//   it) and tells the windows when a new one arrives.
// - Changes (git.js): the branch of each repo and its files compared with the remote.
// The id is still "pull-requests", what the extension was at first: with another id the people who
// have it would not get the update.
const { collect, ghRunner, inBatches } = require('./prs');
const { gitRunner, officeRepos, officeState, fileDiff, fetchRepo, PARALLEL } = require('./git');

const FRESH_MS = 60 * 1000;

function activate(ctx) {
  const results = new Map(); // `${cwd}\n${filter}` -> result
  const pending = new Map(); // same key -> promise
  const repoOf = new Map(); // folder -> { name, url } | null (a folder's remote rarely changes)
  let login = ''; // your GitHub login, asked once

  async function load(cwd, filter) {
    const env = (await ctx.toolEnv?.()) || process.env;
    try {
      const result = await collect(cwd, filter, { gh: ghRunner(env), repoOf, login });
      if (result.login) login = result.login;
      return result;
    } catch (err) {
      return { cwd, filter, at: Date.now(), login: '', error: err.kind || 'failed', repos: [] };
    }
  }

  function list(cwd, filter, force = false) {
    if (typeof cwd !== 'string' || !cwd) return Promise.resolve(null);
    const key = `${cwd}\n${filter}`;
    if (pending.has(key)) return pending.get(key);
    const hit = results.get(key);
    if (!force && hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit);
    const job = load(cwd, filter)
      .then((result) => {
        results.set(key, result);
        ctx.send('updated', result);
        return result;
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }

  ctx.handle('list', (cwd, filter, force) => list(cwd, filter, !!force));
  // ---------- Changes ----------

  const reading = new Map(); // `${cwd}\n${against}` -> promise, so two windows share one look
  const git = async () => gitRunner((await ctx.toolEnv?.()) || process.env);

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
    return fileDiff(await git(), dir, file || {});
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
