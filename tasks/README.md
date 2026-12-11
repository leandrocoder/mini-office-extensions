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
- The card follows the work: starting it moves it to In progress. It goes to Ready to review when
  the agent moves it there (`move_task`) or you do, and you move it to Done. The end of the
  agent's reply doesn't move it: an agent also stops to wait for a test running in the background,
  or only to say it noted a new task. The card then shows **Answered**. The agent's work only moves
  a card from To do to In progress, and only while it is in that agent's row.
- Click a person's name to close or open their row. **Filter by person** shows only the rows you
  pick.
- Each agent's row says what the agent is doing now: working, free, needs you or out of the
  office, the tool it is using and its current task. The card it is on now has a blue border
  ("Working on it now").
- Done shows the last 5 cards of each person; **Show more** opens the rest.
- The card dialog has **Assigned to** and **Status**, to move a card without dragging it, and
  **History**: where the card has been and who moved it (you, an agent, the agent's work, a
  hand-off or the app).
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

- **Automatic queue**: whoever is in the office and free, with nothing in In progress, takes the
  next card of their To do, top to bottom.

## For the agents

Every agent gets these tools in the Mini Office MCP server: `add_task`, `list_tasks`,
`update_task`, `move_task` and `delete_task`. `add_task` takes an optional `assignee` (`me` or an
agent id): without it the card goes to the Backlog. `move_task` takes a `status` (`backlog`, `todo`,
`in_progress`, `review`, `done`) and an optional `assignee`. A task one agent passes to another
with `send_task` shows up in the other's In progress.

## How a card is stored

`column` is `todo` (Backlog), `me` or an agent id (that person's row, with `stage`: `todo`,
`in_progress` or `review`), or `done` (in the row of `doneBy`). See `stages.js`.

Every change of place, every new card, deletion and restore goes to the office's log with who made
it. A deleted card is kept whole there, details included; that is where **Restore** reads it from.
The log keeps the last 5000 entries per office.

## Where the data is

`data/extension-data/tasks/tasks.db`, a SQLite database (`task-db.js`):

| Table | What |
|---|---|
| `cards` | One row per card: `id`, `cwd` (office), `position`, `title`, `column_id`, and the whole card as JSON in `data` |
| `details` | The long text of a card (`card_id`, `text`) |
| `log` | The office's log, one row per entry (`cwd`, `at`, `action`, `card`, and the entry as JSON) |
| `meta` | Schema version and when the JSON files were imported |

A change only writes the cards that changed, in one transaction, so a crash leaves the board as it
was before or after, never half of it. Any SQLite tool opens it, for example
`sqlite3 tasks.db "select title, column_id from cards"`. Close the app before changing it by hand:
the extension keeps the boards in memory and its next save wins.

The first open with this version imports the old JSON files (`boards/`, `details/`, `log/`) in one
transaction and moves them to `json-backup-<date>/`, never deleting them. Apps without `node:sqlite`
(Electron before 35) keep using the JSON files (`board-store.js`).

## Elsewhere in the app

- The office panel: open tasks, done today, a board summary and the points in Employee of the month.
- The palette (⌘P): **Board: office**.
- The search in the top bar finds cards.
- The phone (side menu, **Tasks**), built like the Trello and Jira apps:
  - a row of avatars on top filters the board: everyone, the Backlog, you, or one agent, each with
    how many open cards they have;
  - the statuses (To do, In progress, Ready to review, Done) are lanes side by side: swipe between
    them or tap the tabs with the counts;
  - a card shows a status stripe, who has it, what the agent is doing, and how long ago it moved;
  - **⋯** or a long press on a card opens a sheet to change its status, give it to someone, start it,
    or delete it;
  - **+ Add a card** at the end of a lane adds a card right there (Enter adds and keeps the box open);
  - a card's screen has its status and its assignee as buttons on top, then its progress and details.

  In an agent's chat on the phone, the cards that agent is working on show as shortcuts above the
  message box.

Turning this extension off takes all of this out of the app. The data stays in
`data/extension-data/tasks/` and is back when you turn it on.

## For other extensions

Other extensions can read and change the boards with `ctx.extensions.call('tasks', ...)`:
`boards()`, `board(cwd)`, `card(cwd, id)`, `addCard(cwd, { title, details, column, stage, start })`,
`editCard(cwd, id, { title, details })`, `moveCard(cwd, id, column, stage)`, `startCard(cwd, id)` and
`deleteCard(cwd, id)`. See WRITING-EXTENSIONS.md in this repo.
