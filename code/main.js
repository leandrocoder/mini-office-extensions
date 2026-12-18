// Code extension, main process part: answers the window with the folders and files of an office
// and saves what it edits (see files.js). Every path the window sends is checked to be inside an
// office the app knows.

const { shell } = require('electron');
const { scanOffice, listDir, readFile, writeFile, readImage, inside, createEntry, renameEntry, moveEntry, duplicateFile, trashEntry } = require('./files');
const { searchOffice, stopSearch, stopSearches } = require('./search');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { langKey } = require('./langs');

// Colors for the phone, which has no editor: the same grammars as the window's editor, run here
// and sent as stretches [from, to, class, ...]. Loaded on the first file the phone opens.
const COLOR_MAX = 1024 * 1024; // bigger files show without colors
let highlighter = null;

// The editor library for the phone's editor (the same vendor/editor.min.js as the window). The
// phone keeps it and asks with the hash it has; only a new one is sent again.
const EDITOR_FILE = path.join(__dirname, 'vendor', 'editor.min.js');
let editorCache = null; // { mtime, hash, js }
function editorBundle(have) {
  const mtime = fs.statSync(EDITOR_FILE).mtimeMs;
  if (editorCache?.mtime !== mtime) {
    const js = fs.readFileSync(EDITOR_FILE, 'utf8');
    editorCache = { mtime, js, hash: crypto.createHash('sha256').update(js).digest('hex').slice(0, 24) };
  }
  return have === editorCache.hash ? { hash: editorCache.hash } : { hash: editorCache.hash, js: editorCache.js };
}
function colors(rel, text) {
  const key = langKey(rel);
  if (!key || text.length > COLOR_MAX) return null;
  try {
    highlighter ||= require('./vendor/highlight');
    return highlighter.highlight(key, text);
  } catch (err) {
    console.warn('[code] highlight', rel, err.message);
    return null;
  }
}

module.exports = {
  activate(ctx) {
    // Only the folders of the offices the app knows, never a folder the window made up.
    const office = (cwd) => {
      if (!ctx.offices.list().some((o) => o.cwd === cwd)) throw new Error('unknown office');
      return cwd;
    };
    ctx.handle('scan', (cwd) => scanOffice(office(cwd)));
    ctx.handle('list', (cwd, rel) => listDir(office(cwd), rel));
    ctx.handle('read', (cwd, rel) => readFile(office(cwd), rel));
    // A file for the phone: what read gives, plus the colors of its code.
    ctx.remote.handle('read', async (cwd, rel, { colored } = {}) => {
      const got = await readFile(office(cwd), rel);
      if (got?.text == null) return got;
      const lang = langKey(String(rel));
      if (!colored) return { ...got, lang };
      // The phone shows the text with \n line ends: the stretches count on that text.
      return { ...got, lang, colors: colors(String(rel), got.text.replace(/\r\n/g, '\n')) };
    });
    ctx.remote.handle('editor', (have) => {
      try {
        return editorBundle(String(have || ''));
      } catch (err) {
        ctx.log('editor bundle', err.message);
        return { error: 'failed' };
      }
    });
    // Search in every file. key: the window asking (a new search stops its last one). unsaved:
    // { rel: text } of the tabs with changes, searched as they are on the screen.
    ctx.handle('search', (cwd, query, { key, unsaved } = {}) => searchOffice(office(cwd), query, { key: String(key || ''), unsaved: unsaved || {} }));
    ctx.handle('stopSearch', (key) => stopSearch(String(key || '')));
    ctx.handle('write', (cwd, rel, text, opts) => writeFile(office(cwd), rel, text, opts));
    // The tree's menu and what is dragged in it.
    ctx.handle('create', (cwd, dir, name, isDir) => createEntry(office(cwd), dir, name, !!isDir));
    ctx.handle('rename', (cwd, rel, name) => renameEntry(office(cwd), rel, name));
    ctx.handle('move', (cwd, rel, dir) => moveEntry(office(cwd), rel, dir));
    ctx.handle('duplicate', (cwd, rel) => duplicateFile(office(cwd), rel));
    ctx.handle('trash', (cwd, rel) => trashEntry(office(cwd), rel, (full) => shell.trashItem(full)));
    ctx.handle('image', (cwd, rel) => readImage(office(cwd), rel));
    // The window's icons (vendor/README.md). The font goes as bytes: the page cannot load a font
    // file from an extension's address.
    ctx.handle('icons', async () => {
      const file = (name) => path.join(__dirname, 'vendor', name);
      const [json, font] = await Promise.all([fs.promises.readFile(file('icons.json'), 'utf8'), fs.promises.readFile(file('seti.woff'))]);
      return { ...JSON.parse(json), font: font.toString('base64') };
    });
    ctx.handle('reveal', async (cwd, rel) => {
      const at = await inside(office(cwd), rel);
      if (at) ctx.shell.reveal(at.full);
    });
    ctx.handle('openPath', async (cwd, rel) => {
      const at = await inside(office(cwd), rel);
      if (at) ctx.shell.openPath(at.full);
    });
    // The tabs open in each office ({ tabs: [rel], active }), to open them again next time.
    ctx.handle('session', (cwd) => ctx.storage.get('sessions', {})[cwd] || null);
    ctx.handle('setSession', (cwd, session) => {
      const all = { ...ctx.storage.get('sessions', {}) };
      const tabs = Array.isArray(session?.tabs) ? session.tabs.filter((x) => typeof x === 'string').slice(0, 30) : [];
      all[office(cwd)] = tabs.length ? { tabs, active: typeof session.active === 'string' ? session.active : tabs[0] } : undefined;
      ctx.storage.set('sessions', all);
    });
    // Whether the tree shows what git ignores.
    ctx.handle('prefs', () => ctx.storage.get('prefs', { ignored: false }));
    ctx.handle('setPrefs', (prefs) => ctx.storage.set('prefs', { ignored: !!prefs?.ignored }));
  },
  deactivate: stopSearches,
};
