// Checklists extension, main process part: checklists per office, made by you or by an agent.
//
// - The window: create, rename, delete, and check, add, edit, move and remove items.
// - MCP tools for the agents, always in their own office: read_checklists, create_checklist,
//   update_checklist and delete_checklist.
//
// Data: checklists/<hash>.json per office ({ cwd, lists }) in this extension's folder.
// Every change is one small operation made here, so an agent and you can work on the same
// checklist at the same time without one undoing the other.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TITLE_MAX = 200;
const ITEM_MAX = 1000;
const ITEMS_MAX = 500;

const line = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const newId = () => crypto.randomUUID().slice(0, 8);
const fileOf = (cwd) => `${crypto.createHash('sha1').update(cwd).digest('hex').slice(0, 16)}.json`;
const isItem = (i) => i && typeof i === 'object' && typeof i.id === 'string' && typeof i.text === 'string';
const isList = (l) => l && typeof l === 'object' && typeof l.id === 'string' && Array.isArray(l.items);

// A line of a pasted or written list -> { text, done }, or null when it is empty. The bullet, number
// or checkbox in front of it goes away; "[x]" comes in checked.
function parseItem(raw) {
  const m = /^\s*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?(?:\[([ xX])\]\s*)?(.*)$/s.exec(String(raw ?? ''));
  const text = line(m[2], ITEM_MAX);
  return text ? { text, done: /x/i.test(m[1] || '') } : null;
}
const parseItems = (texts) => (Array.isArray(texts) ? texts : [texts]).flatMap((t) => String(t ?? '').split('\n')).map(parseItem).filter(Boolean);

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

// One file per office: a change rewrites only that office, a broken file doesnt take the others.
function openStore(root) {
  const dir = path.join(root, 'checklists');
  return {
    load() {
      const all = {};
      let names = [];
      try {
        names = fs.readdirSync(dir);
      } catch {}
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        const file = path.join(dir, name);
        try {
          const value = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (typeof value?.cwd !== 'string' || !Array.isArray(value.lists)) throw new Error('unexpected format');
          const lists = value.lists.filter(isList).map((l) => ({ ...l, items: l.items.filter(isItem) }));
          if (lists.length) all[value.cwd] = lists;
        } catch (err) {
          console.warn('[checklists] unreadable', name, err.message);
          try {
            fs.mkdirSync(path.join(root, 'corrupt'), { recursive: true });
            fs.renameSync(file, path.join(root, 'corrupt', `${name}.${Date.now()}`));
          } catch {}
        }
      }
      return all;
    },
    save(cwd, lists) {
      const file = path.join(dir, fileOf(cwd));
      if (!lists.length) return fs.rmSync(file, { force: true });
      atomicWrite(file, JSON.stringify({ cwd, lists }, null, 2));
    },
  };
}

