# Writing a Mini Office extension

An extension is a folder with an `extension.json`. Mini Office loads it at startup, and you can
install, turn on/off, reload and uninstall it from **Extensions** (the icon on the activity bar, at the
left edge of the window, that turns the side bar into the list of extensions) without rebuilding or
restarting the app. Extensions run with the same access as the app (Node in the main process), so
only install ones you trust.

Clicking an extension in that list shows its `README.md` on the details page (headings, lists,
code, quotes, links, bold and italic), so write one.

Where they live:

- `<data>/extensions/<id>/`: every installed extension, wherever it came from. The app comes with
  none of its own: it downloads the official ones from
  [mini-office-extensions](https://github.com/leandrocoder/mini-office-extensions) the first time it
  opens and keeps them up to date.
- **Install from a git repo** (in the Extensions list header) takes `owner/repo`, a git URL or a
  local folder, and a **Branch** (a branch or tag; empty means the repo's default branch, and
  `#branch` at the end of the repo still works). It clones the repo and lists the extensions it
  finds, see [Publishing](#publishing).
- **Install from folder…** copies a folder there, skipping `node_modules` and `.git`.

An installed extension replaces one with the same id, so you can copy an official extension, edit it
and install it from a folder. The app does not update an extension that did not come from its repo.

While developing, edit the files in `<data>/extensions/<id>/` (**Show folder** opens it) and click
**Reload**. That restarts the main part and loads the window part again.

`workflows/` in this repo is a complete example.

## Publishing

Put the extension in a git repo. Two layouts work:

- One extension: `extension.json` at the root of the repo.
- Several: one folder per extension, each with its `extension.json` (`<name>/extension.json`, or
  `extensions/<name>/extension.json`). Folders starting with `.` are skipped. This repo is one of
  these.

People install it with **Install from a git repo** and pick which ones they want. An extension can
live on its own branch (for example a repo whose `main` is an app and whose `mini-office` branch is
the extension): people type that branch in the **Branch** field. The details page of an extension
that came from a repo has a **Branch** picker with the repo's branches, to move it to another branch
or tag; updates then come from that one. An official extension moved off the default branch stops
updating by itself and shows the **Update** button like any other repo. The app remembers
where each one came from and checks the repo when it opens and every few hours. When an extension's
folder changed, the official ones update by themselves and the others show an **Update** button
(the app never installs code from a third-party repo without a click). Private repos work with the
git login the person already has.

## Files

```
my-ext/
  extension.json
  main.js          optional, main process
  renderer.js      optional, window
  style.css        optional, window
  phone.js         optional, the extension's screen on the phone
  phone.css        optional, phone
  locales/en.json  optional, texts (en is the fallback; add pt-BR.json, es.json...)
  package.json     optional, npm packages for main.js
```

### npm packages

`main.js` can use npm packages. List them in `dependencies` of a `package.json` next to
`extension.json`:

```json
{ "name": "my-ext", "private": true, "dependencies": { "qrcode": "^1.5.4" } }
```

Before `main.js` starts, the app runs `npm install --omit=dev --ignore-scripts` in the extension's own
folder (`npm ci` when there is a `package-lock.json`), with the npm of the computer. The packages go
to the extension's `node_modules`, nothing is shared with the app or with other extensions, and the
app is not rebuilt. They install again only when `package.json` or the lock changes. Installing from
a repo or a folder skips `node_modules`, so they always install on the person's computer.

Notes:

- Only `dependencies` install, not `devDependencies` (keep your test tools there).
- Install scripts of packages never run (`--ignore-scripts`), so packages that compile native code
  on install do not work. Plain JavaScript packages do.
- When npm is not installed or the install fails, the extension does not start and the error shows on
  its page in **Extensions**. **Reload** tries again.
- The window part (`renderer.js`) runs in the page and cannot `require` packages. Bundle what it needs
  into a file of the extension, or ask `main.js` with `invoke`.

`extension.json`:

```json
{
  "id": "my-ext",
  "name": { "en": "My extension", "pt-BR": "Minha extensão" },
  "description": "What it does, shown in the Extensions list.",
  "version": "1.0.0",
  "author": "You",
  "main": "main.js",
  "renderer": "renderer.js",
  "style": "style.css",
  "phone": "phone.js",
  "phoneStyle": "phone.css",
  "icon": "icon.svg",
  "bar": "activity"
}
```

`id` uses lowercase letters, numbers and `-`. `name` and `description` can be a string or one
text per language. Files listed must exist inside the folder. `icon` is the extension's icon on the
activity bar: an image in the folder (`.svg`, `.png`, `.jpg`, `.gif`, `.webp`; about 24×24, light
strokes on transparent look best on the dark bar) or a short text such as an emoji.
`bar` is where the extension's icons (its screen's icon and its `buttons.add` buttons) go:
`"activity"`, the bar on the left (the default), or `"top"`, the top bar of the window, to the
right of the search. It is only the starting point: the user can move them on the extension's
details page (**Icons on**). Use `"top"` for a few quick actions that dont need a screen, like
[Open project](open-project/). Older apps ignore it and keep everything on the left.

## Main part (`main.js`)

```js
module.exports = {
  activate(ctx) {
    ctx.handle('hello', (name) => ctx.t('hello', { name }));
  },
  deactivate() {}, // optional
};
```

`ctx` has:

- `id`, `dir`, `dataDir`, `appVersion`, `lang()`
- `t(key, vars)`: text from `locales/` in the app's language. `{name}` is replaced by `vars.name`.
- `handle(channel, fn)`: answers `ext.invoke(channel, ...args)` from the window. `fn` can be async.
- `send(channel, payload)`: event to the window (`ext.on(channel, cb)`). The user can have more than one
  window open: each runs your `renderer.js`, and all of them get the event.
- `storage.get(key, fallback)`, `storage.set(key, value)`, `storage.keys()`: JSON saved in
  `<data>/extension-data/<id>/storage.json`. `set(key, null)` removes the key.
- `agents.list(cwd?)`, `agents.get(id)`: `{ id, name, cwd, running, provider, task }` (`task`: the current task, newer apps).
- `agents.ask(agentId, prompt, { signal })`: sends the prompt to the agent as a request from you
  (starts it if it is out) and resolves when it finishes with `{ output }` (its last message) or
  `{ error, output }` (`noAgent`, `busy`, `waiting`, `stopped`, `cancelled`, `folderMissing`,
  `notReady`, `left`). Aborting the signal stops waiting; the agent keeps working.
- `offices.list()`, `offices.get(cwd)`, `offices.open(cwd)` (goes to that office): `{ cwd, name, description }`.
- `shell.run(cwd, command, { env, signal, timeoutMs })`: runs the command with the login shell in
  `cwd` and resolves `{ code, output }` (stdout and stderr together). Aborting the signal kills it
  and everything it started. Default timeout is 30 minutes.
- `agents.deliver(agentId, message, { meta })`: hands a request to the agent (starts it if it is
  out) and resolves `{ error }` (null when delivered). The run is followed: the `run` event below
  tells each state, with the `meta` you passed.
- `agents.state(id)`: `{ running, ready, leaving, free }`. `free` is true when the app can hand it
  something (no request going, no question for you open, nothing being typed in its terminal).
- `agents.lastReply(id)`: the agent's last answer in its conversation.
- `agents.get(id).task`: the label under the agent's name (`{ text }` or null), what the agent says
  it is doing now (up to 20 characters). Only the agent writes it, with the `set_current_task`
  tool; older apps had `agents.setTask`, which is gone.
- `agents.onDelegate(fn)`: an agent passed a task to another with `send_task`. `fn({ sender,
  target, task })` returns a `meta` to follow that run (it shows up in `run` events) or null.
- `me()`: `{ name }` of the person using the app.
- `mcp.tool({ name, description, inputSchema, run(caller, args), visible?, readOnly? })`: a tool the agents
  get in the Mini Office MCP server. `caller` is `{ id, name, cwd, profession }` of the agent; return
  the text of the answer, or throw an `Error` with the message the agent should see. `description`
  can also be a function `(caller) => text`, for a text that changes per agent. `visible(caller)`
  returning `false` hides the tool from that agent (e.g. only the one whose profession is
  coordination); it is checked again on every call. `readOnly: true`: the tool changes and sends
  nothing, so Claude Code agents use it without asking for approval (older apps ignore it and ask).
- `agents.artifactsDir(id)` (the agent's folder for the pages it makes, created on demand),
  `agents.artifactsRoot()`, `agents.uploadsDir(id)` (files sent from the phone) and
  `agents.claudeSessionFiles(id)` (the `.jsonl` of its Claude Code sessions).
- `pages.resolve(input, cwd)`, `pages.allow(file)` (returns the `artifact://` URL the window can
  show in a frame), `pages.watch(key, file, fn)`, `pages.unwatch(key)`, `pages.fromUrl(url)`: local
  HTML pages shown in the window (the Artifacts extension uses them).
- `shell.reveal(file)` shows a file in its folder; `shell.openPath(file)` opens it with the default app.
- `search.provide((query, limit) => hits)`: results for the history search in the top bar. A hit
  is `{ icon, title, meta, snippet, at, ...anything }`; clicking it calls the window's
  `search.onOpen`. `search.fold(text)` and `search.snippet(text, query)` help matching.
- `remote.handle(name, fn)`, `remote.broadcast(topic, payload)`: calls the extension's phone
  screen makes (`ext.call(name, ...args)` there) and events for it (`ext.on(topic, fn)` there).
  A phone call looks here first and then at `handle`, so a phone screen can use the window's
  handlers as they are. `send` reaches the phone too. See [Phone screen](#phone-screen-phonejs).
- `remote.serve({ clients(), broadcast(event, data) })`, `remote.request(method, path, body)`,
  `remote.avatarScript()`: for the extension that carries the phone connection (Remote). `serve`
  tells the app how to reach the connected phones (it returns a function that stops it; one
  extension at a time), `request` runs one of the app's phone API routes (`GET /api/state`,
  `POST /api/agents/<id>/message`...) and resolves `{ status, data }`, and `avatarScript` is the
  pixel avatar script the phone page draws with.
- `power.keepAwake(on)`: keeps the computer awake while true (only with "Keep the computer awake"
  on in Settings).
- `secrets.available()`, `secrets.encrypt(text)`, `secrets.decrypt(b64)`: text encrypted by the
  system (Keychain on macOS), for tokens kept on disk.
- `toolEnv()`: resolves the environment command line tools need (PATH with `gh`, `git`...).
- `notify(title, body)`: system notification, only when the window is not in front.
- `on(event, fn)`: app events:
  - `officeRelinked (from, to)`: an office folder moved.
  - `agentRemoved ({ id, cwd })`: an agent left the app.
  - `run ({ owner, agentId, meta, state, tokens, lastMessage })`: a run from `agents.deliver` or
    `onDelegate` changed. `owner` is the extension id (check it is yours). `state` is `running`,
    `waiting` (an approval or a question for you), `review` (finished), `stopped` (the session
    ended first) or `failed` (it did not arrive).
  - `alert ({ agentId, title, body, kind })`: the app would warn you about an agent (an approval, a
    question or a reply; `kind` says which) and its window is not in front. Remote pushes it to the
    phones.
- `onDispose(fn)`: runs when the extension is turned off, reloaded or uninstalled.
- `log(...args)`: `console.log` with the extension id.

### Controlling the agents

The same things the phone can do, from `main.js`. They return `{ ok }` or `{ error }`, and `null`
when there is no agent with that id.

- `agents.start(id, { resume })`: opens the agent (`resume: true` continues its last conversation).
- `agents.stop(id)`: ends it.
- `agents.answer(id, allow)`: answers the permission request it shows. Resolves to an error text or
  `null`.
- `agents.choose(id, n)`: picks option `n` (1, 2...) of the menu on its screen. It moves to the option,
  checks the screen and only then presses Enter.
- `agents.keys(id, { key })` or `agents.keys(id, { text })`: a key on its terminal (`enter`, `esc`,
  `up`, `down`, `left`, `right`, `tab`, `shiftTab`, `ctrlC`, `backspace`) or typed text, without Enter
  at the end.
- `agents.screen(id, { lines })`: what its terminal shows now: `{ running, text, menu, tool, waiting,
  attention }`. `text` is the last `lines` lines (80 by default, up to 300). `menu` is the open
  options menu or `null`, `tool` the permission it asks for, `waiting` is true when it answered and
  waits for you, and `attention` is `reply`, `approval`, `question` or `null`.
- `agents.live(cwd?)`: the agents as the phone sees them: `{ id, name, profession, cwd, office,
  provider, model, effort, appearance, running, activity, attention, waiting, menu, task,
  background }`. `activity` is `{ key, emoji, text }` (what it is doing), `attention` is `reply`,
  `approval`, `question` or `null`, `menu` is true while an options menu is open on its screen and
  `background` counts the commands it left running.
- `agents.detail(id)`: one agent as the phone's agent screen sees it: `{ agent, screen, menu, tool,
  tasks, chat, usage, canResume }` (`agent` like `live`, `screen` the terminal text, `menu` the open
  options, `tasks` its last requests, `chat` the recent messages, `usage` its tokens).
- `agents.profile(id)`: `{ name, cwd, office, profession, instructions, appearance, provider, model,
  effort, command, parked }`.
- `agents.update(id, patch)`: changes some fields of the profile (`name`, `profession`,
  `instructions`, `provider`, `model`, `effort`, `command`, `appearance`). Changing the tool, model or
  command restarts an agent that is working: `{ ok, restarted }`.
- `agents.create({ cwd, name, profession, instructions, provider, model, effort, command })`: hires
  an agent in an office that exists. It starts working like one hired in the app: `{ ok, id }`.
- `agents.options()`: what the profile accepts: `{ offices, providers, models, efforts, defaults }`.
- `agents.tokens(id)`: tokens of the agent's conversations (today, by day, the session).
- `usage.accounts()`: the usage of each Claude and Codex account the app shows at the bottom (the
  5-hour and weekly windows): `{ [account]: { provider, status, label, email, plan, windows,
  updatedAt } }`. `usage.onChange(fn)` calls `fn(accounts)` when it changes.
- `clock.days(agentId)`: milliseconds the agent worked per day (`{ 'YYYY-MM-DD': ms }`, the last 70
  days). `clock.workedInMonth(agentId, month?)`: the total of a month (`'YYYY-MM'`).

### Talking to other extensions

- `expose(name, fn)`: a function other extensions can call. Keep the arguments and the result plain
  JSON-like values.
- `extensions.call(id, name, ...args)`: calls what extension `id` exposed. Returns a promise that
  rejects with `err.code === 'unavailable'` when that extension is not installed, is turned off or
  does not expose `name`, so check for it.
- `extensions.has(id, name?)`: whether extension `id` is running (and exposes `name`).

The official extensions expose:

- `tasks`: `boards()`, `board(cwd)`, `card(cwd, id)` (with `details`, `agentId`, `handoff`),
  `addCard(cwd, { title, details, column, stage, start })`, `editCard(cwd, id, { title, details })`,
  `moveCard(cwd, id, column, stage)`, `startCard(cwd, id)`, `deleteCard(cwd, id)`. Columns are `todo`
  (the Backlog), `me`, an agent id of the office or `done`. In a person's row, `stage` is the cell:
  `todo`, `in_progress` or `review` (cards carry it, `backlog` and `done` outside a row).
- `notes`: `notes(cwd)` and `setNote(cwd, id, text, { author })`. Without `id` it creates a note
  (yours, or the agent's when `author` is an agent id of the office); with `id` it changes the text,
  and an empty text deletes it.

Everything registered through `ctx` goes away when the extension is turned off.

## Window part (`renderer.js`)

The script is loaded from `mo-ext://<id>/renderer.js` as a plain script, so every extension's
`renderer.js` shares the page's global scope: keep your names inside a function (a top-level
`const` with the same name in two extensions stops the second one from loading). It starts with:

