// Open project extension, main part: opens an office's folder in VS Code or in the system's file
// manager (Finder, Explorer...). The window part (renderer.js) sends the folder.
const fs = require('fs');
const path = require('path');
const { openInEditor } = require('./open');

function activate(ctx) {
  // Only an existing folder given by its full path.
  const folder = (cwd) => {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null;
    return fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory() ? cwd : null;
  };

  ctx.handle('editor', async (cwd) => {
    const dir = folder(cwd);
    if (!dir) return { error: ctx.t('error.folder') };
    const env = (await ctx.toolEnv?.()) || process.env; // PATH with `code`, like the agents get
    const res = await openInEditor(dir, { env });
    return res.error ? { error: ctx.t('error.noEditor') } : res;
  });

  ctx.handle('reveal', async (cwd) => {
    const dir = folder(cwd);
    if (!dir) return { error: ctx.t('error.folder') };
    const err = await ctx.shell.openPath(dir); // '' when it worked
    return err ? { error: String(err) } : { ok: true };
  });
}

module.exports = { activate };
