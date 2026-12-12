const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { scanOffice, listDir, readFile, writeFile, readImage, pickReadme } = require('../code/files');

function tmp() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-ext-')));
}
function write(root, rel, text = '') {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const git = (dir) => execFileSync('git', ['init', '-q', dir]);

test('scan finds the repos in the office folder and the README to start with', async () => {
  const root = tmp();
  git(path.join(root, 'api'));
  write(root, 'api/README.md', '# API');
  git(path.join(root, 'apps/web'));
  write(root, 'apps/web/node_modules/x/README.md');
  assert.deepEqual(await scanOffice(root), { repos: ['api', 'apps/web'], readme: 'api/README.md' });
  write(root, 'README', 'office');
  assert.equal((await scanOffice(root)).readme, 'README');
  assert.equal((await scanOffice(path.join(root, 'gone'))).missing, true);
});

test('a folder lists folders first, marks repos and what git ignores, hides .git', async () => {
  const root = tmp();
  git(root);
  write(root, '.gitignore', 'node_modules\n*.log\n');
  write(root, 'b.js');
  write(root, 'a.log');
  write(root, 'node_modules/x/index.js');
  write(root, 'src/index.js');
  git(path.join(root, 'sub'));
  const { items } = await listDir(root, '');
  assert.deepEqual(
    items.map((i) => [i.name, i.dir, i.repo, i.ignored]),
    [
      ['node_modules', true, false, true],
      ['src', true, false, false],
      ['sub', true, true, false],
      ['.gitignore', false, false, false],
      ['a.log', false, false, true],
      ['b.js', false, false, false],
    ],
  );
  assert.deepEqual((await listDir(root, 'src')).items.map((i) => i.name), ['index.js']);
});

test('outside git, node_modules and the like count as ignored', async () => {
  const root = tmp();
  write(root, 'node_modules/x.js');
  write(root, 'app.js');
  const { items } = await listDir(root, '');
  assert.deepEqual(items.map((i) => [i.name, i.ignored]), [['node_modules', true], ['app.js', false]]);
});

test('reading and listing never leave the office folder', async () => {
  const root = tmp();
  const outside = tmp();
  write(outside, 'secret.md', 'no');
  write(root, 'a/README.md', 'hello');
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'link.md'));
  assert.equal((await readFile(root, 'a/README.md')).text, 'hello');
  assert.equal((await readFile(root, `../${path.basename(outside)}/secret.md`)).error, 'notFound');
  assert.equal((await readFile(root, path.join(outside, 'secret.md'))).error, 'notFound');
  assert.equal((await readFile(root, 'link.md')).error, 'notFound');
  assert.equal((await listDir(root, '..')).error, 'notFound');
});

test('saving writes the file, refuses a file that changed on disk unless forced', async () => {
  const root = tmp();
  write(root, 'a.txt', 'one');
  fs.chmodSync(path.join(root, 'a.txt'), 0o755);
  const { mtime } = await readFile(root, 'a.txt');
  const saved = await writeFile(root, 'a.txt', 'two', { mtime });
  assert.equal(saved.ok, true);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'two');
  assert.equal(fs.statSync(path.join(root, 'a.txt')).mode & 0o777, 0o755);
  fs.utimesSync(path.join(root, 'a.txt'), new Date(), new Date(Date.now() + 5000));
  assert.equal((await writeFile(root, 'a.txt', 'three', { mtime: saved.mtime })).conflict, true);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'two');
  assert.equal((await writeFile(root, 'a.txt', 'three', { mtime: saved.mtime, force: true })).ok, true);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'three');
});

test('saving never creates files nor writes outside the office', async () => {
  const root = tmp();
  const outside = tmp();
  write(outside, 'x.txt', 'keep');
  fs.symlinkSync(path.join(outside, 'x.txt'), path.join(root, 'x.txt'));
  assert.equal((await writeFile(root, 'new.txt', 'x')).error, 'notFound');
  assert.equal(fs.existsSync(path.join(root, 'new.txt')), false);
  assert.equal((await writeFile(root, 'x.txt', 'changed')).error, 'notFound');
  assert.equal((await writeFile(root, `../${path.basename(outside)}/x.txt`, 'changed')).error, 'notFound');
  assert.equal(fs.readFileSync(path.join(outside, 'x.txt'), 'utf8'), 'keep');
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
  assert.equal(pickReadme(['readme.txt', 'README', 'README.md']), 'README.md');
});
