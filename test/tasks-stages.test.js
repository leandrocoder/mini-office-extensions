const test = require('node:test');
const assert = require('node:assert');
const { statusOf, ownerOf, stageForRun, isOwnerColumn } = require('../tasks/stages');

test('status: Backlog, Done and the cell in a row', () => {
  assert.equal(statusOf({ column: 'todo' }), 'backlog');
  assert.equal(statusOf({ column: 'done', doneBy: 'a1' }), 'done');
  assert.equal(statusOf({ column: 'a1', stage: 'review' }), 'review');
  assert.equal(statusOf({ column: 'me' }), 'todo');
});

test('status of a card saved before stages: from its run', () => {
  assert.equal(statusOf({ column: 'a1', run: { state: 'running' } }), 'in_progress');
  assert.equal(statusOf({ column: 'a1', run: { state: 'review' } }), 'review');
  assert.equal(statusOf({ column: 'a1', startedAt: 'x' }), 'in_progress');
  assert.equal(statusOf({ column: 'a1', stage: 'nonsense' }), 'todo');
});

test('owner: nobody in the Backlog, who did it in Done (you when unknown)', () => {
  assert.equal(ownerOf({ column: 'todo' }), null);
  assert.equal(ownerOf({ column: 'a1' }), 'a1');
  assert.equal(ownerOf({ column: 'done', doneBy: 'a1' }), 'a1');
  assert.equal(ownerOf({ column: 'done' }), 'me');
  assert.equal(isOwnerColumn('me'), true);
  assert.equal(isOwnerColumn('done'), false);
});

test('a run moves the card to In progress, then Ready to review', () => {
  const card = { column: 'a1', stage: 'todo' };
  assert.equal(stageForRun(card, 'queued'), 'in_progress');
  assert.equal(stageForRun(card, 'waiting'), 'in_progress');
  assert.equal(stageForRun(card, 'review'), 'review');
  assert.equal(stageForRun(card, 'stopped'), null);
  assert.equal(stageForRun({ column: 'a1', recurrence: {} }, 'review'), null);
  assert.equal(stageForRun({ column: 'todo' }, 'running'), null);
});
