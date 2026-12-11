// Readme extension, main process part: answers the window with the repos of an office and the
// files it opens (see scan.js). Every path the window sends is checked to be inside an office.

const { scanOffice, readFile, readImage, inside } = require('./scan');

module.exports = {
  activate(ctx) {
    // Only the folders of the offices the app knows, never a folder the window made up.
    const office = (cwd) => {
      if (!ctx.offices.list().some((o) => o.cwd === cwd)) throw new Error('unknown office');
      return cwd;
    };
    ctx.handle('scan', (cwd) => scanOffice(office(cwd)));
    ctx.handle('read', (cwd, rel) => readFile(office(cwd), rel));
    ctx.handle('image', (cwd, rel) => readImage(office(cwd), rel));
    ctx.handle('reveal', async (cwd, rel) => {
      const at = await inside(office(cwd), rel);
      if (at) ctx.shell.reveal(at.full);
    });
    ctx.handle('openPath', async (cwd, rel) => {
      const at = await inside(office(cwd), rel);
      if (at) ctx.shell.openPath(at.full);
    });
    // The file read last in each office, to open it again next time.
    ctx.handle('last', (cwd) => ctx.storage.get('last', {})[cwd] || null);
    ctx.handle('setLast', (cwd, rel) => {
      const last = { ...ctx.storage.get('last', {}) };
      last[office(cwd)] = rel || undefined;
      ctx.storage.set('last', last);
    });
  },
};
