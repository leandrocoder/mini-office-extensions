// Pull requests extension, main part: asks gh for the open PRs of one office's repos with one
// filter (mine, asking my review, all), keeps each answer for a minute (every window and the
// office panel share it) and tells the windows when a new one arrives. The last one asked is
// looked at again every 5 minutes.
const { collect, ghRunner } = require('./prs');

const FRESH_MS = 60 * 1000;
const POLL_MS = 5 * 60 * 1000;

function activate(ctx) {
  const results = new Map(); // `${cwd}\n${filter}` -> result
  const pending = new Map(); // same key -> promise
  const repoOf = new Map(); // folder -> { name, url } | null (a folder's remote rarely changes)
  let login = ''; // your GitHub login, asked once
  let lastAsked = null; // [cwd, filter]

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
    lastAsked = [cwd, filter];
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
  ctx.on('officeRelinked', () => {
    repoOf.clear();
    results.clear();
  });

  const timer = setInterval(() => lastAsked && list(...lastAsked, true), POLL_MS);
  ctx.onDispose(() => clearInterval(timer));
}

module.exports = { activate };
