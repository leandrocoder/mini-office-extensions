// Where a card sits on the board. The board has a Backlog (cards nobody has yet) and one row per
// person (you and each agent of the office) with four cells: To do, In progress, Ready to review
// and Done.
//
// On disk a card keeps `column` as before, so other extensions keep reading it the same way:
//   'todo'   Backlog (nobody has it)
//   'me' / an agent id: that person's row, and `stage` says the cell ('todo', 'in_progress', 'review')
//   'done'   Done, in the row of `doneBy` (yours when nobody is set)
// Cards saved before stages existed have no `stage`: it comes from their run.

const STAGES = ['todo', 'in_progress', 'review'];
const STATUSES = ['backlog', ...STAGES, 'done'];

const isOwnerColumn = (column) => !!column && column !== 'todo' && column !== 'done';

// The cell of a card in its row, or 'backlog' / 'done'.
function statusOf(card) {
  if (!isOwnerColumn(card.column)) return card.column === 'done' ? 'done' : 'backlog';
  if (STAGES.includes(card.stage)) return card.stage;
  const run = card.run?.state;
  if (run === 'review') return 'review';
  if (run || card.startedAt) return 'in_progress';
  return 'todo';
}

// Whose row the card is in: 'me', an agent id, or null for the Backlog.
function ownerOf(card) {
  if (card.column === 'todo') return null;
  if (card.column === 'done') return card.doneBy || 'me';
  return card.column;
}

// The stage a run puts the card in. Recurring and triggered cards run again and again, so they
// stay where you put them. Anything else (stopped, failed): no change.
function stageForRun(card, state) {
  if (!isOwnerColumn(card.column) || card.recurrence || card.trigger) return null;
  if (state === 'queued' || state === 'running' || state === 'waiting') return 'in_progress';
  if (state === 'review') return 'review';
  return null;
}

module.exports = { STAGES, STATUSES, isOwnerColumn, statusOf, ownerOf, stageForRun };