function activate(ctx) {
  const store = openStore(ctx.dataDir);
  // cwd -> [{ id, title, author ('me' or agent id), authorName, createdAt, updatedAt,
  //           items: [{ id, text, done, doneBy ('me' or agent id), doneByName }] }], newest first
  const all = store.load();

  const listsOf = (cwd) => all[cwd] || [];
  const find = (cwd, id) => listsOf(cwd).find((l) => l.id === id) || null;
  const me = () => ({ id: 'me', name: ctx.me().name });

  function save(cwd) {
    if (!listsOf(cwd).length) delete all[cwd];
    store.save(cwd, listsOf(cwd));
    ctx.send('changed', { cwd, lists: listsOf(cwd) });
  }

  // Saves a changed checklist, and returns it.
  function touched(cwd, list) {
    list.updatedAt = new Date().toISOString();
    save(cwd);
    return list;
  }

  const setDone = (item, done, who) => {
    item.done = done;
    if (done) Object.assign(item, { doneBy: who.id, doneByName: who.name });
    else {
      delete item.doneBy;
      delete item.doneByName;
    }
  };

  function makeItems(texts, who, room = ITEMS_MAX) {
    const parsed = parseItems(texts);
    if (parsed.length > room) throw new Error(`A checklist has up to ${ITEMS_MAX} items.`);
    return parsed.map(({ text, done }) => {
      const item = { id: newId(), text, done: false };
      if (done) setDone(item, true, who);
      return item;
    });
  }

  function create(cwd, who, title, texts) {
    const now = new Date().toISOString();
    const list = { id: newId(), title: line(title, TITLE_MAX), author: who.id, authorName: who.name, createdAt: now, updatedAt: now, items: makeItems(texts || [], who) };
    (all[cwd] ||= []).unshift(list);
    save(cwd);
    return list;
  }

  function remove(cwd, id) {
    if (!find(cwd, id)) return false;
    all[cwd] = listsOf(cwd).filter((l) => l.id !== id);
    save(cwd);
    return true;
  }

  // ---------- Window ----------
  // Each one returns the checklist after the change, or null when it (or the item) is gone.

  // handler(cwd, id, ...args) on a checklist that exists. fn returns false when nothing was found.
  const onList = (name, fn) =>
    ctx.handle(name, (cwd, id, ...args) => {
      const list = find(cwd, id);
      return !list || fn(list, ...args) === false ? null : touched(cwd, list);
    });
  const onItem = (name, fn) =>
    onList(name, (list, itemId, ...args) => {
      const item = list.items.find((i) => i.id === itemId);
      return item ? fn(item, list, ...args) : false;
    });

  ctx.handle('state', () => all);
  ctx.handle('create', (cwd, title) => (cwd ? create(String(cwd), me(), title) : null));
  ctx.handle('delete', (cwd, id) => remove(cwd, id));
  onList('rename', (list, title) => void (list.title = line(title, TITLE_MAX)));
  onList('add', (list, text) => void list.items.push(...makeItems(text, me(), ITEMS_MAX - list.items.length)));
  onList('uncheckAll', (list) => list.items.forEach((item) => setDone(item, false)));
  onItem('check', (item, list, done) => setDone(item, !!done, me()));
  // An item left without text goes away.
  onItem('edit', (item, list, text) => {
    const next = line(text, ITEM_MAX);
    if (next) item.text = next;
    else list.items.splice(list.items.indexOf(item), 1);
  });
  onItem('remove', (item, list) => void list.items.splice(list.items.indexOf(item), 1));
  // Puts the item before another one, or at the end without it.
  onItem('move', (item, list, beforeId) => {
    if (beforeId === item.id) return;
    list.items.splice(list.items.indexOf(item), 1);
    const at = list.items.findIndex((i) => i.id === beforeId);
    list.items.splice(at < 0 ? list.items.length : at, 0, item);
  });

  // The office's folder moved: its checklists go with it.
  ctx.on('officeRelinked', (from, to) => {
    if (!all[from]) return;
    all[to] = [...listsOf(to), ...all[from]];
    delete all[from];
    save(from);
    save(to);
  });

  // ---------- MCP tools for the agents ----------

  const nameOf = (id, name) => (id === 'me' ? `${ctx.me().name || 'the user'} (the user)` : ctx.agents.get(id)?.name || name || 'someone');
  const progress = (list) => `${list.items.filter((i) => i.done).length}/${list.items.length} done`;
  const block = (list) =>
    [
      `--- checklist ${list.id} "${list.title || 'Untitled'}" by ${nameOf(list.author, list.authorName)}, ${progress(list)} ---`,
      ...list.items.map((i) => `[${i.done ? 'x' : ' '}] ${i.id}: ${i.text}${i.done && i.doneBy ? ` (checked by ${nameOf(i.doneBy, i.doneByName)})` : ''}`),
    ].join('\n');

  function need(caller, id) {
    const list = find(caller.cwd, String(id || '').trim());
    if (!list) throw new Error(`No checklist with id "${id}" in your office. Use read_checklists to get the ids.`);
    return list;
  }

  const LIST_ID = { type: 'string', description: 'The checklist, from read_checklists or create_checklist.' };
  const ids = (description) => ({ type: 'array', items: { type: 'string' }, description });
  const tool = (name, description, properties, required, run, extra) =>
    ctx.mcp.tool({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, run, ...extra });

  tool(
    'read_checklists',
    'Read the checklists of your office in Mini Office, with the id of each checklist and item, what is checked and who checked it. Pass checklist_id to read only one.',
    { checklist_id: { type: 'string', description: 'Read only this checklist.' } },
    [],
    (caller, { checklist_id } = {}) => {
      if (checklist_id) return block(need(caller, checklist_id));
      const lists = listsOf(caller.cwd);
      return lists.length ? lists.map(block).join('\n\n') : 'Your office has no checklists yet.';
    },
    { readOnly: true },
  );

  tool(
    'create_checklist',
    'Create a checklist in your office in Mini Office. The user can keep it open beside the conversation and check the items off. Use it when the user asks for a checklist, or for steps they will follow and check themselves. It is not the task board: work for you or another agent goes there. Write short items that can each be checked on their own, in the order they are done, in the language of the user.',
    {
      title: { type: 'string', description: 'A short title.' },
      items: ids('The text of each item, one line of plain text each, in order.'),
    },
    ['title', 'items'],
    (caller, { title, items } = {}) => {
      if (!line(title, TITLE_MAX)) throw new Error('Pass a title.');
      if (!parseItems(items || []).length) throw new Error('Pass at least one item.');
      const list = create(caller.cwd, caller, title, items);
      ctx.send('created', { cwd: caller.cwd, id: list.id, agentId: caller.id });
      return `Created. The user sees it in Checklists and can open it beside the conversation.\n\n${block(list)}`;
    },
  );

  tool(
    'update_checklist',
    'Change a checklist of your office: check or uncheck items, add items to the end, change the text of items, remove items or change the title. Everything in one call is applied together, or nothing is. Check an item only when it is really done. Items the user has to do or verify are theirs to check, unless they tell you it is done.',
    {
      checklist_id: LIST_ID,
      title: { type: 'string', description: 'A new title.' },
      check: ids('Ids of the items to check.'),
      uncheck: ids('Ids of the items to uncheck.'),
      add: ids('The text of each new item.'),
      edit: {
        type: 'array',
        description: 'Items that get a new text.',
        items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'], additionalProperties: false },
      },
      remove: ids('Ids of the items to remove.'),
    },
    ['checklist_id'],
    (caller, { checklist_id, title, check = [], uncheck = [], add = [], edit = [], remove: gone = [] } = {}) => {
      const list = need(caller, checklist_id);
      const items = new Map(list.items.map((i) => [i.id, i]));
      // Everything is checked before the first change.
      const missing = [...check, ...uncheck, ...gone, ...edit.map((e) => e?.id)].filter((id) => !items.has(id));
      if (missing.length) throw new Error(`No item with id ${missing.map((id) => `"${id}"`).join(', ')} in this checklist. Nothing was changed.\n\n${block(list)}`);
      if (title !== undefined && !line(title, TITLE_MAX)) throw new Error('The title is empty. Nothing was changed.');
      if (edit.some((e) => !line(e.text, ITEM_MAX))) throw new Error('An item has an empty text; use "remove" to take it out. Nothing was changed.');
      if (title === undefined && ![check, uncheck, add, edit, gone].some((l) => l.length)) throw new Error('Nothing to change: pass title, check, uncheck, add, edit or remove.');
      const added = makeItems(add, caller, ITEMS_MAX - list.items.length + new Set(gone).size);
      if (title !== undefined) list.title = line(title, TITLE_MAX);
      for (const e of edit) items.get(e.id).text = line(e.text, ITEM_MAX);
      for (const id of check) if (!items.get(id).done) setDone(items.get(id), true, caller);
      for (const id of uncheck) setDone(items.get(id), false);
      list.items = [...list.items.filter((i) => !gone.includes(i.id)), ...added];
      return `Saved.\n\n${block(touched(caller.cwd, list))}`;
    },
  );

  tool(
    'delete_checklist',
    'Delete a whole checklist of your office. It cannot be undone: only when the user clearly asks for it.',
    { checklist_id: LIST_ID },
    ['checklist_id'],
    (caller, { checklist_id } = {}) => {
      const list = need(caller, checklist_id);
      remove(caller.cwd, list.id);
      return `Deleted the checklist "${list.title || 'Untitled'}".`;
    },
  );
}

module.exports = { activate, parseItems };