```js
MiniOffice.extension((ext) => {
  ext.view.set({
    title: () => ext.t('title'),
    render(body) {
      body.append(ext.ui.section(ext.t('title')));
    },
    keep: () => false, // true skips a repaint (e.g. while a form is open)
    leave() {}, // the screen was closed
  });
  // Optional: its own side bar, shown while the screen is open.
  ext.side.set({
    render(body) {
      body.append(ext.ui.button('side-item', 'Item', () => {}));
    },
  });
});
```

Every extension's screen is its own: an extension that calls `view.set` gets its icon on the
activity bar, the thin bar on the left edge of the window (like VS Code). Clicking the icon opens the
screen in the center with the whole width (the conversation shows only with Employees selected);
× or Esc closes it and goes back to the employees and the conversation (clicking the icon again
changes nothing). A screen without its own side bar hides the side bar while it is open. Only one
screen is in the center at a time: opening the map closes it, and the other way
around. The screen that was open when the app closed opens again on the next launch.

An extension can also have its own side bar with `side.set`: while its screen is open, the app's side
bar (where the employees and the extensions list go) shows the extension's name on top and the
content `render(body)` puts below, with scroll. Use it for what picks what the screen shows (Workflows
lists the offices there). `side-item` rows look like the app's lists: add `on` to the selected one,
and a `side-item-label` and `side-item-count` inside.

