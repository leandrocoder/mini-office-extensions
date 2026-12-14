const test = require('node:test');
const assert = require('node:assert');
const { cleanWorkflows, createRunner, fillPrompt, resolveAgents, workflowAgents } = require('../workflows/runner');

test('cleanWorkflows drops empty steps, unknown agents and empty workflows', () => {
  const list = cleanWorkflows(
    [
      { id: 'a', name: ' Deploy ', steps: [{ type: 'shell', command: ' npm test ' }, { type: 'shell', command: '  ' }, { type: 'claude', agentId: 'ghost', prompt: 'x' }] },
      { id: 'b', name: 'Empty', steps: [{ type: 'shell', command: '' }] },
      { name: '', steps: [{ type: 'claude', agentId: 'ana', prompt: 'review' }, { type: 'rm', command: 'x' }] },
    ],
    ['ana'],
  );
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { id: 'a', name: 'Deploy', agent: '@current', steps: [{ type: 'shell', command: 'npm test' }] });
  assert.match(list[1].id, /^[0-9a-f]{12}$/);
  assert.equal(list[1].name, 'Workflow 2');
  assert.deepEqual(list[1].steps, [{ type: 'claude', agentId: 'ana', prompt: 'review' }]);
});

test('cleanWorkflows gives repeated ids a new one', () => {
  const step = [{ type: 'shell', command: 'ls' }];
  const list = cleanWorkflows([{ id: 'x', steps: step }, { id: 'x', steps: step }]);
  assert.equal(list[0].id, 'x');
  assert.notEqual(list[1].id, 'x');
});

test('fillPrompt puts the previous output in place of {{output}}', () => {
  assert.equal(fillPrompt('Fix: {{output}}', ' 2 failing \n'), 'Fix: 2 failing');
  assert.equal(fillPrompt('No marker', 'x'), 'No marker');
});

test('runner runs steps in order and passes the output on', async () => {
  const calls = [];
  const states = [];
  const runner = createRunner({
    runShell: async (cwd, command, { env }) => {
      calls.push(['shell', cwd, command, env.MINI_OFFICE_OUTPUT]);
      return { code: 0, output: 'tests: 2 failing' };
    },
    askAgent: async (agentId, prompt) => {
      calls.push(['claude', agentId, prompt]);
      return { output: 'fixed' };
    },
    onChange: (s) => states.push(s.state),
  });
  const wf = { id: 'w', name: 'W', steps: [{ type: 'shell', command: 'npm test' }, { type: 'claude', agentId: 'ana', prompt: 'Fix: {{output}}' }, { type: 'shell', command: 'git status' }] };
  const res = await runner.run('/p', wf);
  assert.equal(res.state, 'done');
  assert.deepEqual(calls, [
    ['shell', '/p', 'npm test', ''],
    ['claude', 'ana', 'Fix: tests: 2 failing'],
    ['shell', '/p', 'git status', 'fixed'],
  ]);
  assert.equal(states.at(-1), 'done');
  const [last] = runner.list('/p');
  assert.deepEqual(last.steps.map((s) => s.state), ['done', 'done', 'done']);
});

test('a failing step stops the workflow and skips the rest', async () => {
  const runner = createRunner({
    runShell: async (cwd, command) => ({ code: command === 'bad' ? 2 : 0, output: command }),
    askAgent: async () => assert.fail('should not run'),
  });
  const res = await runner.run('/p', { id: 'w', name: 'W', steps: [{ type: 'shell', command: 'bad' }, { type: 'claude', agentId: 'a', prompt: 'x' }] });
  assert.equal(res.state, 'failed');
  const [state] = runner.list('/p');
  assert.equal(state.steps[0].code, 2);
  assert.deepEqual(state.steps.map((s) => s.state), ['failed', 'skipped']);
});

test('an agent error fails the step', async () => {
  const runner = createRunner({
    runShell: async () => ({ code: 0, output: '' }),
    askAgent: async () => ({ error: 'waiting', output: 'Ana is waiting' }),
  });
  const res = await runner.run('/p', { id: 'w', name: 'W', steps: [{ type: 'claude', agentId: 'a', prompt: 'x' }] });
  assert.equal(res.state, 'failed');
  assert.equal(runner.list('/p')[0].steps[0].output, 'Ana is waiting');
});

