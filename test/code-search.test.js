const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { searchOffice, stopSearches } = require('../code/search');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-search-')));
function write(root, rel, text = '') {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const git = (dir) => execFileSync('git', ['init', '-q', dir]);
const search = (root, text, opts = {}, more = {}) => searchOffice(root, { text, ...opts }, more);
const rels = (got) => got.files.map((f) => f.rel);
const places = (got) => got.files.flatMap((f) => f.matches.map((m) => `${f.rel}:${m.line}:${m.col}:${m.length}`));

test('finds the text in every file, with its line, column and preview', async () => {
  const root = tmp();
  write(root, 'a.js', 'one\r\n    const Foo = foo;\r\n');
  write(root, 'b/c.txt', 'foo');
  const got = await search(root, 'foo');
  assert.deepEqual(places(got), ['a.js:2:10:3', 'a.js:2:16:3', 'b/c.txt:1:0:3']);
  assert.equal(got.more, false);
  const [first] = got.files[0].matches;
  assert.deepEqual([first.before, first.text, first.after], ['const ', 'Foo', ' = foo;']);
});

test('skips what git ignores, and looks in repos inside the office and inside repos', async () => {
  const root = tmp();
  git(path.join(root, 'api'));
  write(root, 'api/.gitignore', '*.log\nbuilt/\n');
  for (const f of ['x.log', 'built/x.js', 'new.js', 'nested/in.js', 'açaí file.js']) write(root, `api/${f}`, 'needle');
  git(path.join(root, 'api/nested'));
  write(root, 'node_modules/x.js', 'needle');
  write(root, '.env', 'needle');
  assert.deepEqual(rels(await search(root, 'needle')).sort(), ['.env', 'api/açaí file.js', 'api/nested/in.js', 'api/new.js'].sort());
});

test('files deleted but still in git, links, pictures and binaries dont break it', async () => {
  const root = tmp();
  const outside = tmp();
  git(root);
  write(root, 'gone.js', 'needle');
  execFileSync('git', ['-C', root, 'add', '.']);
  fs.rmSync(path.join(root, 'gone.js'));
  write(outside, 'secret.txt', 'needle');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
  fs.symlinkSync(outside, path.join(root, 'linkdir'));
  write(root, 'bin.dat', 'needle\0');
  write(root, 'pic.svg', 'needle');
  write(root, 'ok.txt', 'needle');
  assert.deepEqual(rels(await search(root, 'needle')), ['ok.txt']);
});

test('case, whole word and regular expression', async () => {
  const root = tmp();
  write(root, 'a.txt', 'Foo foobar foo\nação a.c abc\n');
  assert.deepEqual(places(await search(root, 'foo', { caseSensitive: true })), ['a.txt:1:4:3', 'a.txt:1:11:3']);
  assert.deepEqual(places(await search(root, 'foo', { wholeWord: true })), ['a.txt:1:0:3', 'a.txt:1:11:3']);
  assert.deepEqual(places(await search(root, 'a.c')), ['a.txt:2:5:3']);
  assert.deepEqual(places(await search(root, '^a..o|a\\.c', { regexp: true })), ['a.txt:2:0:4', 'a.txt:2:5:3']);
  assert.deepEqual(places(await search(root, 'x*', { regexp: true })), []);
  assert.deepEqual(await search(root, '(', { regexp: true }), { error: 'badRegexp' });
  assert.deepEqual(await search(root, ''), { files: [] });
});

test('text not saved is searched as it is on the screen', async () => {
  const root = tmp();
  write(root, 'a.txt', 'old');
  const unsaved = { 'a.txt': 'x\nnew' };
  assert.deepEqual(places(await search(root, 'new', {}, { unsaved })), ['a.txt:2:0:3']);
  assert.deepEqual(rels(await search(root, 'old', {}, { unsaved })), []);
});

test('stops at the most matches, and says there are more', async () => {
  const root = tmp();
  write(root, 'a.txt', 'x\n'.repeat(5));
  write(root, 'b.txt', 'x\n'.repeat(5));
  const got = await search(root, 'x', {}, { maxMatches: 7 });
  assert.equal(places(got).length, 7);
  assert.equal(got.more, true);
  assert.equal((await search(root, 'x', {}, { maxMatches: 10 })).more, false);
});

test('long lines come cut around the match', async () => {
  const root = tmp();
  write(root, 'min.js', `${'a'.repeat(5000)}needle${'b'.repeat(5000)}`);
  const [m] = (await search(root, 'needle')).files[0].matches;
  assert.equal(m.col, 5000);
  assert.ok(m.before.startsWith('…a'));
  assert.ok((m.before + m.text + m.after).length < 300);
  assert.deepEqual(rels(await search(root, 'needle', { regexp: true })), []); // too long for one
});

test('a regular expression that never ends is stopped, keeping what was found', async () => {
  const root = tmp();
  write(root, 'a.txt', 'aab');
  write(root, 'b.txt', `${'a'.repeat(60)}c`);
  const got = await search(root, '(a+)+b', { regexp: true }, { timeout: 1500 });
  assert.deepEqual([rels(got), got.more, got.slow], [['a.txt'], true, true]);
});

test('a new search of the same window stops the last one; another window goes on', async () => {
  const root = tmp();
  write(root, 'a.txt', 'one two');
  const [first, other, second] = await Promise.all([
    search(root, 'one', {}, { key: 'w1' }),
    search(root, 'one', {}, { key: 'w2' }),
    search(root, 'two', {}, { key: 'w1' }),
  ]);
  assert.deepEqual(first, { stopped: true });
  assert.deepEqual([rels(other), rels(second)], [['a.txt'], ['a.txt']]);
  const last = search(root, 'one');
  stopSearches();
  assert.deepEqual(await last, { stopped: true });
});
