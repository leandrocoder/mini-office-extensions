// Code extension, main process part: answers the window with the folders and files of an office
// and saves what it edits (see files.js). Every path the window sends is checked to be inside an
// office the app knows.

const { scanOffice, listDir, readFile, writeFile, readImage, inside } = require('./files');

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
    ctx.handle('write', (cwd, rel, text, opts) => writeFile(office(cwd), rel, text, opts));
    ctx.handle('image', (cwd, rel) => readImage(office(cwd), rel));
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
};
