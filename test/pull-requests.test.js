const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collect, summarize, checksState, repoDirs, errorKind, prFiles, isRepoName } = require('../pull-requests/prs');

const pr = (number, more = {}) => ({ number, title: `pr ${number}`, url: `https://github.com/o/app/pull/${number}`, repository: { nameWithOwner: 'o/app' }, updatedAt: '2026-01-01T00:00:00Z', ...more });
const answer = (data) => JSON.stringify({ data: { review: { nodes: [] }, mine: { nodes: [] }, mentions: { nodes: [] }, ...data } });

test('checks in one word', () => {
  assert.deepEqual([undefined, 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED', 'SUCCESS'].map(checksState), ['none', 'fail', 'fail', 'pending', 'pending', 'pass']);
});

test('summarize: each PR once with every reason, the ones asking your review first', () => {
  const both = pr(1);
  const out = summarize({
    review: { nodes: [both] },
    mine: { nodes: [pr(2, { updatedAt: '2026-02-01T00:00:00Z', isDraft: true, reviewDecision: 'APPROVED', author: { login: 'me' } }), pr(3, { updatedAt: '2026-03-01T00:00:00Z' })] },
    mentions: { nodes: [both, null, {}, pr(4, { url: 'javascript:alert(1)' })] },
  });
  assert.deepEqual([...out.keys()], ['o/app']);
  const prs = out.get('o/app');
  assert.deepEqual(prs.map((p) => p.number), [1, 3, 2]);
  assert.deepEqual(prs[0].reasons, ['review', 'mentions']);
  assert.equal(prs[2].draft, true);
  assert.equal(prs[2].review, 'approved');
  assert.equal(prs[2].author, 'me');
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

const notGitHub = () => Object.assign(new Error('none of the git remotes configured for this repository point to a known GitHub host'), { kind: 'failed' });
const repoAnswer = (name) => JSON.stringify({ nameWithOwner: name, url: `https://github.com/${name}` });

test('collect brings only the repos with PRs about you, with every folder of each', async () => {
  const { root, app, copy, gitlab } = fakeOffice();
  const quiet = path.join(root, 'quiet');
  fs.mkdirSync(path.join(quiet, '.git'), { recursive: true });
  const calls = [];
  const gh = async (args, cwd) => {
    calls.push(args.join(' '));
    if (args[0] === 'api') return answer({ mine: { nodes: [pr(7)] }, review: { nodes: [pr(8, { repository: { nameWithOwner: 'o/elsewhere' } })] } });
    if (cwd === gitlab) throw notGitHub();
    return repoAnswer(cwd === quiet ? 'o/quiet' : 'o/app');
  };
  const repoOf = new Map();
  const res = await collect(root, { gh, repoOf });
  assert.equal(res.error, null);
  assert.deepEqual(res.unread, []);
  assert.deepEqual(res.repos.map((r) => [r.repo, r.dirs, r.prs.map((p) => p.number)]), [['o/app', [app, copy], [7]]]);
  assert.equal(repoOf.get(gitlab), null);
  const search = calls.find((c) => c.startsWith('api graphql'));
  for (const part of ['author:@me', 'review-requested:@me', 'mentions:@me', 'repo:o/app', 'repo:o/quiet', 'is:open']) assert.ok(search.includes(part), part);

  // Folder -> repo is kept: the next look is one call.
  calls.length = 0;
  await collect(root, { gh, repoOf });
  assert.equal(calls.length, 1);
});

test('a folder gh could not answer about is not taken as out of GitHub', async () => {
  const { root, app } = fakeOffice();
  const repoOf = new Map();
  const gh = async (args, cwd) => {
    if (args[0] === 'api') return answer({ mine: { nodes: [pr(7)] } });
    if (cwd === app) return repoAnswer('o/app');
    throw Object.assign(new Error('HTTP 502'), { kind: 'failed' });
  };
  const res = await collect(root, { gh, repoOf });
  assert.equal(res.error, null);
  assert.equal(res.unread.length, 2);
  assert.equal(res.repos.length, 1);
  assert.equal(repoOf.size, 1);
  assert.equal((await collect(root, { gh: async () => Promise.reject(Object.assign(new Error('x'), { kind: 'failed' })) })).error, 'failed');
});

test('collect without gh, without login or without an answer says so; a partial answer is used', async () => {
  const { app } = fakeOffice();
  const failing = (err) => async (args) => (args[0] === 'repo' && err.kind === 'failed' ? repoAnswer('o/app') : Promise.reject(err));
  for (const kind of ['noGh', 'noAuth', 'failed']) assert.equal((await collect(app, { gh: failing(Object.assign(new Error('x'), { kind })) })).error, kind);
  const partial = Object.assign(new Error('SAML'), { kind: 'failed', stdout: answer({ review: null, mine: { nodes: [pr(7), null] } }) });
  const res = await collect(app, { gh: failing(partial) });
  assert.equal(res.error, null);
  assert.equal(res.repos[0].prs.length, 1);
});

test('the files of a PR', async () => {
  const gh = async () =>
    JSON.stringify([
      { filename: 'a.js', status: 'modified', additions: 1, deletions: 2, patch: '@@ -1 +1 @@' },
      { filename: 'b.png', status: 'removed' },
      { filename: 'd.js', previous_filename: 'c.js', status: 'renamed', additions: 0, deletions: 0 },
    ]);
  const files = await prFiles(gh, 'o/app', 7);
  assert.deepEqual(files.map((f) => [f.path, f.from, f.status, f.patch]), [['a.js', undefined, 'modified', '@@ -1 +1 @@'], ['b.png', undefined, 'deleted', null], ['d.js', 'c.js', 'renamed', null]]);
});

test('repo names that go in an address', () => {
  for (const ok of ['o/app', 'my-org/a.b_c', 'o/.github']) assert.ok(isRepoName(ok), ok);
  for (const bad of ['o', 'o/..', '../x', 'o/a/b', 'o/a?x', '-/ ', null]) assert.ok(!isRepoName(bad), String(bad));
});
