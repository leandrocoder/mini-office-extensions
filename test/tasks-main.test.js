// The Tasks extension's main part with a fake app: runs, agents moving cards, the log, restore.
const test = require('node:test');
const { mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { activate } = require('../tasks/main');

const CWD = '/work/office';

function fakeApp({ dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-main-')), agents = [{ id: 'a1', name: 'Ana', cwd: CWD }, { id: 'b2', name: 'Bia', cwd: CWD }] } = {}) {
  const deliveries = [];
  const handlers = {};
  const tools = {};
  const listeners = {};
  const disposers = [];
  const storage = {};
  const ctx = {
    id: 'tasks',
    dataDir,
    t: (key, vars) => `${key}${vars ? JSON.stringify(vars) : ''}`,
    storage: { get: (k) => storage[k], set: (k, v) => (storage[k] = v) },
    agents: {
      list: (cwd) => agents.filter((a) => !cwd || a.cwd === cwd),
      get: (id) => agents.find((a) => a.id === id) || null,
      state: () => ({ running: true, ready: true, free: true }),
      setTask: () => {},
      deliver: async (id, message) => {
        deliveries.push({ id, message });
        return { error: null };
      },
      onDelegate: () => {},
      lastReply: () => '',
    },
    offices: { get: () => ({ name: 'Office' }), list: () => [{ cwd: CWD }] },
    me: () => ({ name: 'Leo' }),
    send: () => {},
    on: (name, fn) => (listeners[name] = fn),
    handle: (name, fn) => (handlers[name] = fn),
    mcp: { tool: (def) => (tools[def.name] = def) },
    search: { provide: () => {}, fold: (s) => s, snippet: (s) => s },
    notify: () => {},
    power: { keepAwake: () => {} },
    toolEnv: async () => ({}),
    secrets: { available: () => false },
    onDispose: (fn) => disposers.push(fn),
  };
  activate(ctx);
  const call = (name, ...args) => handlers[name](...args);
  const tool = (name, caller, args) => tools[name].run({ id: caller, name: caller, cwd: CWD }, args);
  const run = (agentId, cardId, state) => listeners.run({ owner: 'tasks', agentId, meta: { cwd: CWD, cardId }, state });
  const card = (id) => call('list', CWD).find((c) => c.id === id);
  const stop = () => disposers.forEach((fn) => fn());
  return { call, tool, run, card, stop, dataDir, agents, deliveries };
}

const add = (app, title, column = 'todo', stage) => app.call('add', CWD, title, { column, stage }).find((c) => c.title === title);

test('an agent run moves its card forward only, and only in its own row', async () => {
  const app = fakeApp();
  try {
    const c = add(app, 'Fix login', 'a1');
    await app.call('start', CWD, c.id);
    assert.equal(app.card(c.id).stage, 'in_progress'); // queued
    app.run('a1', c.id, 'running');
    assert.equal(app.card(c.id).stage, 'in_progress');

    // You put it back in To do while the agent still works: the next events dont pull it back.
    app.call('move', CWD, c.id, 'a1', undefined, { stage: 'todo' });
    app.run('a1', c.id, 'running');
    app.run('a1', c.id, 'waiting');
    assert.equal(app.card(c.id).stage, 'todo');

    // Moved to Bia: the run of Ana ending doesnt move it.
    const d = add(app, 'Write docs', 'a1');
    await app.call('start', CWD, d.id);
    app.call('move', CWD, d.id, 'b2', undefined, { stage: 'in_progress' });
    app.run('a1', d.id, 'review');
    assert.equal(app.card(d.id).column, 'b2');
    assert.equal(app.card(d.id).stage, 'in_progress');

    // Ready to review by hand, then the run goes on: it stays in Ready to review.
    const e = add(app, 'Deploy', 'a1');
    await app.call('start', CWD, e.id);
    app.call('move', CWD, e.id, 'a1', undefined, { stage: 'review' });
    app.run('a1', e.id, 'running');
    assert.equal(app.card(e.id).stage, 'review');

    // The reply ends (the agent waits for a job, or only noted the task): it stays In progress
    // until the agent or you move it to Ready to review.
    const f = add(app, 'Tests', 'a1');
    await app.call('start', CWD, f.id);
    app.run('a1', f.id, 'running');
    app.run('a1', f.id, 'review');
    assert.equal(app.card(f.id).stage, 'in_progress');
    app.tool('move_task', 'a1', { card_id: f.id, status: 'review' });
    assert.equal(app.card(f.id).stage, 'review');
  } finally {
    app.stop();
  }
});

test('agents cant mark a card as done: it goes to Ready to review', () => {
  const app = fakeApp();
  try {
    const c = add(app, 'Refactor', 'a1');
    const reply = app.tool('move_task', 'a1', { card_id: c.id, status: 'done' });
    assert.match(reply, /Ready to review/);
    assert.equal(app.card(c.id).column, 'a1');
    assert.equal(app.card(c.id).stage, 'review');
    // You can.
    app.call('move', CWD, c.id, 'done', undefined, { doneBy: 'a1' });
    assert.equal(app.card(c.id).column, 'done');
    // A card already in Done moved by an agent to done again stays there.
    app.tool('move_task', 'a1', { card_id: c.id, status: 'done' });
    assert.equal(app.card(c.id).column, 'done');
  } finally {
    app.stop();
  }
});

test('every move is logged with who made it, and a deleted card comes back with its details', async () => {
  const app = fakeApp();
  try {
    const c = app.call('add', CWD, 'Invoice', { column: 'a1', details: 'All the context' }).find((x) => x.title === 'Invoice');
    app.tool('move_task', 'a1', { card_id: c.id, status: 'in_progress' });
    app.call('move', CWD, c.id, 'b2', undefined, { stage: 'todo' });
    const history = app.call('history', CWD, c.id);
    assert.deepEqual(
      history.map((e) => [e.action, e.by, e.to?.column, e.to?.stage]),
      [
        ['move', 'you', 'b2', 'todo'],
        ['move', 'a1', 'a1', 'in_progress'],
        ['add', 'you', 'a1', 'todo'],
      ],
    );

    app.tool('delete_task', 'b2', { card_id: c.id });
    assert.equal(app.card(c.id), undefined);
    const deleted = app.call('deleted', CWD);
    assert.deepEqual(deleted.map((d) => [d.id, d.by]), [[c.id, 'b2']]);
    app.call('restore', CWD, c.id);
    const back = app.card(c.id);
    assert.equal(back.column, 'b2');
    assert.equal(back.stage, 'todo');
    assert.equal(app.call('details', CWD, c.id), 'All the context');
    assert.deepEqual(app.call('deleted', CWD), []);
    assert.equal(app.call('history', CWD, c.id)[0].action, 'restore');
  } finally {
    app.stop();
  }
});

test('opening with an agent that is gone: its cards go to the Backlog, with a line in the log', () => {
  const first = fakeApp();
  const c = add(first, 'Orphan', 'b2');
  first.stop();
  const app = fakeApp({ dataDir: first.dataDir, agents: [{ id: 'a1', name: 'Ana', cwd: CWD }] });
  try {
    assert.equal(app.card(c.id).column, 'todo');
    const [last] = app.call('history', CWD, c.id);
    assert.deepEqual([last.action, last.by, last.why, last.from.column], ['move', 'app', 'agentGone', 'b2']);
  } finally {
    app.stop();
  }
});

test('cards and settings left from the old Jira integration become plain', () => {
  const first = fakeApp();
  const c = add(first, 'PROJ-1 Old issue', 'a1');
  first.stop();
  const file = fs.readdirSync(path.join(first.dataDir, 'boards'))[0];
  const board = JSON.parse(fs.readFileSync(path.join(first.dataDir, 'boards', file)));
  board.cards[0].jira = { id: '1', key: 'PROJ-1', url: 'https://x.atlassian.net/browse/PROJ-1' };
  fs.writeFileSync(path.join(first.dataDir, 'boards', file), JSON.stringify(board));
  fs.writeFileSync(path.join(first.dataDir, 'jira.json'), '{}');
  const app = fakeApp({ dataDir: first.dataDir });
  try {
    assert.equal(app.card(c.id).jira, undefined);
    assert.equal(fs.existsSync(path.join(first.dataDir, 'jira.json')), false);
    app.call('rename', CWD, c.id, 'Renamed');
    assert.equal(app.card(c.id).title, 'Renamed');
  } finally {
    app.stop();
  }
});

test('the automatic queue waits until nothing of the agent is In progress', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const app = fakeApp();
  const flush = () => new Promise((r) => setImmediate(r));
  try {
    app.call('setOfficeSettings', CWD, { autoQueue: true });
    const a = add(app, 'First', 'a1');
    const b = add(app, 'Second', 'a1');
    mock.timers.tick(15000);
    await flush();
    assert.deepEqual(app.deliveries.map((d) => d.message), ['First']);
    app.run('a1', a.id, 'running');
    app.run('a1', a.id, 'review'); // the reply ended, the card is still In progress
    mock.timers.tick(15000);
    await flush();
    assert.equal(app.deliveries.length, 1);
    assert.equal(app.card(a.id).stage, 'in_progress');
    app.tool('move_task', 'a1', { card_id: a.id, status: 'review' });
    mock.timers.tick(15000);
    await flush();
    assert.deepEqual(app.deliveries.map((d) => d.message), ['First', 'Second']);
    assert.equal(app.card(b.id).stage, 'in_progress');
  } finally {
    app.stop();
    mock.timers.reset();
  }
});
