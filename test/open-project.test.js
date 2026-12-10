const test = require('node:test');
const assert = require('node:assert');
const { openInEditor, editorCommands } = require('../open-project/open');

test('Mac opens VS Code by its app id first, then tries the code command', async () => {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args]);
    if (file === 'open') throw new Error('no app');
  };
  assert.deepEqual(await openInEditor('/p/x', { platform: 'darwin', run }), { ok: true });
  assert.deepEqual(calls, [
    ['open', '-b', 'com.microsoft.VSCode', '/p/x'],
    ['code', '/p/x'],
  ]);
});

test('Windows runs code.cmd in a shell with the folder in quotes', () => {
  const [[file, args, opts]] = editorCommands('win32', 'C:\\My Projects\\x');
  assert.equal(file, 'code.cmd');
  assert.deepEqual(args, ['"C:\\My Projects\\x"']);
  assert.equal(opts.shell, true);
});

test('no editor found gives notFound', async () => {
  const run = async () => {
    throw new Error('ENOENT');
  };
  assert.deepEqual(await openInEditor('/p/x', { platform: 'linux', run }), { error: 'notFound' });
});