test('cancel stops the running step and refuses a second run meanwhile', async () => {
  const runner = createRunner({
    runShell: (cwd, command, { signal }) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve({ code: 143, output: 'killed' }))),
    askAgent: async () => ({ output: '' }),
  });
  const wf = { id: 'w', name: 'W', steps: [{ type: 'shell', command: 'sleep 100' }, { type: 'shell', command: 'echo' }] };
  const running = runner.run('/p', wf);
  assert.equal(runner.isRunning('/p', 'w'), true);
  assert.deepEqual(await runner.run('/p', wf), { error: 'running' });
  assert.equal(runner.cancel('/p', 'w'), true);
  assert.deepEqual(await running, { state: 'cancelled' });
  assert.deepEqual(runner.list('/p')[0].steps.map((s) => s.state), ['cancelled', 'skipped']);
  assert.equal(runner.cancel('/p', 'w'), false);
});

test('forget drops the last run of deleted workflows', async () => {
  const runner = createRunner({ runShell: async () => ({ code: 0, output: '' }), askAgent: async () => ({}) });
  await runner.run('/p', { id: 'a', name: 'A', steps: [{ type: 'shell', command: 'x' }] });
  await runner.run('/p', { id: 'b', name: 'B', steps: [{ type: 'shell', command: 'x' }] });
  runner.forget('/p', ['b']);
  assert.deepEqual(runner.list('/p').map((s) => s.id), ['b']);
});

test('cleanWorkflows keeps the workflow agent and @workflow steps', () => {
  const [wf, other] = cleanWorkflows(
    [
      { agent: 'ana', steps: [{ type: 'claude', prompt: 'a' }, { type: 'claude', agentId: 'bia', prompt: 'b' }] },
      { agent: 'ghost', steps: [{ type: 'claude', agentId: '@workflow', prompt: 'c' }] },
    ],
    ['ana', 'bia'],
  );
  assert.equal(wf.agent, 'ana');
  assert.deepEqual(wf.steps.map((s) => s.agentId), ['@workflow', 'bia']);
  assert.equal(other.agent, '@current'); // unknown agent falls back to current
});

test('resolveAgents fills current and workflow agents', () => {
  const wf = { id: 'w', name: 'W', agent: '@current', steps: [{ type: 'shell', command: 'x' }, { type: 'claude', agentId: '@workflow', prompt: 'p' }, { type: 'claude', agentId: 'bia', prompt: 'q' }] };
  const { wf: run } = resolveAgents(wf, 'ana');
  assert.equal(run.runAs, 'ana');
  assert.deepEqual(run.steps.map((s) => s.agentId), [undefined, 'ana', 'bia']);
  assert.deepEqual(resolveAgents(wf, null), { error: 'noCurrent' });
  // A fixed agent ignores where it was started from; shell-only needs nobody.
  assert.equal(resolveAgents({ ...wf, agent: 'bia' }, null).wf.steps[1].agentId, 'bia');
  assert.ok(resolveAgents({ id: 's', name: 'S', agent: '@current', steps: [{ type: 'shell', command: 'x' }] }, null).wf);
  assert.deepEqual(workflowAgents(wf), ['@current', 'bia']);
  assert.deepEqual(workflowAgents({ ...wf, agent: 'bia' }), ['bia']);
});

// ---------- Schedule ----------

const { cleanSchedule, nextRun } = require('../workflows/schedule');

test('cleanSchedule keeps valid schedules and drops broken ones', () => {
  const now = new Date(2026, 2, 10, 12, 0).getTime();
  assert.deepEqual(cleanSchedule({ kind: 'daily', time: '09:30' }), { kind: 'daily', time: '09:30' });
  assert.equal(cleanSchedule({ kind: 'daily', time: '25:00' }), null);
  assert.deepEqual(cleanSchedule({ kind: 'weekly', days: [5, 1, 1, 9], time: '18:00' }), { kind: 'weekly', days: [1, 5], time: '18:00' });
  assert.equal(cleanSchedule({ kind: 'weekly', days: [], time: '18:00' }), null);
  assert.deepEqual(cleanSchedule({ kind: 'interval', every: '15', unit: 'minutes' }, null, now), { kind: 'interval', every: 15, unit: 'minutes', since: new Date(now).toISOString() });
  assert.equal(cleanSchedule({ kind: 'interval', every: 0, unit: 'minutes' }), null);
  assert.equal(cleanSchedule({ kind: 'interval', every: 2, unit: 'days' }), null);
  assert.equal(cleanSchedule(null), null);
});

