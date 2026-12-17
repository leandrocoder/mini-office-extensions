# Notes

A list of notes per office. Each note has an owner: you or an agent.

## The screen

- The offices are on the side bar, with how many notes each has.
- **+ New note** creates a note of yours. The first line is the title.
- A note opens rendered: headings, tables, lists, task lists, code, quotes and links. Links open in
  the browser.
- **Edit** (or a double click on the note) shows the Markdown in the editor; **View** or Esc goes
  back. A new, empty note opens in the editor.
- `⌘F` (Ctrl+F) finds and replaces. On a rendered note it switches to the editor first. Esc closes
  the search, one more goes back to the rendered note.
- The checkboxes of task lists can be clicked on the rendered note, and the `[ ]` / `[x]` in the
  text changes with them.
- The editor is the same as the Code extension's: line numbers, folding, several cursors and VS Code's
  find box. Long lines wrap.
- `⌘S` or **Save** saves; nothing saves by itself. A dot marks the notes with unsaved text, which
  stays while the app is open, and **Discard** goes back to the saved text. Agents and the phone see
  only what you saved. If the note changed meanwhile, saving asks first. A new note left empty goes
  away.
- A line break in the text is a line break in the rendered note.
- The round buttons above the list filter by author.
- **Owner** changes who the note belongs to.

## For the agents

Every agent gets two tools in the Mini Office MCP server:

- `read_notes`: reads the notes of its office, or of another office by folder.
- `edit_notes`: creates a note, or changes one (replace, append, or empty text to delete).

At the bottom of the side bar you pick what they can touch: only the notes they wrote, all notes of
their office, or also the notes of other offices. They only touch notes of others when you ask.

## Elsewhere in the app

- The office panel shows the latest notes.
- The agent's `⋯` menu has **Notes…**, with only that agent's notes.
- The palette (⌘P): **Notes: office**.
- An office with notes stays in the side list even without agents.
- The phone (side menu, **Notes**): the list with a search, each note shown as Markdown, and the
  editor, with **Save**.

Turning this extension off takes all of this out of the app. The notes stay in
`data/extension-data/notes/` and are back when you turn it on.

## For other extensions

Other extensions can read and write notes with `ctx.extensions.call('notes', ...)`: `notes(cwd)` and
`setNote(cwd, id, text, { author })`. See WRITING-EXTENSIONS.md in this repo.
