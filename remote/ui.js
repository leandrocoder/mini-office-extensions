// Remote extension: the phone page's UI, served from this computer. The loader on GitHub Pages
// (src/remote/loader.js in the app's repo) connects and asks /api/ui with the hash of the UI it
// already has; when it is the same only the hash comes back, else everything. So the phone always
// runs the UI of the Remote extension installed here, and an update of the extension updates it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// The oldest loader that still understands this UI's MoLoader (see LOADER_VERSION in loader.js).
const MIN_LOADER = 1;

const UI_DIR = path.join(__dirname, 'ui');

// avatar(): the app's pixel avatar script (ctx.remote.avatarScript), the UI draws the agents
// with it. version: shown at the bottom of the phone page with the time of the files.
function createRemoteUi({ dir = UI_DIR, avatar = () => '', version = '' } = {}) {
  let cached = null; // { key, value }: read again only when a file changed

  function bundle() {
    const files = ['index.html', 'styles.css', 'app.js'].map((f) => path.join(dir, f));
    const mtime = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const avatarJs = String(avatar() || '');
    const key = `${files.map((f) => `${f}:${mtime(f)}`).join('|')}|${avatarJs.length}|${version}`;
    if (cached?.key === key) return cached.value;
    const [html, css, appJs] = files.map((f) => fs.readFileSync(f, 'utf8'));
    const newest = Math.max(...files.map(mtime));
    const build = { at: new Date(newest).toISOString(), commit: version ? `Remote ${version}` : '' };
    const value = { files: { html, css, js: [avatarJs, appJs] }, build };
    value.hash = crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
    cached = { key, value };
    return value;
  }

  // body: { have: the hash the phone keeps, loader: the loader's version }.
  function get(body = {}) {
    if (!(Number(body.loader) >= MIN_LOADER)) return { error: 'loaderOld' };
    const b = bundle();
    if (body.have === b.hash) return { hash: b.hash, build: b.build };
    return { hash: b.hash, build: b.build, files: b.files };
  }

  return { get };
}

module.exports = { createRemoteUi, MIN_LOADER };