test('an interval that did not change keeps its grid', () => {
  const prev = { kind: 'interval', every: 2, unit: 'hours', since: '2026-03-01T10:15:00.000Z' };
  assert.equal(cleanSchedule({ kind: 'interval', every: 2, unit: 'hours' }, prev).since, prev.since);
  assert.notEqual(cleanSchedule({ kind: 'interval', every: 3, unit: 'hours' }, prev).since, prev.since);
});

test('nextRun of an interval skips what was missed and keeps the minute', () => {
  const sc = { kind: 'interval', every: 2, unit: 'hours', since: '2026-03-09T01:15:00.000Z' };
  assert.equal(new Date(nextRun(sc, Date.parse('2026-03-10T12:00:00Z'))).toISOString(), '2026-03-10T13:15:00.000Z');
  assert.equal(new Date(nextRun(sc, Date.parse('2026-03-10T13:15:00Z'))).toISOString(), '2026-03-10T15:15:00.000Z');
});

test('nextRun of a daily schedule is today if still ahead, else tomorrow', () => {
  const now = new Date(2026, 2, 10, 8, 0).getTime();
  assert.equal(nextRun({ kind: 'daily', time: '09:00' }, now), new Date(2026, 2, 10, 9, 0).getTime());
  assert.equal(nextRun({ kind: 'daily', time: '07:00' }, now), new Date(2026, 2, 11, 7, 0).getTime());
  assert.equal(nextRun({ kind: 'daily', time: '08:00' }, now), new Date(2026, 2, 11, 8, 0).getTime());
});

test('nextRun of a weekly schedule picks the next chosen weekday', () => {
  const tue = new Date(2026, 2, 10, 20, 0); // Tuesday
  assert.equal(tue.getDay(), 2);
  const sc = { kind: 'weekly', days: [1, 5], time: '09:00' }; // Mon, Fri
  assert.equal(nextRun(sc, tue.getTime()), new Date(2026, 2, 13, 9, 0).getTime());
  const fri = new Date(2026, 2, 13, 10, 0).getTime();
  assert.equal(nextRun(sc, fri), new Date(2026, 2, 16, 9, 0).getTime());
  assert.equal(nextRun({ kind: 'weekly', days: [2], time: '21:00' }, tue.getTime()), new Date(2026, 2, 10, 21, 0).getTime());
});

test('cleanWorkflows keeps a schedule only when nobody needs to be open', () => {
  const daily = { kind: 'daily', time: '09:00' };
  const list = cleanWorkflows(
    [
      { id: 'a', schedule: daily, steps: [{ type: 'shell', command: 'npm test' }] },
      { id: 'b', schedule: daily, steps: [{ type: 'claude', prompt: 'review' }] },
      { id: 'c', agent: 'ana', schedule: daily, steps: [{ type: 'claude', prompt: 'review' }] },
      { id: 'd', schedule: { kind: 'weekly', days: [], time: '09:00' }, steps: [{ type: 'shell', command: 'ls' }] },
    ],
    ['ana'],
  );
  assert.deepEqual(list.map((w) => w.schedule || null), [daily, null, daily, null]);
});

test('main runs a scheduled workflow when it is due, as its agent, and plans the next one', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 2, 10, 8, 59, 50).getTime() });
  const store = {
    workflows: {
      '/office': [
        { id: 'w', name: 'Morning', agent: 'ana', schedule: { kind: 'daily', time: '09:00' }, steps: [{ type: 'claude', agentId: '@workflow', prompt: 'standup' }] },
        { id: 'm', name: 'Manual', agent: '@current', steps: [{ type: 'shell', command: 'ls' }] },
      ],
    },
  };
  const handlers = {};
  const sent = [];
  const asked = [];
  let awake = null;
  const ctx = {
    storage: { get: (k, d) => store[k] ?? d, set: (k, v) => (store[k] = v) },
    shell: { run: async () => ({ code: 0, output: '' }) },
    agents: { ask: async (id, prompt) => (asked.push([id, prompt]), { output: 'ok' }), list: () => [{ id: 'ana' }] },
    offices: { get: () => ({ name: 'Office' }) },
    power: { keepAwake: (on) => (awake = on) },
    send: (ch, data) => sent.push([ch, data]),
    notify: () => {},
    t: (k) => k,
    log: () => {},
    handle: (name, fn) => (handlers[name] = fn),
    on: () => {},
    onDispose: (fn) => (handlers.dispose = fn),
  };
  require('../workflows/main').activate(ctx);
  assert.equal(awake, true);
  assert.deepEqual(handlers.next('/office'), { w: new Date(2026, 2, 10, 9, 0).getTime() });
  t.mock.timers.tick(15000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, [['ana', 'standup']]);
  assert.equal(sent.find(([ch, s]) => ch === 'state' && s.state === 'running')[1].by, 'schedule');
  assert.deepEqual(handlers.next('/office'), { w: new Date(2026, 2, 11, 9, 0).getTime() });
  // Turning the schedule off forgets it.
  handlers.save('/office', store.workflows['/office'].map(({ schedule, ...w }) => w));
  assert.deepEqual(handlers.next('/office'), {});
  assert.equal(awake, false);
  handlers.dispose();
});

