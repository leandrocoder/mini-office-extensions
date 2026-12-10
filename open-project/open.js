// Opens a folder in VS Code. No Electron here, so it can be tested: run(file, args, opts) is
// child_process.execFile wrapped in a promise.
const { execFile } = require('child_process');

const TIMEOUT_MS = 20000;

// The commands to try, in order. Mac: the app by its bundle id (works without the `code` command
// in PATH), then `code`. Windows: code.cmd needs a shell, so the folder goes in quotes.
function editorCommands(platform, dir) {
  if (platform === 'darwin') return [['open', ['-b', 'com.microsoft.VSCode', dir], {}], ['code', [dir], {}]];
  if (platform === 'win32') return [['code.cmd', [`"${dir}"`], { shell: true, windowsHide: true }]];
  return [['code', [dir], {}]];
}

const execRun = (file, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: TIMEOUT_MS, ...opts }, (err) => (err ? reject(err) : resolve()));
  });

// -> { ok: true } or { error: 'notFound' } when none of the commands worked.
async function openInEditor(dir, { platform = process.platform, env = process.env, run = execRun } = {}) {
  for (const [file, args, opts] of editorCommands(platform, dir)) {
    try {
      await run(file, args, { ...opts, env });
      return { ok: true };
    } catch {}
  }
  return { error: 'notFound' };
}

module.exports = { openInEditor, editorCommands };