`ext` has:

- `id`, `t(key, vars)` (extension texts), `appT(key, vars)` (app texts), `locale()`
- `invoke(channel, ...args)`: calls `ctx.handle` in `main.js`, returns a promise.
- `extensions.call(id, name, ...args)`: what another extension exposed (see *Talking to other
  extensions*).
- `on(channel, cb)`: events from `ctx.send`.
- `view.set({ title, render, keep, leave, escape })`: the extension's screen (see above). `render(body)`
  gets the empty body of the screen; it is called when the screen opens and on `view.rerender()`.
  `escape()` is called on Esc first: return true when it used the key (e.g. closed a card) and the
  screen stays open.
  `view.open()`, `view.close()`, `view.isOpen()`, `view.rerender()`. `view.setBadge(text)` puts a
  small badge on the icon (e.g. how many are running); empty or 0 hides it.
- `buttons.add({ icon, title, run })`: a button that runs something (no screen), on the extension's
  bar (left or top, see `bar` in `extension.json`), after its screen's icon. `icon` is an image file
  of the extension (`"open.svg"`), SVG markup (`"<svg ...>"`, use `stroke="currentColor"` so it
  follows the bar's colors) or an emoji. `title` is shown on hover: a text or a function, called
  again on `buttons.refresh()` (for example when the office changes). `buttons.bar()` says where
  they are now (`'activity'` or `'top'`). Returns a function that removes the button. Check
  `ext.buttons` before using it, older apps dont have it.
- `side.set({ render, keep, leave })`: the extension's side bar (see above), with the same rules as
  the screen. `side.rerender()`, `side.isShown()`. It follows the **Side bar** place of the screen.
- `panel.set({ title, render, keep, leave })`: a panel on the right of the conversation, both on screen
  at the same time (Checklists uses it). `render(body, agent)` gets the empty body and the agent of
  the open conversation (or null), and runs again when another conversation opens; `keep(agent)`
  returning true skips that. `panel.open()` shows it (and goes back to the conversation when a screen
  is open), `panel.close()`, `panel.toggle()`, `panel.isOpen()` (on screen now), `panel.rerender()`.
  One panel shows at a time; the user drags its edge to change the width, and the app remembers the
  width and the open panel. It has no icon of its own: open it from an `agentBar` button or the
  palette. Only newer apps have it, and the user can hide it (**Show in**): check
  `ext.panel?.available()` and use the screen otherwise.
- `settings.set({ render(body) })`: the extension's settings, in a **Settings** box on its details page in
  **Extensions**, next to Disable and Reload. Put there what is set once and left alone, such as an
  on/off, instead of a button on a bar. It shows while the extension is on, whatever its places and
  projects are. Save each change right away: the page can repaint at any time.
  `settings.rerender()` when what it shows changes. Use `<label class="check">` for a checkbox and
  the `hint` class for the text below. Check `ext.settings` before using it, older apps dont have it.
- `palette.add(() => [{ icon, label, hint, run }])`: commands in the palette (⌘P). The function is
  called every time the palette opens.
- `agentBar.add((agent) => [{ icon, label, title, run, on, busy, state, menu }])`: buttons on the agent
  page, next to the agent's name at the top of the conversation. `agent` is the open agent
  (`{ id, name, cwd, running, status }`). `on: true` shows it pressed (what it opens is on screen); `busy: true` pulses the icon; `state: 'done' | 'failed'`
  colors the border. With `menu` instead of `run`, the button opens a dropdown like the app's menus:
  `menu` is a list (or a function that returns one) of `{ icon, avatar, label, hint, title, run,
  busy, state, disabled, danger }` or `{ separator: true }`; `avatar` is an image URL or a list of
  them (stacked), `hint` shows on the right. Call
  `agentBar.refresh()` when what you return changes; an open menu updates with it.
- `offices.list()`, `offices.get(cwd)`: `{ cwd, name, look }`. `look` is the office's room,
  `{ wall, floor, sofa }`: indexes of `art.room.palette`, a missing one is automatic.
  `offices.setLook(cwd, look)` saves it (newer apps). `offices.open(cwd)` goes to that office.
  `offices.setRoomAction(fn)` does nothing in newer apps: it was for the office panel, now gone.
- `offices.current()`: the office picked on the top bar, for the whole window (the employees list,
  the first tab of Settings and the screens follow it). `offices.onChange(fn)`: `fn(cwd)` when another one
  is picked; render your screen again for it. `offices.set(cwd)` picks one without moving the
  window, for example when a search hit of another office opens your screen. A screen that shows
  one office should use these instead of a side bar with the offices; check
  `typeof offices.current === 'function'` to keep working on older apps.
- `agents.list(cwd?)`, `agents.get(id)`: `{ id, name, cwd, running, status, avatar, profession,
  appearance, doing, task, approval, stuck }`. `task` is the label under its name, written by the agent (`{ text }` or null). `status` is `working`, `idle`, `calling` or `away`;
  `avatar` is an image URL; `doing` is what it is doing now; `approval` is true while it waits for
  a permission. `agents.active()` is the agent whose conversation is open (or null);
  `agents.open(id)` opens the conversation. `agents.answer(id, allow)` answers a permission request
  (resolves to an error text or null). `agents.onChange(fn)`: something about the agents changed.
- `art.room`: the app's pixel-art office room (the office map draws with it): `preview(canvas,
  key, idx, look)`, `themeFor(idx, look)`, `palette`, and the drawing pieces (`drawRoom`,
  `drawDesk`, `drawChairBack`, `drawChairSeat`, `drawPlant`, `skyColor`, `px`, `T`, `ROOM_W`,
  `DESKS_PER_ROW`). `art.avatar`: the pixel avatars of the employees (`normalizeAppearance`,
  `bustCanvas` and the sprite parts). The Office map extension is built on both.
- `offices.keep(cwds, { label, open })`: offices the side list keeps even without agents (Tasks
  keeps the ones with open cards, Notes the ones with notes). In an empty office the list shows
  `label`, a link that calls `open(cwd)`, one per extension. Call it again with the new list when it changes.
- `hub.score(fn)`: `fn(cwd, agentId, month)` returns how many tasks the agent finished that month
  ('YYYY-MM'), 10 points each in the ranking. Call `hub.refresh()` when it changes. To read the
  points: `hub.scoreOf(cwd, agentId, month)` (the sum of every extension's score) and
  `hub.hasScores()`. `hub.onRefresh(fn)`: told when an extension called `hub.refresh()`.
  `hub.tile(fn)` and `hub.section(fn)` put parts on the office panel of older apps; newer ones have
  no panel, and the calls do nothing.
- `clock.workedInMonth(agentId, month?)`: milliseconds the agent worked in the month, from the app's
  time clock (it keeps 70 days).
- `agentMarks.add((agent) => ({ text, title }) | null)`: a mark after the agent's name in the side
  list (Employee of the month puts the 👑). `agentMarks.refresh()` when what it returns changes.
- `search.onOpen(fn)`: a hit from this extension's `search.provide` was clicked.
- `agentMenu.add((agent) => [{ label, run(agentId) }])`: items in the agent's `⋯` menu in the
  employees list (Notes adds **Notes…**).
- `me()`: `{ name, avatar }` of the person using the app.
- `ui.el(tag, className, text)`, `ui.button(className, text, onClick, title)`,
  `ui.section(title, extraNode)`, `ui.chime('reply' | 'call')`, `ui.confirm(text)`,
  `ui.confetti()`, `ui.openExternal(url)`, `ui.when(iso)` ("3 min ago"), `ui.tokens(n)` ("12k"),
  `ui.tildify(path)`, `ui.markdownEditor(node, { onChange })` (the app's Markdown editor, with
  `value`, `setValue`, `setPlaceholder`, `focus`, `toEnd`, `scrollTop`), `ui.markdown(text)`
  (Markdown, GitHub flavor, to HTML: text is escaped and raw HTML shows as text, so it can go in
  `innerHTML`; links keep only http(s) and mailto), `ui.toast(text)` or `ui.toast({ text, detail,
  tone: 'info' | 'ok' | 'error', icon, actions: [{ label, run }], duration })` (a short message at
  the bottom right of the window, shared with the app; it closes by itself after 5 s, 12 s for
  errors, `duration: 0` keeps it; returns `{ close }`; check `typeof ext.ui.toast === 'function'`
  for older apps): helpers that match the app's look. Classes like `hub-action`, `hub-flash` and `hint` are available, and
  the CSS variables (`--bg`, `--border`, `--text`, `--muted`, `--accent`, `--ok`).
- `onDispose(fn)`

Return a function from the setup to clean up anything else when the extension is turned off.

### Places

`view.set`, `panel.set`, `buttons.add`, `palette.add` and `agentBar.add` put the extension in a place of
the window (`view`, `panel`, `buttons`, `palette`, `agentBar`). On its details page every extension gets a **Show in** checkbox for
each place it uses, so the user can hide, for example, the agent page buttons and keep the icon on
the side bar. All places start on. The choice is saved in `data/extensions.json` (`options`) and
applied right away: the extension doesnt need to do anything, its icon, commands or buttons just
come and go. An extension with a screen or buttons also gets **Icons on** (bar on the left or top
bar), saved as `options.<id>.bar` when it differs from the manifest's `bar`.

The window's Content Security Policy only lets scripts, styles, images and fonts come from the app
and from `mo-ext://`; a window part cannot load code from the internet. `fetch()` and `import()` work
for the extension's own files too (`new URL('data.json', SCRIPT_SRC)`, with `SCRIPT_SRC` read from
`document.currentScript.src` when the script starts), and nowhere else: to reach the internet, use `main.js`.

