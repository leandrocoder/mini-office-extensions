const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openTaskStore, DB_FILE } = require('../tasks/task-db');
const { openBoardStore } = require('../tasks/board-store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mo-tasks-db-'));
const card = (id, extra = {}) => ({ id, title: `Card ${id}`, column: 'todo', ...extra });

test('saves boards per office and reads them back in order', () => {
  const dir = tmp();
  const store = openTaskStore(dir);
  assert.equal(store.kind, 'sqlite');
  store.load();
  store.save('/a', [card('1'), card('2', { column: 'me', stage: 'in_progress' })]);
  store.save('/b', [card('3')]);
  store.close();
  const again = openTaskStore(dir);
  const boards = again.load();
  assert.deepEqual(boards['/a'].map((c) => c.id), ['1', '2']);
  assert.equal(boards['/a'][1].stage, 'in_progress');
  assert.deepEqual(boards['/b'].map((c) => c.id), ['3']);
  again.close();
});

test('save writes only what changed and removes cards that left the board', () => {
  const dir = tmp();
  const store = openTaskStore(dir);
  store.load();
  store.save('/a', [card('1'), card('2'), card('3')]);
  store.save('/a', [card('3'), card('1')]); // 2 deleted, order changed
  store.save('/b', [card('1', { column: 'me' })]); // 1 moved to another office
  store.save('/a', [card('3')]);
  store.close();
  const again = openTaskStore(dir);
  const boards = again.load();
  assert.deepEqual(boards['/a'].map((c) => c.id), ['3']);
  assert.deepEqual(boards['/b'].map((c) => c.column), ['me']);
  again.close();
});

test('an empty board leaves no cards behind', () => {
  const dir = tmp();
  const store = openTaskStore(dir);
  store.load();
  store.save('/a', [card('1')]);
  store.save('/a', []);
  store.close();
  const again = openTaskStore(dir);
  assert.deepEqual(again.load(), {});
  again.close();
});

test('details: write, read, and empty text removes them', () => {
  const store = openTaskStore(tmp());
  store.load();
  assert.equal(store.readDetails('x'), '');
  store.writeDetails('x', 'long text');
  assert.equal(store.readDetails('x'), 'long text');
  store.writeDetails('x', '');
  assert.equal(store.readDetails('x'), '');
  store.close();
});

test('log: newest first, filtered, by card, and per office', () => {
  const store = openTaskStore(tmp());
  store.load();
  for (let i = 1; i <= 5; i++) store.appendLog('/a', { at: `2026-01-0${i}`, action: 'move', card: i % 2 ? 'odd' : 'even', n: i });
  store.appendLog('/b', { action: 'add', card: 'odd', n: 99 });
  assert.deepEqual(store.readLog('/a').map((e) => e.n), [5, 4, 3, 2, 1]);
  assert.deepEqual(store.readLog('/a', () => true, 2).map((e) => e.n), [5, 4]);
  assert.deepEqual(store.readLog('/a', (e) => e.n > 1, 50, 'odd').map((e) => e.n), [5, 3]);
  assert.deepEqual(store.readLog('/b').map((e) => e.n), [99]);
  store.close();
});

test('first open imports the JSON files and moves them to a backup folder', () => {
  const dir = tmp();
  const json = openBoardStore(dir);
  json.save('/a', [card('1', { hasDetails: true }), card('2')]);
  json.save('/b', [card('3')]);
  json.writeDetails('1', 'the details');
  json.appendLog('/a', { action: 'add', card: '1', n: 1 });
  json.appendLog('/a', { action: 'delete', card: 'gone', saved: { card: card('gone') }, n: 2 });
  json.appendLog('/c', { action: 'delete', card: 'x', n: 3 }); // an office with no board left

  const store = openTaskStore(dir, { cwds: () => ['/c'] });
  const boards = store.load();
  assert.equal(store.imported.cards, 3);
  assert.deepEqual(boards['/a'].map((c) => c.id), ['1', '2']);
  assert.equal(store.readDetails('1'), 'the details');
  assert.deepEqual(store.readLog('/a').map((e) => e.n), [2, 1]);
  assert.deepEqual(store.readLog('/c').map((e) => e.n), [3]);
  // The JSON files are kept, out of the way.
  assert.equal(fs.existsSync(path.join(dir, 'boards')), false);
  const backup = fs.readdirSync(dir).find((n) => n.startsWith('json-backup-'));
  assert.ok(backup);
  assert.deepEqual(fs.readdirSync(path.join(dir, backup)).sort(), ['boards', 'details', 'log']);
  store.close();

  // A second open doesnt import again.
  const again = openTaskStore(dir);
  again.load();
  assert.equal(again.imported, null);
  assert.equal(again.load()['/a'].length, 2);
  again.close();
});

test('a broken JSON board goes to corrupt/ on import and the others come in', () => {
  const dir = tmp();
  openBoardStore(dir).save('/a', [card('1')]);
  fs.writeFileSync(path.join(dir, 'boards', 'broken.json'), '{ nope');
  const store = openTaskStore(dir);
  const boards = store.load();
  assert.deepEqual(Object.keys(boards), ['/a']);
  assert.equal(store.problems.length, 1);
  assert.equal(fs.readdirSync(path.join(dir, 'corrupt')).length, 1);
  store.close();
});

test('a failed save changes nothing, and the next save still works', () => {
  const dir = tmp();
  const store = openTaskStore(dir);
  store.load();
  store.save('/a', [card('1')]);
  const bad = card('2');
  bad.self = bad; // JSON.stringify throws in the middle of the transaction
  assert.throws(() => store.save('/a', [card('1', { title: 'Changed' }), bad]));
  store.save('/a', [card('1', { title: 'Again' })]);
  store.close();
  const again = openTaskStore(dir);
  assert.deepEqual(again.load()['/a'].map((c) => c.title), ['Again']);
  again.close();
});

test('apps without node:sqlite keep the JSON files', () => {
  const dir = tmp();
  const store = openTaskStore(dir, { sqlite: null });
  assert.equal(store.kind, 'json');
  store.load();
  store.save('/a', [card('1')]);
  assert.equal(fs.existsSync(path.join(dir, 'boards')), true);
  assert.equal(fs.existsSync(path.join(dir, DB_FILE)), false);
  store.close();
});
