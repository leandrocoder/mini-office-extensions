# Checklists

Checklists per office, made by you or by an agent, that stay open beside the conversation.

## Beside the conversation

- **☑** next to the agent's name opens the checklist on the right of the conversation, and closes it.
  It shows how many items are checked.
- Drag the edge of the panel to change its width. The panel stays open when you go to another
  employee, and shows the checklists of that employee's office.
- The menu on top picks the checklist; **+** creates one.

The panel needs a Mini Office version that has it. On older ones, **☑** opens the screen.

## Using a checklist

- Click an item to check it. Point at it to edit its text and description (✎), remove (×) or drag it (⠿, or the arrow keys on it).
- Type at the bottom and press Enter to add an item. Pasting a list adds one item per line, and lines
  with `[x]` come in checked.
- The description shows under the item, for the details: how to do it, a link, what to look at. Enter
  saves and Shift+Enter makes a new line.
- **+ New group** at the end splits the checklist into groups, each with a title, its own count and its
  own field to add items. Drag an item to another group, or a group by its ⠿ to change the order (or
  use the arrow keys on it). Removing a group keeps its items, out of any group, at the top.
- **▾** before a group's title collapses it, and **▸** opens it again. It stays that way until you change
  it, and its count keeps showing. An item dropped on a collapsed group goes to its end.
- **⟲** unchecks everything, to use the same checklist again.
- Everything saves by itself.

The icon on the activity bar opens the screen, with all the checklists of the office on the left. The
palette (⌘P) opens each checklist too.

## On the phone

With [Remote](../remote/), the checklists of the office are on the phone too: tap an item to check it, **✎** to
change its text, description or group, or to remove it, and the field under the items to add one.
**+** creates a checklist, with one item per line. **⋯** has the title, the groups, uncheck all and
delete. Changing the order of items and groups is only on the computer.

## For the agents

Ask an employee for a checklist ("make a checklist for the release"). When it is ready, the open
panel goes to it; with the panel closed, a message offers to open it. The tools, always for the
agent's own office:

- `read_checklists`: the checklists, with the groups, the descriptions, what is checked and by whom.
- `create_checklist`: a title and the items, each with an optional description and group.
- `update_checklist`: checks, unchecks, adds, edits and removes items, moves them between groups, renames
  and removes groups, or changes the title.
- `delete_checklist`: deletes one, only when you ask.

The checklists are in `data/extension-data/checklists/`, one file per office. Turning the extension
off keeps them.
