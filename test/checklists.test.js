const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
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

test('an agent makes items with descriptions in groups, and changes them', () => {
  const app = start();
  const out = app.call('create_checklist', ANA, {
    title: 'Trip',
    items: ['Passport', { text: '[x] Shirts', description: ' Five\r\nor six ', group: 'Clothes' }, { text: 'Tent', group: 'Camping' }, { text: 'Socks', group: 'clothes' }],
  });
  const now = () => app.lists('/w')[0];
  const { id, groups, items } = now();
  const [clothes, camping] = groups;
  assert.deepEqual(groups.map((g) => g.title), ['Clothes', 'Camping']);
  assert.deepEqual(items.map((i) => [i.text, i.desc, i.group, i.done]), [
    ['Passport', undefined, undefined, false],
    ['Shirts', 'Five\nor six', clothes.id, true],
    ['Tent', undefined, camping.id, false],
    ['Socks', undefined, clothes.id, false],
  ]);
  assert.match(out, new RegExp(`Passport\n## group ${clothes.id}: Clothes\n.*Shirts.*\n    Five\n    or six\n.*Socks\n## group ${camping.id}: Camping\n.*Tent`));
  assert.deepEqual(start(app.dir).lists('/w'), [now()]);

  const update = (args) => app.call('update_checklist', ANA, { checklist_id: id, ...args });
  update({
    edit: [{ id: items[0].id, description: 'In the drawer', group: 'Documents' }, { id: items[1].id, description: '', group: '' }],
    rename_groups: [{ id: clothes.id, title: 'Clothing' }],
    remove_groups: [camping.id],
    add: [{ text: 'Hat', group: clothes.id }],
  });
  const names = Object.fromEntries(now().groups.map((g) => [g.id, g.title]));
  assert.deepEqual(Object.values(names), ['Clothing', 'Documents']);
  assert.deepEqual(now().items.map((i) => [i.text, i.desc, names[i.group]]), [
    ['Passport', 'In the drawer', 'Documents'],
    ['Shirts', undefined, undefined],
    ['Tent', undefined, undefined],
    ['Socks', undefined, 'Clothing'],
    ['Hat', undefined, 'Clothing'],
  ]);

  const before = JSON.stringify(now());
  assert.throws(() => update({ check: [items[0].id], remove_groups: ['nope'] }), /"nope"/);
  assert.throws(() => update({ rename_groups: [{ id: clothes.id, title: 'X' }], add: Array.from({ length: 50 }, (_, i) => ({ text: 'a', group: `g${i}` })) }), /50 groups/);
  assert.equal(JSON.stringify(now()), before);
});

test('the window makes, moves, renames and removes groups, and describes items', () => {
  const app = start();
  const { id } = app.ui('create', '/w', '');
  const now = () => app.lists('/w')[0];
  const first = app.ui('addGroup', '/w', id, 'One').groups[0].id;
  const second = app.ui('addGroup', '/w', id, '').groups[1].id;
  app.ui('add', '/w', id, 'a\nb', first);
  app.ui('add', '/w', id, 'c');
  const [a, b, c] = now().items.map((i) => i.id);
  const shape = () => now().items.map((i) => [i.text, i.group]);
  assert.deepEqual(shape(), [['a', first], ['b', first], ['c', undefined]]);
  app.ui('move', '/w', id, c, b, first);
  app.ui('move', '/w', id, a, undefined, second);
  assert.deepEqual(shape(), [['c', first], ['b', first], ['a', second]]);
  assert.equal(app.ui('move', '/w', id, a, undefined, 'gone'), null);
  assert.equal(app.ui('add', '/w', id, 'x', 'gone'), null);
  app.ui('edit', '/w', id, a, 'A', 'line 1\nline 2');
  app.ui('edit', '/w', id, a, 'AA');
  assert.deepEqual([now().items[2].text, now().items[2].desc], ['AA', 'line 1\nline 2']);
  app.ui('renameGroup', '/w', id, second, 'Two');
  app.ui('moveGroup', '/w', id, second, first);
  assert.deepEqual(now().groups.map((g) => g.title), ['Two', 'One']);
  app.ui('collapseGroup', '/w', id, second, true);
  assert.deepEqual(start(app.dir).lists('/w')[0].groups.map((g) => !!g.collapsed), [true, false]);
  app.ui('collapseGroup', '/w', id, second, false);
  assert.ok(now().groups.every((g) => !g.collapsed));
  app.ui('removeGroup', '/w', id, first);
  assert.deepEqual(shape(), [['c', undefined], ['b', undefined], ['AA', second]]);
});

test('a checklist from before the groups loads, and an item of a missing group is out of any', () => {
  const app = start();
  fs.mkdirSync(path.join(app.dir, 'checklists'), { recursive: true });
  const items = [{ id: 'i1', text: 'a', done: false }, { id: 'i2', text: 'b', done: false, group: 'gone' }];
  fs.writeFileSync(path.join(app.dir, 'checklists', 'old.json'), JSON.stringify({ cwd: '/w', lists: [{ id: 'l1', title: 'Old', items }] }));
  const [list] = start(app.dir).lists('/w');
  assert.deepEqual(list.groups, []);
  assert.deepEqual(list.items.map((i) => i.group), [undefined, undefined]);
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

test('phone: reads one office, and the summary counts what is left to check', async () => {
  const app = start();
  app.call('create_checklist', ANA, { title: 'T', items: ['a', '[x] b', 'c'] });
  app.call('create_checklist', CAIO, { title: 'Other office', items: ['d'] });
  assert.deepEqual(app.ui('lists', '/w').map((l) => l.title), ['T']);
  assert.deepEqual(app.ui('lists', '/nowhere'), []);

  let def = null;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../checklists/phone.js'), 'utf8'), { MiniOfficePhone: { extension: (d) => (def = d) } });
  const ext = (office) => ({ office, call: async (name, ...args) => app.ui(name, ...args), t: (key, vars) => `${key} ${vars.n}` });
  assert.equal(await def.summary(ext('/w')), 'phone.sumMany 2');
  assert.equal(await def.summary(ext('/other')), 'phone.sumOne 1');
  assert.equal(await def.summary(ext('/nowhere')), '');
});
