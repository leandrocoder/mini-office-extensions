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
  if (card.run || card.startedAt) return 'in_progress';
  return 'todo';
}

// Whose row the card is in: 'me', an agent id, or null for the Backlog.
function ownerOf(card) {
  if (card.column === 'todo') return null;
  if (card.column === 'done') return card.doneBy || 'me';
  return card.column;
}

// The stage a run of agentId puts the card in, or null for no change. A delivered card goes from
// To do to In progress, only while it is in that agent's row. The end of the agent's reply does
// not move it: an agent also stops to wait for a job in the background or just to say it noted a
// new task, so only the agent (move_task) or you put a card in Ready to review. Recurring and
// triggered cards run again and again, so they stay where you put them.
const BUSY = new Set(['queued', 'running', 'waiting']);
function stageForRun(card, state, agentId) {
  if (!isOwnerColumn(card.column) || card.column === 'me' || card.recurrence || card.trigger) return null;
  if (agentId && card.column !== agentId) return null;
  if (BUSY.has(state)) return statusOf(card) === 'todo' ? 'in_progress' : null;
  return null;
}

module.exports = { STAGES, STATUSES, isOwnerColumn, statusOf, ownerOf, stageForRun };
