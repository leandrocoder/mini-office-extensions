const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const checklists = require('../checklists/main');

const ANA = { id: 'a1', name: 'Ana', cwd: '/w' };
const CAIO = { id: 'c1', name: 'Caio', cwd: '/other' };

function start(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-checklists-'))) {
  const handlers = new Map();
  const tools = new Map();
  const events = {};
  const sent = [];
  checklists.activate({
    dataDir: dir,
    handle: (name, fn) => handlers.set(name, fn),
    on: (name, fn) => (events[name] = fn),
    send: (channel, payload) => sent.push([channel, payload]),
    me: () => ({ name: 'Leo' }),
    agents: { get: (id) => [ANA, CAIO].find((a) => a.id === id) || null },
    mcp: { tool: (def) => tools.set(def.name, def) },
  });
  return {
    dir,
    tools,
    events,
    sent,
    call: (name, caller, args) => tools.get(name).run(caller, args),
    ui: (name, ...args) => handlers.get(name)(...args),
    lists: (cwd) => handlers.get('state')()[cwd] || [],
  };
}

test('an agent creates a checklist, the window hears about it and it survives a restart', () => {
  const app = start();
  const out = app.call('create_checklist', ANA, { title: 'Release', items: ['- [ ] Run tests', '2. Tag', '[x] Changelog'] });
  const [list] = app.lists('/w');
  assert.deepEqual(list.items.map((i) => [i.text, i.done]), [['Run tests', false], ['Tag', false], ['Changelog', true]]);
  assert.equal(list.author, 'a1');
  assert.match(out, new RegExp(list.id));
  assert.deepEqual(app.sent.map(([c]) => c), ['changed', 'created']);
  assert.deepEqual(start(app.dir).lists('/w'), [list]);
});

test('update_checklist applies everything together', () => {
  const app = start();
  app.call('create_checklist', ANA, { title: 'T', items: ['a', 'b', 'c'] });
  const [list] = app.lists('/w');
  const [a, b, c] = list.items.map((i) => i.id);
  app.call('update_checklist', ANA, { checklist_id: list.id, title: 'T2', check: [a], edit: [{ id: b, text: 'B' }], remove: [c], add: ['d'] });
  const [now] = app.lists('/w');
  assert.equal(now.title, 'T2');
  assert.deepEqual(now.items.map((i) => [i.text, i.done, i.doneBy]), [['a', true, 'a1'], ['B', false, undefined], ['d', false, undefined]]);
});

test('update_checklist with a wrong id, an empty text or too many items changes nothing', () => {
  const app = start();
  app.call('create_checklist', ANA, { title: 'T', items: ['a'] });
  const [list] = app.lists('/w');
  const before = JSON.stringify(list);
  const a = list.items[0].id;
  const update = (args) => () => app.call('update_checklist', ANA, { checklist_id: list.id, ...args });
  assert.throws(update({ check: [a, 'nope'] }), /"nope"/);
  assert.throws(update({ check: [a], edit: [{ id: a, text: ' ' }] }), /empty/);
  assert.throws(update({ title: 'X', add: Array(500).fill('x') }), /500/);
  assert.throws(update({}), /Nothing to change/);
  assert.equal(JSON.stringify(app.lists('/w')[0]), before);
});

test('an agent reaches only the checklists of its office', () => {
  const app = start();
  app.call('create_checklist', ANA, { title: 'Private', items: ['a'] });
  const { id } = app.lists('/w')[0];
  assert.doesNotMatch(app.call('read_checklists', CAIO, {}), /Private/);
  for (const name of ['read_checklists', 'update_checklist', 'delete_checklist']) assert.throws(() => app.call(name, CAIO, { checklist_id: id, title: 'x' }), /No checklist/);
  assert.equal(app.lists('/w').length, 1);
});

test('create_checklist needs a title and items; only reading is readOnly', () => {
  const app = start();
  assert.throws(() => app.call('create_checklist', ANA, { title: ' ', items: ['a'] }), /title/);
  assert.throws(() => app.call('create_checklist', ANA, { title: 'T', items: ['', ' '] }), /item/);
  assert.equal(app.lists('/w').length, 0);
  assert.deepEqual([...app.tools.values()].filter((t) => t.readOnly).map((t) => t.name), ['read_checklists']);
});

test('the window checks, adds, edits, moves, removes and unchecks items', () => {
  const app = start();
  const { id } = app.ui('create', '/w', '');
  app.ui('add', '/w', id, '- a\n- b\n\n- c');
  const ids = Object.fromEntries(app.lists('/w')[0].items.map((i) => [i.text, i.id]));
  const texts = () => app.lists('/w')[0].items.map((i) => i.text).join('');
  app.ui('move', '/w', id, ids.c, ids.a);
  assert.equal(texts(), 'cab');
  app.ui('move', '/w', id, ids.c);
  assert.equal(texts(), 'abc');
  app.ui('check', '/w', id, ids.a, true);
  assert.equal(app.lists('/w')[0].items[0].doneBy, 'me');
  app.ui('uncheckAll', '/w', id);
  assert.ok(app.lists('/w')[0].items.every((i) => !i.done && !i.doneBy));
  app.ui('edit', '/w', id, ids.b, 'B');
  app.ui('edit', '/w', id, ids.c, '  ');
  app.ui('remove', '/w', id, ids.a);
  assert.equal(texts(), 'B');
  assert.equal(app.ui('check', '/w', id, 'gone', true), null);
  assert.equal(app.ui('delete', '/w', id), true);
  assert.deepEqual(fs.readdirSync(path.join(app.dir, 'checklists')), []);
});

test('the checklists follow an office that moved; a broken file is put aside', () => {
  const app = start();
  app.call('create_checklist', ANA, { title: 'T', items: ['a'] });
  app.events.officeRelinked('/w', '/new');
  assert.equal(app.lists('/w').length, 0);
  assert.equal(app.lists('/new').length, 1);
  fs.writeFileSync(path.join(app.dir, 'checklists', 'bad.json'), '{oops');
  const again = start(app.dir);
  assert.equal(again.lists('/new').length, 1);
  assert.equal(fs.readdirSync(path.join(app.dir, 'corrupt')).length, 1);
});
