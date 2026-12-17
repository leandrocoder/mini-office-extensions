// Pull requests extension, main part: asks gh for the open PRs of every office's repos, keeps the
// result for a minute (every window and the office panel share it) and tells the windows when a new
// one arrives. It looks again by itself every 5 minutes.
const { collect, ghRunner } = require('./prs');

const FRESH_MS = 60 * 1000;
const POLL_MS = 5 * 60 * 1000;

function activate(ctx) {
  let last = null;
  let pending = null;
  const repoOf = new Map(); // folder -> { name, url } | null (a folder's remote rarely changes)

  async function load() {
    const env = (await ctx.toolEnv?.()) || process.env;
    const offices = ctx.offices.list().map((o) => ({ cwd: o.cwd, name: o.name }));
    try {
      return await collect(offices, { gh: ghRunner(env), repoOf });
    } catch (err) {
      return { at: Date.now(), login: '', error: err.kind || 'failed', repos: [] };
    }
  }

  function list(force = false) {
    if (pending) return pending;
    if (!force && last && Date.now() - last.at < FRESH_MS) return Promise.resolve(last);
    pending = load()
      .then((result) => {
        last = result;
        ctx.send('updated', result);
        return result;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }

  ctx.handle('list', (force) => list(!!force));
  // Folders the app knows again from zero (an office moved or a remote changed).
  ctx.handle('forget', () => {
    repoOf.clear();
    return list(true);
  });
  ctx.on('officeRelinked', () => {
    repoOf.clear();
    list(true);
  });

  const timer = setInterval(() => list(true), POLL_MS);
  ctx.onDispose(() => clearInterval(timer));
}

module.exports = { activate };
