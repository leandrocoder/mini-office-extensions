const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../draw/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'draw-'));
const scene = (n) => JSON.stringify({ type: 'excalidraw', version: 2, elements: Array.from({ length: n }, (_, i) => ({ id: String(i) })) });

test('several drawings per office, kept after reopening', () => {
  const dir = tmp();
  const store = openStore(dir);
  const a = store.create('/a', '  First \n one ');
  const b = store.create('/a', 'Second', scene(1));
  store.create('/b', 'Other');
  assert.equal(a.name, 'First one');
  assert.equal(store.list('/a').length, 2);
  store.save(a.id, scene(3));

  const again = openStore(dir);
  assert.deepEqual(new Set(again.list('/a').map((d) => d.id)), new Set([a.id, b.id]));
  assert.equal(JSON.parse(again.read(a.id)).elements.length, 3);
  assert.equal(JSON.parse(again.read(b.id)).elements.length, 1);
});

test('the last changed comes first', () => {
  let clock = 1000;
  const store = openStore(tmp(), { now: () => new Date((clock += 1000)) });
  const a = store.create('/a', 'A');
  const b = store.create('/a', 'B');
  assert.deepEqual(store.list('/a').map((d) => d.id), [b.id, a.id]);
  store.save(a.id, scene(1));
  assert.deepEqual(store.list('/a').map((d) => d.id), [a.id, b.id]);
});

test('refuses what is not a drawing, and ids that are not its own', () => {
  const dir = tmp();
  const store = openStore(dir);
  const a = store.create('/a', 'A', scene(2));
  assert.equal(store.save(a.id, '{"type":"excalidraw"}'), null);
  assert.equal(store.save(a.id, 'half a fi'), null);
  assert.equal(JSON.parse(store.read(a.id)).elements.length, 2);
  assert.equal(store.create('/a', 'x', '[]'), null);
  assert.equal(store.read('../../settings'), null);
  assert.equal(store.setThumb(a.id, 'https://example.com/x.png'), null);
  assert.equal(store.rename(a.id, '   ').name, 'A');
});

test('a deleted drawing can come back', () => {
  const dir = tmp();
  const store = openStore(dir);
  const a = store.create('/a', 'A', scene(2));
  store.remove(a.id);
  assert.equal(store.list('/a').length, 0);
  assert.equal(openStore(dir).list('/a').length, 0);
  assert.equal(store.restore(a.id).name, 'A');
  assert.equal(JSON.parse(store.read(a.id)).elements.length, 2);
  assert.equal(store.restore(a.id), null);
});

test('the trash is emptied after 30 days', () => {
  const dir = tmp();
  const store = openStore(dir);
  const a = store.create('/a', 'A');
  store.remove(a.id);
  openStore(dir, { now: () => new Date(Date.now() + 29 * 86400000) });
  assert.equal(fs.readdirSync(path.join(dir, 'trash')).length, 2);
  openStore(dir, { now: () => new Date(Date.now() + 31 * 86400000) });
  assert.equal(fs.readdirSync(path.join(dir, 'trash')).length, 0);
});

test('duplicating copies the drawing; moving the office takes them along', () => {
  const store = openStore(tmp());
  const a = store.create('/a', 'A', scene(2));
  const copy = store.duplicate(a.id, 'A (copy)');
  store.save(a.id, scene(5));
  assert.equal(JSON.parse(store.read(copy.id)).elements.length, 2);
  assert.equal(store.moveOffice('/a', '/new'), true);
  assert.equal(store.list('/a').length, 0);
  assert.equal(store.list('/new').length, 2);
});
