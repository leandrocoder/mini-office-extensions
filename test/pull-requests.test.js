const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collect, summarize, checksState, repoDirs, errorKind } = require('../pull-requests/prs');

test('checks: failure wins, then pending, then pass; nothing is none', () => {
  assert.equal(checksState([]), 'none');
  assert.equal(checksState(null), 'none');
  assert.equal(checksState([{ conclusion: 'SUCCESS' }, { state: 'FAILURE' }]), 'fail');
  assert.equal(checksState([{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS', conclusion: '' }]), 'pending');
  assert.equal(checksState([{ conclusion: 'SUCCESS' }, { conclusion: 'SKIPPED' }, { state: 'SUCCESS' }]), 'pass');
});

test('summarize keeps valid PRs, newest update first, with author and reviewers', () => {
  const out = summarize([
    { number: 1, title: 'old', url: 'https://github.com/o/r/pull/1', updatedAt: '2026-01-01T00:00:00Z', author: { login: 'ana' } },
    { number: 2, title: 'new', url: 'https://github.com/o/r/pull/2', updatedAt: '2026-02-01T00:00:00Z', isDraft: true, reviewDecision: 'APPROVED', reviewRequests: [{ login: 'bob' }, { name: 'team-x' }] },
    { number: 'x', url: 'https://github.com/o/r/pull/3' },
    { number: 4, url: 'javascript:alert(1)' },
  ]);
  assert.deepEqual(out.map((p) => p.number), [2, 1]);
  assert.equal(out[0].draft, true);
  assert.equal(out[0].review, 'approved');
  assert.deepEqual(out[0].reviewers, ['bob', 'team-x']);
  assert.equal(out[1].author, 'ana');
});

test('repoDirs: the office folder when it is a repo, else the repos one level inside', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prs-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  assert.deepEqual(repoDirs(repo), [repo]);

  const office = path.join(root, 'office');
  for (const name of ['b', 'a', 'plain', 'node_modules', '.hidden']) fs.mkdirSync(path.join(office, name), { recursive: true });
  for (const name of ['b', 'a', 'node_modules', '.hidden']) fs.mkdirSync(path.join(office, name, '.git'));
  fs.writeFileSync(path.join(office, 'file.txt'), '');
  assert.deepEqual(repoDirs(office), [path.join(office, 'a'), path.join(office, 'b')]);
  assert.deepEqual(repoDirs(path.join(root, 'missing')), []);
});

test('errorKind tells a missing gh and a missing login apart', () => {
  assert.equal(errorKind({ code: 'ENOENT', message: 'spawn gh ENOENT' }), 'noGh');
  assert.equal(errorKind({ message: 'exit 4', stderr: 'To get started with GitHub CLI, please run:  gh auth login' }), 'noAuth');
  assert.equal(errorKind({ message: 'HTTP 502' }), 'failed');
});

function fakeOffices() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prs-'));
  const mk = (...p) => {
    const dir = path.join(root, ...p);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    return dir;
  };
  return { root, app: mk('app'), app2: mk('app-copy'), gitlab: mk('gitlab') };
}

test('collect groups offices that share a repo and skips folders not on GitHub', async () => {
  const { app, app2, gitlab } = fakeOffices();
  const calls = [];
  const gh = async (args, cwd) => {
    calls.push(args[0] + ' ' + args[1]);
    if (args[0] === 'api') return 'me\n';
    if (args[0] === 'repo') {
      if (cwd === gitlab) throw Object.assign(new Error('none of the git remotes point to GitHub'), { kind: 'failed' });
      return JSON.stringify({ nameWithOwner: 'o/app', url: 'https://github.com/o/app' });
    }
    assert.deepEqual(args.slice(0, 3), ['pr', 'list', '-R']);
    return JSON.stringify([{ number: 7, title: 'x', url: 'https://github.com/o/app/pull/7', author: { login: 'me' } }]);
  };
  const repoOf = new Map();
  const res = await collect(
    [
      { cwd: app, name: 'A' },
      { cwd: app2, name: 'B' },
      { cwd: gitlab, name: 'C' },
    ],
    { gh, repoOf },
  );
  assert.equal(res.error, null);
  assert.equal(res.login, 'me');
  assert.equal(res.repos.length, 1);
  assert.deepEqual(res.repos[0].offices, [app, app2]);
  assert.equal(res.repos[0].prs[0].number, 7);
  assert.equal(calls.filter((c) => c === 'pr list').length, 1);
  assert.equal(repoOf.get(gitlab), null);

  // The folder -> repo answers are kept: the next look only lists PRs.
  calls.length = 0;
  await collect([{ cwd: app, name: 'A' }], { gh, repoOf });
  assert.deepEqual(calls, ['api user', 'pr list']);
});

test('collect without gh or without login says so', async () => {
  const { app } = fakeOffices();
  const noGh = async () => {
    throw Object.assign(new Error('ENOENT'), { kind: 'noGh' });
  };
  assert.equal((await collect([{ cwd: app }], { gh: noGh })).error, 'noGh');
  const noAuth = async () => {
    throw Object.assign(new Error('auth'), { kind: 'noAuth' });
  };
  assert.equal((await collect([{ cwd: app }], { gh: noAuth })).error, 'noAuth');
});

test('a repo whose PRs fail to load keeps its error, the others still come', async () => {
  const { app, gitlab } = fakeOffices();
  const gh = async (args, cwd) => {
    if (args[0] === 'api') return 'me';
    if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: cwd === app ? 'o/a' : 'o/b', url: '' });
    if (args[3] === 'o/b') throw Object.assign(new Error('502'), { kind: 'failed' });
    return '[]';
  };
  const res = await collect([{ cwd: app }, { cwd: gitlab }], { gh });
  assert.deepEqual(res.repos.map((r) => [r.repo, r.error]), [['o/a', null], ['o/b', 'failed']]);
});