## Phone screen (`phone.js`)

With `"phone": "phone.js"` in `extension.json` the extension gets a screen on the phone (the phone
connects through the [Remote](remote/) extension, so it has to be installed). The phone page has a bar at the bottom with the team, the first three
extensions of the menu's order that have a phone screen, and **More**, the menu with every extension the
computer runs; one with a phone screen opens it, one without shows as "Only on the computer".
The phone downloads `phone.js` and `phone.css` (`"phoneStyle"`) from the computer when they
change, so no app update is needed.

`phone.js` is a plain script. It registers with the global `MiniOfficePhone`:

```js
MiniOfficePhone.extension({
  // The screen. ext.root is the area under the top bar; ext.view and ext.params say which
  // screen inside the extension is open (ext.go('card', { id }) opens one, back returns).
  async render(ext) {
    const items = await ext.call('list', ext.office);
    ext.fill(ext.root, items.map((x) => ext.el('div', { class: 'card', text: x.name })));
    ext.on('changed', () => ext.replace(ext.view, ext.params)); // ctx.send('changed') in main.js
  },
  // Optional: the short line under the extension in the menu ("2 to review"). A string, or
  // { text, hot: true } when something is going on: it also marks the tab and shows on the team's
  // screen. It runs again after each event the extension sends.
  async summary(ext) {
    return '';
  },
  // Optional: actions in an agent's chat, behind the ⚡ next to the message box.
  async agentActions(ext, agent) {
    return [{ label: 'Run tests', tone: 'ok', onclick: () => ext.call('run', agent.cwd, agent.id) }];
  },
});
```

