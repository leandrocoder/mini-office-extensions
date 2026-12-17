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

function fakeOffice() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prs-'));
  for (const name of ['app', 'app-copy', 'gitlab']) fs.mkdirSync(path.join(root, name, '.git'), { recursive: true });
  return { root, app: path.join(root, 'app'), copy: path.join(root, 'app-copy'), gitlab: path.join(root, 'gitlab') };
}

test('collect looks only at the office given, groups folders of the same repo, skips non-GitHub ones', async () => {
  const { root, copy, gitlab } = fakeOffice();
  const calls = [];
  const gh = async (args, cwd) => {
    calls.push(args.join(' '));
    if (args[0] === 'api') return 'me\n';
    if (args[0] === 'repo') {
      if (cwd === gitlab) throw Object.assign(new Error('none of the git remotes point to GitHub'), { kind: 'failed' });
      return JSON.stringify({ nameWithOwner: 'o/app', url: 'https://github.com/o/app' });
    }
    return JSON.stringify([{ number: 7, title: 'x', url: 'https://github.com/o/app/pull/7', author: { login: 'me' } }]);
  };
  const repoOf = new Map();
  const res = await collect(root, 'mine', { gh, repoOf });
  assert.equal(res.error, null);
  assert.equal(res.login, 'me');
  assert.equal(res.cwd, root);
  assert.equal(res.filter, 'mine');
  assert.equal(res.repos.length, 1);
  assert.equal(res.repos[0].dirs.length, 2);
  assert.equal(res.repos[0].prs[0].number, 7);
  assert.equal(calls.filter((c) => c.startsWith('pr list')).length, 1);
  assert.equal(repoOf.get(gitlab), null);
  assert.ok(repoOf.has(copy));

  // Login and folder -> repo are kept: the next look only lists PRs.
  calls.length = 0;
  await collect(root, 'mine', { gh, repoOf, login: 'me' });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].startsWith('pr list'));
});

test('each filter is a search on GitHub: mine brings only yours', async () => {
  const { app } = fakeOffice();
  const seen = {};
  for (const filter of ['mine', 'review', 'all', 'bogus']) {
    const gh = async (args) => {
      if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: 'o/a', url: '' });
      seen[filter] = args;
      return '[]';
    };
    await collect(app, filter, { gh, login: 'me' });
  }
  assert.ok(seen.mine.join(' ').includes('--author @me'));
  assert.ok(seen.review.join(' ').includes('--search review-requested:@me'));
  assert.ok(!seen.all.includes('--author') && !seen.all.includes('--search'));
  assert.ok(seen.bogus.join(' ').includes('--author @me')); // unknown filter falls back to mine
});

test('collect without gh or without login says so', async () => {
  const { app } = fakeOffice();
  const noGh = async () => {
    throw Object.assign(new Error('ENOENT'), { kind: 'noGh' });
  };
  assert.equal((await collect(app, 'mine', { gh: noGh })).error, 'noGh');
  const noAuth = async () => {
    throw Object.assign(new Error('auth'), { kind: 'noAuth' });
  };
  assert.equal((await collect(app, 'mine', { gh: noAuth })).error, 'noAuth');
});

test('a repo whose PRs fail to load keeps its error, the others still come', async () => {
  const { root, app } = fakeOffice();
  const gh = async (args, cwd) => {
    if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: cwd === app ? 'o/a' : 'o/b', url: '' });
    if (args[3] === 'o/b') throw Object.assign(new Error('502'), { kind: 'failed' });
    return '[]';
  };
  const res = await collect(root, 'all', { gh, login: 'me' });
  assert.deepEqual(res.repos.map((r) => [r.repo, r.error]), [['o/a', null], ['o/b', 'failed']]);
});
