const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// phone.js registers with the phone page's MiniOfficePhone.
let def = null;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../workflows/phone.js'), 'utf8'), { MiniOfficePhone: { extension: (d) => (def = d) } });

const AGENT = { id: 'a1', cwd: '/w' };
const shell = { type: 'shell', command: 'npm test' };
const LIST = [
  { id: 'w1', name: 'Tests', agent: '@current', steps: [shell, shell] },
  { id: 'w2', name: 'Review', agent: '@current', inputs: [{ name: 'link', label: 'Link', required: true }], steps: [{ type: 'claude', agentId: '@workflow', prompt: '{{link}}' }] },
];

function phone(runs = []) {
  const calls = [];
  const went = [];
  const ext = {
    office: '/w',
    t: (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
    timeAgo: () => 'now',
    agent: () => null,
    toast: () => {},
    errorText: String,
    go: (view, params) => went.push([view, { ...params }]),
    call: async (name, ...args) => {
      calls.push([name, ...args]);
      return { list: LIST, runs, run: { ok: true }, cancel: true }[name];
    },
  };
  return { ext, calls, went };
}

test('an action runs the workflow as the agent of the chat', async () => {
  const { ext, calls } = phone();
  const [tests] = await def.agentActions(ext, AGENT);
  assert.strictEqual(tests.label, '▶ Tests'); // what a Remote from before 1.6.0 shows
  assert.strictEqual(tests.status, null);
  await tests.onclick();
  assert.deepStrictEqual(calls.at(-1), ['run', '/w', 'w1', 'a1', null]);
});

test('one with a form opens it instead of running', async () => {
  const { ext, calls, went } = phone();
  const review = (await def.agentActions(ext, AGENT))[1];
  await review.onclick();
  assert.deepStrictEqual(went, [['workflow', { id: 'w2', agentId: 'a1' }]]);
  assert.ok(!calls.some(([name]) => name === 'run'));
});

test('a run shows its step, only on the chat of who runs it, and can be stopped', async () => {
  const run = { id: 'w1', runAs: 'a1', state: 'running', current: 1, startedAt: 1, steps: [{ state: 'done' }, { state: 'running' }] };
  const { ext, calls } = phone([run]);
  const [mine] = await def.agentActions(ext, AGENT);
  assert.deepStrictEqual({ ...mine.status }, { state: 'running', text: 'phone.stepOf {"n":2,"total":2}', here: true });
  const [other] = await def.agentActions(ext, { id: 'a2', cwd: '/w' });
  assert.strictEqual(other.status.here, false);
  await mine.stop();
  assert.deepStrictEqual(calls.at(-1), ['cancel', '/w', 'w1']);
});

test('the summary is hot only while something runs', async () => {
  assert.strictEqual(await def.summary(phone().ext), 'phone.sumMany {"n":2}');
  assert.strictEqual((await def.summary(phone([{ id: 'w1', state: 'running', steps: [] }]).ext)).hot, true);
});
