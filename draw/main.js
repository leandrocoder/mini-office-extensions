// Draw extension, main process part: keeps the drawings (store.js) and tells every window what
// changed. The editor is Excalidraw, in the window (renderer.js).
//
// `client` is the window that asked: the others reload the drawing when they have it open.

const { openStore } = require('./store');

const THEMES = ['dark', 'light'];

function activate(ctx) {
  const store = openStore(ctx.dataDir);

  const offices = () => [...new Set(store.all().map((d) => d.cwd))];
  const changed = (cwd) => ctx.send('changed', { cwd, drawings: store.list(cwd), offices: offices() });
  const done = (meta) => {
    if (meta) changed(meta.cwd);
    return meta;
  };

  ctx.handle('state', () => ({
    drawings: Object.fromEntries(offices().map((cwd) => [cwd, store.list(cwd)])),
    last: ctx.storage.get('last', {}),
    theme: THEMES.includes(ctx.storage.get('theme')) ? ctx.storage.get('theme') : null, // null: the app's
    listHidden: !!ctx.storage.get('listHidden'),
    prefs: ctx.storage.get('prefs', {}),
    library: ctx.storage.get('library', []),
  }));

  ctx.handle('read', (id) => store.read(id));
  ctx.handle('create', (cwd, name, text) => done(store.create(cwd, name, text || undefined)));
  ctx.handle('duplicate', (id, name) => done(store.duplicate(id, name)));
  ctx.handle('rename', (id, name) => done(store.rename(id, name)));
  ctx.handle('thumb', (id, thumb) => done(store.setThumb(id, thumb)));
  ctx.handle('remove', (id) => done(store.remove(id)));
  ctx.handle('restore', (id) => done(store.restore(id)));
  ctx.handle('save', (id, text, client) => {
    const meta = done(store.save(id, text));
    if (meta) ctx.send('saved', { id, client });
    return meta;
  });

  // The drawing each office had open, to come back to it.
  ctx.handle('setLast', (cwd, id) => ctx.storage.set('last', { ...ctx.storage.get('last', {}), [cwd]: id }));
  ctx.handle('setTheme', (theme) => (THEMES.includes(theme) || theme === null) && ctx.storage.set('theme', theme));
  // The editor's Preferences menu (arrows that snap, hints...), the same for every drawing.
  ctx.handle('setPrefs', (prefs) => prefs && typeof prefs === 'object' && ctx.storage.set('prefs', prefs));
  ctx.handle('setListHidden', (hidden) => ctx.storage.set('listHidden', !!hidden));
  // The shapes library is one for every drawing.
  ctx.handle('setLibrary', (items, client) => {
    if (!Array.isArray(items)) return;
    ctx.storage.set('library', items);
    ctx.send('library', { items, client });
  });

  // The office's folder moved: its drawings go with it.
  ctx.on('officeRelinked', (from, to) => {
    if (!store.moveOffice(from, to)) return;
    changed(from);
    changed(to);
  });
}

module.exports = { activate };