An action can also have `id`, `detail` (a second line), `open` (what a tap on its name does, e.g. a
screen of the extension; the play button runs `onclick`), and, for one that takes a while, `status:
{ state, text, here }` and `stop`. With the `state` `running` the row gets a stop button, and with
`here` (it is this agent's) it also stays above the message box until it ends; the other states are
`done`, `failed` and `cancelled`. The list is read again after each event the extension sends. A Remote
from before 1.6.0 shows only the `label`, as a button that runs `onclick`.

`ext` has:

- `office` (the folder of the office picked in the menu), `officeName(cwd)`, `offices()`
- `view`, `params`, `go(view, params)`, `replace(view, params)`, `back()`: screens inside the
  extension. Without a view it is the first screen, with the bar at the bottom (`--tabs-h` is its
  height) and the office under the title; any other view gets the back button.
- `call(name, ...args)`: runs `remote.handle(name)` in `main.js`, else `handle(name)`. It returns
  what the handler returns; when the call fails it throws an Error with `code` (`extOff`,
  `notFound`, `failed`, `offline`) and a readable `message`.
- `on(topic, fn)`: events from `ctx.send` and `ctx.remote.broadcast`, plus `agents` (the team
  changed) and `connected` (the phone reconnected: read again). They stop when the screen closes.
  `onLeave(fn)` runs when it closes; `live()` is false after that.
- `t(key, vars)`: the extension's texts (`locales/`), `lang`
- `setTitle(text)`, `action({ label, icon, onclick })` (the button on the right of the top bar;
  `null` hides it), `actions([{ label, primary, disabled, onclick }])` (text buttons on the right
  of the top bar, like Cancel and Save in an editor; it returns the buttons, `null` clears them),
  `fullBleed(on)` (no side padding, e.g. a page in a frame)
- `agents(cwd)`, `agent(id)`, `agentDetail(id)` (with its chat), `openAgent(id)`,
  `message(agentId, text)` (a request in the agent's chat), `me()`
- `toast(text, error)`, `confirm(text)`, `errorText(err)`
- `el(tag, attrs, ...children)` (`class`, `text`, `on<event>` handlers), `fill(node, ...children)`,
  `field(label, control, hint)`, `spinner()`, `empty(text)`, `richText(text)`, `avatar(appearance)`,
  `timeAgo(iso)`, `shortTokens(n)`

The phone's own classes fit extension screens: `group` (a section, its `h2` is the small title),
`card`, `card-title`, `card-meta`, `empty`, `muted`, `pill`, `bubble-text`, buttons with `primary`,
`small`, `link` and `danger`, and forms with `agent-form`, `field`, `form-actions` and
`check-row`. The CSS variables are the same as the window's (`--bg`, `--panel`, `--border`,
`--text`, `--muted`, `--accent`, `--ok`, `--danger`). The phone has a dark and a light theme: use the
variables, not fixed colors (`:root[data-theme='light']` is there for what they dont cover, and the
`--syn-*` code colors are only set in the light one). Prefix your own classes with the
extension's id so they dont clash with the app or other extensions.

The phone page only runs scripts that come from the computer this way; it cannot load code from
the internet. Tasks, Notes, Checklists, Artifacts, Workflows and Code have phone screens you can read as examples.
