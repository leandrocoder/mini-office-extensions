# Tasks

A task board per office. On the left the **Backlog**, with the cards nobody has yet. On the right
one row per person (you and each agent of the office) with **To do**, **In progress**, **Ready to
review** and **Done**.

## The board

- Type in the box at the top and press `Enter` to add a task. The picker next to it says who gets
  it: nobody puts it in the Backlog, a person puts it in their To do.
- Drag a card to another cell or person, or back to the Backlog. Double click renames it, one
  click opens it.
- In an agent's row, **Start task** hands the card to that agent as a request from you. If the
  agent is out of the office, the app starts it first.
- The card follows the work: starting it moves it to In progress, and when the agent finishes it
  goes to Ready to review. You move it to Done. The agent's work only moves a card forward and only
  while it is in that agent's row: a card you put back in To do, in Ready to review or with
  someone else stays where you put it, even if the agent is still working.
- Click a person's name to close or open their row. **Filter by person** shows only the rows you
  pick.
- Each agent's row says what the agent is doing now: working, free, needs you or out of the
  office, the tool it is using and its current task. The card it is on now has a blue border
  ("Working on it now").
- Done shows the last 5 cards of each person; **Show more** opens the rest.
- The card dialog has **Assigned to** and **Status**, to move a card without dragging it, and
  **History**: where the card has been and who moved it (you, an agent, the agent's work, a
  hand-off, Jira or the app).
- **Deleted** on the board lists the cards deleted from it (by you or by an agent), each with
  **Restore**, which brings it back to where it was with its details.

## In the card

- **Details**: a long text in Markdown that goes to the agent with the title.
- **Repeat this task**: runs every x minutes, hours, days or weeks while the card is in an agent's
  row. Recurring and triggered cards don't change cell by themselves.
- **Run when...**: runs when something happens on GitHub (CI fails on your PR, a review is asked,
  an issue is assigned to you). Needs `gh` logged in.
- **Then to**: when the agent finishes, the card goes to the next agent's To do with their last
  answer, up to 4 steps, or to your Ready to review.

## Cards the agents take themselves

An agent working from its own conversation moves its cards with `move_task`: In progress when it
starts one and Ready to review when it finishes. Agents can't mark a card as done: `done` from an
agent puts it in Ready to review, and you move it to Done after checking it. The card it moved to In progress last is the one
it is on now, and its title becomes the agent's current task (the line under its name); it clears
when the card leaves In progress. If the agent leaves more than one card in In progress, the tool
reminds it to move the finished ones on. These cards have no **Start task** button, since the agent
is already on them.

A run that was going when the app closed (an update, a crash) can't be followed anymore: the card
shows **Stopped** instead of working forever.

## Settings (⚙ on the board)

- **Automatic queue**: whoever is in the office and free takes the next card of their To do, top
  to bottom.
- **Jira issues as cards**: the issues of a filter show up on the board. Title and description come
  from Jira and are read-only; moving the card moves the issue.
- **Jira connection**: site, e-mail and API token. The token is encrypted by the system.

## For the agents

Every agent gets these tools in the Mini Office MCP server: `add_task`, `list_tasks`,
`update_task`, `move_task` and `delete_task`. `add_task` takes an optional `assignee` (`me` or an
agent id): without it the card goes to the Backlog. `move_task` takes a `status` (`backlog`, `todo`,
`in_progress`, `review`, `done`) and an optional `assignee`. A task one agent passes to another
with `send_task` shows up in the other's In progress.

## How a card is stored

`column` is `todo` (Backlog), `me` or an agent id (that person's row, with `stage`: `todo`,
`in_progress` or `review`), or `done` (in the row of `doneBy`). See `stages.js`.

Every change of place, every new card, deletion and restore is appended to the office's log
(`log/<hash>.jsonl` in the extension's data folder) with who made it. A deleted card is kept whole
there, details included; that is where **Restore** reads it from. The log keeps about 1 MB per
office.

## Elsewhere in the app

- The office panel: open tasks, done today, a board summary and the points in Employee of the month.
- The palette (⌘P): **Board: office**.
- The search in the top bar finds cards.
- The phone (side menu, **Tasks**): the board by person and status, each card with its progress, and new or
  edited cards. In an agent's chat on the phone, the cards that agent is working on show as
  shortcuts above the message box.

Turning this extension off takes all of this out of the app. The data stays in
`data/extension-data/tasks/` and is back when you turn it on.

## For other extensions

Other extensions can read and change the boards with `ctx.extensions.call('tasks', ...)`:
`boards()`, `board(cwd)`, `card(cwd, id)`, `addCard(cwd, { title, details, column, stage, start })`,
`editCard(cwd, id, { title, details })`, `moveCard(cwd, id, column, stage)`, `startCard(cwd, id)` and
`deleteCard(cwd, id)`. See WRITING-EXTENSIONS.md in this repo.