const { cleanInputs, readInputs, fillCommand } = require('../workflows/runner');

test('cleanInputs makes names from labels and drops broken or repeated fields', () => {
  const inputs = cleanInputs([
    { label: 'Link da PR ou Slack', required: true },
    { label: 'Notes', type: 'long', default: ' none ' },
    { label: 'Again', name: 'link_da_pr_ou_slack' },
    { label: 'Reserved', name: 'output' },
    { label: '', name: 'empty' },
    { label: 'Odd type', type: 'html' },
  ]);
  assert.deepStrictEqual(inputs, [
    { name: 'link_da_pr_ou_slack', label: 'Link da PR ou Slack', type: 'text', required: true },
    { name: 'notes', label: 'Notes', type: 'long', required: false, default: 'none' },
    { name: 'odd_type', label: 'Odd type', type: 'text', required: false },
  ]);
});

test('readInputs uses defaults and refuses an empty required field', () => {
  const wf = { inputs: [{ name: 'pr', label: 'PR', required: true }, { name: 'notes', label: 'Notes', default: 'none' }] };
  assert.deepStrictEqual(readInputs(wf, { pr: ' https://x/pull/1 ' }), { values: { pr: 'https://x/pull/1', notes: 'none' } });
  assert.deepStrictEqual(readInputs(wf, { pr: '  ' }), { error: 'missingInput', input: 'pr' });
  assert.deepStrictEqual(readInputs({}, null), { values: {} });
});

test('fillCommand puts a quoted variable in the command, never the value', () => {
  assert.strictEqual(fillCommand('gh pr view {{pr}}', { pr: '$(rm -rf ~)' }, 'darwin'), 'gh pr view "$MINI_OFFICE_INPUT_PR"');
  assert.strictEqual(fillCommand('echo {{pr}}', { pr: 'x' }, 'win32'), 'echo "%MINI_OFFICE_INPUT_PR%"');
});

test('a run fills the form values in requests and commands', async () => {
  const calls = [];
  const runner = createRunner({
    platform: 'linux',
    runShell: async (cwd, command, { env }) => {
      calls.push({ command, value: env.MINI_OFFICE_INPUT_PR });
      return { code: 0, output: 'diff' };
    },
    askAgent: async (agentId, prompt) => {
      calls.push({ prompt });
      return { output: 'ok' };
    },
  });
  const wf = {
    id: 'w',
    name: 'Review',
    steps: [
      { type: 'shell', command: 'gh pr diff {{pr}}' },
      { type: 'claude', agentId: 'a', prompt: 'Review {{pr}}: {{output}}' },
    ],
  };
  const res = await runner.run('/x', wf, { inputs: { pr: 'https://x/pull/1' } });
  assert.strictEqual(res.state, 'done');
  assert.deepStrictEqual(calls, [
    { command: 'gh pr diff "$MINI_OFFICE_INPUT_PR"', value: 'https://x/pull/1' },
    { prompt: 'Review https://x/pull/1: diff' },
  ]);
  assert.deepStrictEqual(runner.list('/x')[0].inputs, { pr: 'https://x/pull/1' });
});

test('cleanWorkflows drops the schedule when the form needs someone to fill it', () => {
  const base = { name: 'w', agent: 'a', steps: [{ type: 'shell', command: 'x' }], schedule: { kind: 'daily', time: '09:00' } };
  const [needs] = cleanWorkflows([{ ...base, inputs: [{ label: 'PR', required: true }] }], ['a']);
  assert.strictEqual(needs.schedule, undefined);
  const [ok] = cleanWorkflows([{ ...base, inputs: [{ label: 'PR', required: true, default: 'main' }] }], ['a']);
  assert.ok(ok.schedule);
});
