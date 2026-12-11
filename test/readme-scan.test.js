const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { scanOffice, readFile, readImage, sortDocs, pickReadme } = require('../readme/scan');

function tmp() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'readme-ext-')));
}
function write(root, rel, text = '') {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const git = (dir) => execFileSync('git', ['init', '-q', dir]);

test('an office with several repos lists each one with its Markdown files, README first', async () => {
  const root = tmp();
  git(path.join(root, 'api'));
  write(root, 'api/README.md', '# API');
  write(root, 'api/docs/setup.md', 'x');
  write(root, 'api/node_modules/pkg/README.md', 'skip me');
  git(path.join(root, 'apps/web'));
  write(root, 'apps/web/readme.markdown', 'web');
  write(root, 'notes.md', 'outside any repo');
  const { repos } = await scanOffice(root);
  assert.deepEqual(
    repos.map((r) => [r.path, r.readme, r.docs]),
    [
      ['api', 'README.md', ['README.md', 'docs/setup.md']],
      ['apps/web', 'readme.markdown', ['readme.markdown']],
    ],
  );
});

test('an office that is a repo itself is one repo at the root, and the walk stops there', async () => {
  const root = tmp();
  git(root);
  write(root, 'README.md', '# Root');
  write(root, 'CHANGELOG.md', '');
  git(path.join(root, 'sub'));
  write(root, 'sub/README.md', '');
  const { repos } = await scanOffice(root);
  assert.equal(repos.length, 1);
  assert.equal(repos[0].path, '');
  assert.deepEqual(repos[0].docs.slice(0, 2), ['README.md', 'CHANGELOG.md']);
});

test('a folder without git shows its Markdown files', async () => {
  const root = tmp();
  write(root, 'README', 'plain');
  write(root, 'guide/intro.md', '');
  const { repos } = await scanOffice(root);
  assert.equal(repos.length, 1);
  assert.equal(repos[0].git, false);
  assert.equal(repos[0].readme, 'README');
  assert.deepEqual(repos[0].docs, ['README', 'guide/intro.md']);
});

test('a missing office folder says so', async () => {
  assert.equal((await scanOffice(path.join(tmp(), 'gone'))).missing, true);
});

test('reading never leaves the office folder', async () => {
  const root = tmp();
  const outside = tmp();
  write(outside, 'secret.md', 'no');
  write(root, 'a/README.md', 'hello');
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'link.md'));
  assert.equal((await readFile(root, 'a/README.md')).text, 'hello');
  assert.equal((await readFile(root, '../' + path.basename(outside) + '/secret.md')).error, 'notFound');
  assert.equal((await readFile(root, path.join(outside, 'secret.md'))).error, 'notFound');
  assert.equal((await readFile(root, 'link.md')).error, 'notFound');
});

test('a folder answers with its README, a binary file and pictures are told apart', async () => {
  const root = tmp();
  write(root, 'pkg/README.md', '# pkg');
  fs.writeFileSync(path.join(root, 'blob.bin'), Buffer.from([1, 0, 2]));
  fs.writeFileSync(path.join(root, 'logo.png'), Buffer.from([137, 80, 78, 71]));
  assert.deepEqual(await readFile(root, 'pkg'), { rel: 'pkg', dir: true, readme: 'pkg/README.md' });
  assert.equal((await readFile(root, 'blob.bin')).binary, true);
  assert.equal((await readFile(root, 'logo.png')).image, true);
  assert.equal(await readImage(root, 'logo.png'), 'data:image/png;base64,iVBORw==');
  assert.equal(await readImage(root, 'blob.bin'), null);
});

test('README.md wins over the other READMEs, docs skip vendored folders', () => {
  assert.equal(pickReadme(['readme.txt', 'README', 'README.md', 'index.js']), 'README.md');
  assert.equal(pickReadme(['index.js']), null);
  assert.deepEqual(sortDocs(['b.md', 'vendor/x/README.md', 'a/README.md', 'README.md']), ['README.md', 'a/README.md', 'b.md']);
});
