const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { gitRunner, officeRepos, officeState, repoState, fileDiff, fetchRepo, parsePatch, markChanges, errorDetail } = require('../pull-requests/git');

const env = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
const git = gitRunner(env);
const sh = (dir, ...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-ext-')));
const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const commit = (dir, msg) => {
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-qm', msg);
};
const names = (files) => files.map((f) => `${f.status} ${f.path}`);

// A remote, your clone and someone else's clone.
function setup() {
  const root = tmp();
  const remote = path.join(root, 'remote.git');
  const mine = path.join(root, 'mine');
  const other = path.join(root, 'other');
  sh(root, 'init', '-q', '--bare', '-b', 'main', remote);
  sh(root, 'init', '-q', '-b', 'main', mine);
  for (const f of ['a.txt', 'b.txt', 'c.txt', 'old name.txt']) write(mine, f, `${f}\n1\n2\n3\n4\n5\n`);
  write(mine, '.gitignore', '*.log\n');
  commit(mine, 'first');
  sh(mine, 'remote', 'add', 'origin', remote);
  sh(mine, 'push', '-qu', 'origin', 'main');
  sh(root, 'clone', '-q', remote, other);
  return { root, mine, other };
}

test('same as the remote: the branch and nothing changed', async () => {
  const { mine } = setup();
  const s = await repoState(git, mine);
  assert.equal(s.branch, 'main');
  assert.deepEqual(s.compare, { name: 'origin/main', kind: 'upstream' });
  assert.deepEqual([s.ahead, s.behind, s.fileCount, s.incomingCount, s.uncommitted], [0, 0, 0, 0, 0]);
});

test('local files against the remote: pushed or not, committed or not, new, renamed, deleted', async () => {
  const { mine } = setup();
  write(mine, 'a.txt', 'a.txt\n1\nX\n3\n4\n5\n');
  fs.renameSync(path.join(mine, 'old name.txt'), path.join(mine, 'ação nova.txt'));
  commit(mine, 'second');
  write(mine, 'b.txt', 'b.txt\n1\n2\n3\n4\n5\n6\n');
  fs.rmSync(path.join(mine, 'c.txt'));
  write(mine, 'dir/new\tfile.txt', 'one\ntwo');
  write(mine, 'x.log', 'ignored');
  write(mine, 'bin.dat', Buffer.from([0, 1, 2]));
  const s = await repoState(git, mine);
  assert.equal(s.ahead, 1);
  assert.deepEqual(names(s.files).sort(), ['deleted c.txt', 'modified a.txt', 'modified b.txt', 'renamed ação nova.txt', 'untracked bin.dat', 'untracked dir/new\tfile.txt']);
  const by = Object.fromEntries(s.files.map((f) => [f.path, f]));
  assert.deepEqual([by['a.txt'].added, by['a.txt'].removed, by['a.txt'].uncommitted], [1, 1, false]);
  assert.deepEqual([by['b.txt'].added, by['b.txt'].uncommitted], [1, true]);
  assert.equal(by['ação nova.txt'].from, 'old name.txt');
  assert.equal(by['dir/new\tfile.txt'].added, 2);
  assert.equal(by['bin.dat'].added, null);

  const diff = (f) => fileDiff(git, mine, { side: 'local', base: s.base, ...f });
  const a = await diff(by['a.txt']);
  assert.deepEqual(a.hunks[0].lines.filter((l) => l.type !== ' '), [
    { type: '-', old: 3, new: null, text: '2' },
    { type: '+', old: null, new: 3, text: 'X' },
  ]);
  const fresh = await diff(by['dir/new\tfile.txt']);
  assert.deepEqual(fresh.hunks[0].lines.map((l) => l.type + l.text), ['+one', '+two', '\\ No newline at end of file']);
  assert.equal((await diff(by['bin.dat'])).binary, true);
  assert.deepEqual((await diff(by['ação nova.txt'])).hunks, []);
  assert.equal((await diff(by['c.txt'])).hunks[0].lines.length, 6);
});

test('news on the remote show only after a fetch, apart from what you changed', async () => {
  const { mine, other } = setup();
  write(other, 'c.txt', 'changed there\n');
  commit(other, 'theirs');
  sh(other, 'push', '-q');
  write(mine, 'a.txt', 'mine\n');
  assert.equal((await repoState(git, mine)).behind, 0);

  const head = sh(mine, 'rev-parse', 'HEAD');
  assert.deepEqual(await fetchRepo(git, mine), { ok: true });
  assert.equal(sh(mine, 'rev-parse', 'HEAD'), head);
  const s = await repoState(git, mine);
  assert.equal(s.behind, 1);
  assert.ok(s.fetchedAt);
  assert.deepEqual(names(s.files), ['modified a.txt']);
  assert.deepEqual(names(s.incoming), ['modified c.txt']);
  const d = await fileDiff(git, mine, { side: 'incoming', base: s.base, target: s.target, ...s.incoming[0] });
  assert.ok(d.hunks[0].lines.some((l) => l.type === '+' && l.text === 'changed there'));
});

test('a branch not on the remote compares with the main one; once pushed you pick', async () => {
  const { mine } = setup();
  sh(mine, 'checkout', '-qb', 'feat/x');
  write(mine, 'a.txt', 'x\n');
  commit(mine, 'x');
  let s = await repoState(git, mine);
  assert.equal(s.branch, 'feat/x');
  assert.deepEqual(s.options, { upstream: null, default: 'origin/main' });
  assert.deepEqual([s.compare.kind, s.fileCount], ['default', 1]);
  sh(mine, 'push', '-q', 'origin', 'feat/x'); // without -u
  s = await repoState(git, mine);
  assert.deepEqual([s.compare.name, s.fileCount], ['origin/feat/x', 0]);
  s = await repoState(git, mine, 'default');
  assert.deepEqual([s.compare.name, s.fileCount], ['origin/main', 1]);
  sh(mine, 'checkout', '-qb', 'local', '--track', 'feat/x'); // follows a local branch
  assert.equal((await repoState(git, mine)).compare.name, 'origin/main');
});

test('no remote, no commits, detached', async () => {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  write(dir, 'a.txt', 'a\n');
  write(dir, 'b.txt', 'b\n');
  sh(dir, 'add', 'a.txt');
  let s = await repoState(git, dir);
  assert.deepEqual([s.branch, s.head, s.compare, s.remote], ['main', null, null, null]);
  assert.deepEqual(names(s.files), ['added a.txt', 'untracked b.txt']);
  commit(dir, 'x');
  sh(dir, 'checkout', '-q', '--detach');
  write(dir, 'a.txt', 'aa\n');
  s = await repoState(git, dir);
  assert.equal(s.branch, null);
  assert.equal(s.head, sh(dir, 'rev-parse', 'HEAD'));
  assert.deepEqual(names(s.files), ['modified a.txt']);
  assert.deepEqual(await fetchRepo(git, dir), { ok: true });
});

test('a conflict is marked once', async () => {
  const { mine } = setup();
  sh(mine, 'checkout', '-qb', 'x');
  write(mine, 'a.txt', 'x\n');
  commit(mine, 'x');
  sh(mine, 'checkout', '-q', 'main');
  write(mine, 'a.txt', 'y\n');
  commit(mine, 'y');
  assert.throws(() => sh(mine, 'merge', 'x'));
  const s = await repoState(git, mine);
  assert.deepEqual(names(s.files), ['conflict a.txt']);
  assert.ok((await fileDiff(git, mine, { side: 'local', base: s.base, ...s.files[0] })).hunks.length);
});

test('the diff never leaves the repo and takes names as they are', async () => {
  const { root, mine } = setup();
  write(root, 'secret.txt', 'secret\n');
  const { base } = await repoState(git, mine);
  const ask = (f) => fileDiff(git, mine, { side: 'local', base, ...f });
  assert.ok((await ask({ path: '../secret.txt', status: 'untracked' })).error);
  assert.ok((await ask({ path: path.join(root, 'secret.txt'), status: 'untracked' })).error);
  assert.equal((await ask({ path: 'a.txt', status: 'untracked' })).error, 'gone');
  assert.equal((await fileDiff(git, mine, { side: 'local', base: '--output=x', path: 'a.txt' })).error, 'failed');
  if (process.platform === 'win32') return;
  write(mine, '*.txt', 'star\n');
  const star = await ask({ path: '*.txt', status: 'untracked' });
  assert.deepEqual(star.hunks[0].lines.map((l) => l.text), ['star']);
});

test('reading leaves the index alone, even while another git holds its lock', async () => {
  const { mine } = setup();
  write(mine, 'a.txt', 'z\n');
  const index = path.join(mine, '.git', 'index');
  const before = fs.readFileSync(index);
  fs.writeFileSync(`${index}.lock`, '');
  assert.equal((await repoState(git, mine)).fileCount, 1);
  assert.ok(before.equals(fs.readFileSync(index)));
});

test('officeState: several repos, one broken; a folder inside a repo', async () => {
  const { root, mine } = setup();
  fs.mkdirSync(path.join(root, 'broken', '.git'), { recursive: true });
  const s = await officeState(root, 'upstream', { git });
  assert.deepEqual(s.repos.map((r) => [r.name, !!r.error]), [['broken', true], ['mine', false], ['other', false]]);
  fs.mkdirSync(path.join(mine, 'packages', 'web'), { recursive: true });
  assert.deepEqual(officeRepos(path.join(mine, 'packages', 'web')), [mine]);
  assert.deepEqual(officeRepos(path.join(mine, 'packages', 'web'), { home: mine }), []);
  const none = await officeState(mine, 'upstream', { git: gitRunner({ PATH: '/nowhere' }) });
  assert.deepEqual([none.error, none.repos], ['noGit', []]);
});

test('a fetch that fails says why, without the password', async () => {
  const { root, mine } = setup();
  sh(mine, 'remote', 'set-url', 'origin', path.join(root, 'gone.git'));
  const res = await fetchRepo(git, mine);
  assert.equal(res.error, 'failed');
  assert.match(res.detail, /gone\.git/);
  assert.equal((await repoState(git, mine)).fetchedAt, null);
  assert.equal(errorDetail({ stderr: "fatal: unable to access 'https://ana:tok@h.com/r.git/': x" }), "fatal: unable to access 'https://h.com/r.git/': x");
});

test('parsePatch keeps lines that look like headers', () => {
  const p = parsePatch('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@ fn\n--- old\n+++ new\n @@ -1 +1 @@\n');
  assert.deepEqual(p.hunks[0].lines.map((l) => l.type + l.text), ['--- old', '+++ new', ' @@ -1 +1 @@']);
});

test('marks what changed inside a removed line and the added one beside it', () => {
  const marks = (patch) => markChanges(parsePatch(`@@ -1 +1 @@\n${patch}`).hunks)[0].lines.map((l) => l.mark && l.text.slice(...l.mark));
  assert.deepEqual(marks('-total(items)\n+total(items, off)'), ['', ', off']);
  assert.deepEqual(marks('-abc\n+xyz'), [undefined, undefined]); // nothing in common
  assert.deepEqual(marks('-total(a)\n+total(b)\n+more'), ['a', 'b', undefined]); // the extra line has no pair
  assert.deepEqual(marks('-hello 😀 world\n+hello 😁 world'), ['😀', '😁']);
});
