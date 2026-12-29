// Checklists extension, main process part: checklists per office, made by you or by an agent.
//
// - The window: create, rename, delete, and check, add, edit, move and remove items and
//   the groups they are in.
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
const DESC_MAX = 4000;
const GROUPS_MAX = 50;

const line = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// A description keeps its lines.
const prose = (text) => String(text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, DESC_MAX);
const newId = () => crypto.randomUUID().slice(0, 8);
const fileOf = (cwd) => `${crypto.createHash('sha1').update(cwd).digest('hex').slice(0, 16)}.json`;
const isItem = (i) => i && typeof i === 'object' && typeof i.id === 'string' && typeof i.text === 'string';
const isGroup = (g) => g && typeof g === 'object' && typeof g.id === 'string' && typeof g.title === 'string';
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

// A checklist from a file: one from before the groups has none, and an item of a group that isnt there
// is out of any group.
function readList(raw) {
  const list = { ...raw, groups: (Array.isArray(raw.groups) ? raw.groups : []).filter(isGroup), items: raw.items.filter(isItem) };
  for (const item of list.items) if (item.group && !list.groups.some((g) => g.id === item.group)) delete item.group;
  return list;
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
          const lists = value.lists.filter(isList).map(readList);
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
  //           groups: [{ id, title, collapsed? }],
  //           items: [{ id, text, desc?, group? (its id), done, doneBy ('me' or agent id), doneByName }] }],
  // newest first. The items out of any group show before the groups.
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

  const setDesc = (item, text) => {
    const desc = prose(text);
    if (desc) item.desc = desc;
    else delete item.desc;
  };

  const setGroup = (item, groupId) => {
    if (groupId) item.group = groupId;
    else delete item.group;
  };

  const hasGroup = (list, id) => list.groups.some((g) => g.id === id);

  function makeGroup(list, title) {
    if (list.groups.length >= GROUPS_MAX) throw new Error(`A checklist has up to ${GROUPS_MAX} groups.`);
    const group = { id: newId(), title: line(title, TITLE_MAX) };
    list.groups.push(group);
    return group;
  }

  // The items stay, out of any group.
  function dropGroup(list, id) {
    list.groups = list.groups.filter((g) => g.id !== id);
    for (const item of list.items) if (item.group === id) delete item.group;
  }

  // What an agent wrote as a group: its id or its title. A title that isnt there yet makes the group.
  function groupFor(list, name) {
    const title = line(name, TITLE_MAX);
    if (!title) return null;
    const same = (g) => g.title.toLowerCase() === title.toLowerCase();
    return (list.groups.find((g) => g.id === title) || list.groups.find(same) || makeGroup(list, title)).id;
  }

  // Each entry is a text (one item per line) or, from an agent, { text, description, group }.
  function parseEntries(entries) {
    return (Array.isArray(entries) ? entries : [entries]).flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return parseItems(entry);
      const item = parseItem(entry.text);
      return item ? { ...item, desc: entry.description, group: entry.group } : [];
    });
  }

  // The new items, not in the list yet. Their groups are made in it.
  function makeItems(list, entries, who, room = ITEMS_MAX) {
    const parsed = parseEntries(entries);
    if (parsed.length > room) throw new Error(`A checklist has up to ${ITEMS_MAX} items.`);
    return parsed.map(({ text, done, desc, group }) => {
      const item = { id: newId(), text, done: false };
      setDesc(item, desc);
      setGroup(item, groupFor(list, group));
      if (done) setDone(item, true, who);
      return item;
    });
  }

  function create(cwd, who, title, texts) {
    const now = new Date().toISOString();
    const list = { id: newId(), title: line(title, TITLE_MAX), author: who.id, authorName: who.name, createdAt: now, updatedAt: now, groups: [], items: [] };
    list.items = makeItems(list, texts || [], who);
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

  // ---------- Window and phone ----------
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
  ctx.handle('lists', (cwd) => listsOf(cwd)); // the phone reads one office at a time
  ctx.handle('create', (cwd, title) => (cwd ? create(String(cwd), me(), title) : null));
  ctx.handle('delete', (cwd, id) => remove(cwd, id));
  onList('rename', (list, title) => void (list.title = line(title, TITLE_MAX)));
  onList('add', (list, text, groupId) => {
    if (groupId && !hasGroup(list, groupId)) return false;
    const items = makeItems(list, String(text ?? ''), me(), ITEMS_MAX - list.items.length);
    for (const item of items) setGroup(item, groupId);
    list.items.push(...items);
  });
  onList('uncheckAll', (list) => list.items.forEach((item) => setDone(item, false)));
  onItem('check', (item, list, done) => setDone(item, !!done, me()));
  // An item left without text goes away.
  onItem('edit', (item, list, text, desc) => {
    const next = line(text, ITEM_MAX);
    if (next) {
      item.text = next;
      if (desc !== undefined) setDesc(item, desc);
    } else list.items.splice(list.items.indexOf(item), 1);
  });
  onItem('remove', (item, list) => void list.items.splice(list.items.indexOf(item), 1));
  // Puts the item before another one, in the group of that one, or without it at the end of a group
  // (no group: at the end of the items out of any group).
  onItem('move', (item, list, beforeId, groupId) => {
    if (beforeId === item.id) return;
    const before = list.items.find((i) => i.id === beforeId);
    if (!before && groupId && !hasGroup(list, groupId)) return false;
    setGroup(item, before ? before.group : groupId);
    list.items.splice(list.items.indexOf(item), 1);
    const at = list.items.findIndex((i) => i.id === beforeId);
    list.items.splice(at < 0 ? list.items.length : at, 0, item);
  });

  const onGroup = (name, fn) =>
    onList(name, (list, groupId, ...args) => {
      const group = list.groups.find((g) => g.id === groupId);
      return group ? fn(group, list, ...args) : false;
    });
  onList('addGroup', (list, title) => void makeGroup(list, title));
  onGroup('renameGroup', (group, list, title) => void (group.title = line(title, TITLE_MAX)));
  onGroup('collapseGroup', (group, list, collapsed) => {
    if (collapsed) group.collapsed = true;
    else delete group.collapsed;
  });
  onGroup('removeGroup', (group, list) => dropGroup(list, group.id));
  // Puts the group before another one, or at the end without it.
  onGroup('moveGroup', (group, list, beforeId) => {
    if (beforeId === group.id) return;
    list.groups.splice(list.groups.indexOf(group), 1);
    const at = list.groups.findIndex((g) => g.id === beforeId);
    list.groups.splice(at < 0 ? list.groups.length : at, 0, group);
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
  const itemLines = (i) => [
    `[${i.done ? 'x' : ' '}] ${i.id}: ${i.text}${i.done && i.doneBy ? ` (checked by ${nameOf(i.doneBy, i.doneByName)})` : ''}`,
    ...(i.desc ? i.desc.split('\n').map((l) => `    ${l}`) : []),
  ];
  const block = (list) =>
    [
      `--- checklist ${list.id} "${list.title || 'Untitled'}" by ${nameOf(list.author, list.authorName)}, ${progress(list)} ---`,
      ...list.items.filter((i) => !i.group).flatMap(itemLines),
      ...list.groups.flatMap((g) => [`## group ${g.id}: ${g.title || 'Untitled'}`, ...list.items.filter((i) => i.group === g.id).flatMap(itemLines)]),
    ].join('\n');

  function need(caller, id) {
    const list = find(caller.cwd, String(id || '').trim());
    if (!list) throw new Error(`No checklist with id "${id}" in your office. Use read_checklists to get the ids.`);
    return list;
  }

  const LIST_ID = { type: 'string', description: 'The checklist, from read_checklists or create_checklist.' };
  const ids = (description) => ({ type: 'array', items: { type: 'string' }, description });
  const GROUP = 'The group it goes in: the title of the group (a new title creates it) or its id.';
  const DESCRIPTION = 'Optional details shown under the item, in plain text: how to do it, a link, what to look at.';
  const newItems = (description) => ({
    type: 'array',
    description,
    items: {
      anyOf: [
        { type: 'string' },
        {
          type: 'object',
          properties: { text: { type: 'string' }, description: { type: 'string', description: DESCRIPTION }, group: { type: 'string', description: GROUP } },
          required: ['text'],
          additionalProperties: false,
        },
      ],
    },
  });
  const tool = (name, description, properties, required, run, extra) =>
    ctx.mcp.tool({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, run, ...extra });

  tool(
    'read_checklists',
    'Read the checklists of your office in Mini Office, with the id of each checklist, group and item, the descriptions, what is checked and who checked it. Pass checklist_id to read only one.',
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
    'Create a checklist in your office in Mini Office. The user can keep it open beside the conversation and check the items off. Use it when the user asks for a checklist, or for steps they will follow and check themselves. It is not the task board: work for you or another agent goes there. Write short items that can each be checked on their own, in the order they are done, in the language of the user. Put what needs explaining in the description of the item, and split a long checklist into groups.',
    {
      title: { type: 'string', description: 'A short title.' },
      items: newItems('The items, in order. Each one is its text (one line of plain text) or an object with the text, a description and a group. Items without a group show first.'),
    },
    ['title', 'items'],
    (caller, { title, items } = {}) => {
      if (!line(title, TITLE_MAX)) throw new Error('Pass a title.');
      if (!parseEntries(items || []).length) throw new Error('Pass at least one item.');
      const list = create(caller.cwd, caller, title, items);
      ctx.send('created', { cwd: caller.cwd, id: list.id, agentId: caller.id });
      return `Created. The user sees it in Checklists and can open it beside the conversation.\n\n${block(list)}`;
    },
  );

  tool(
    'update_checklist',
    'Change a checklist of your office: check or uncheck items, add items to the end, change the text, description or group of items, remove items, rename or remove groups, or change the title. Everything in one call is applied together, or nothing is. Check an item only when it is really done. Items the user has to do or verify are theirs to check, unless they tell you it is done.',
    {
      checklist_id: LIST_ID,
      title: { type: 'string', description: 'A new title.' },
      check: ids('Ids of the items to check.'),
      uncheck: ids('Ids of the items to uncheck.'),
      add: newItems('The new items: each one is its text, or an object with the text, a description and a group.'),
      edit: {
        type: 'array',
        description: 'Items that get a new text, description or group. Only what is passed changes.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            text: { type: 'string' },
            description: { type: 'string', description: `${DESCRIPTION} Empty takes it out.` },
            group: { type: 'string', description: `${GROUP} Empty takes the item out of its group.` },
          },
          required: ['id'],
          additionalProperties: false,
        },
      },
      remove: ids('Ids of the items to remove.'),
      rename_groups: {
        type: 'array',
        description: 'Groups that get a new title.',
        items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } }, required: ['id', 'title'], additionalProperties: false },
      },
      remove_groups: ids('Ids of the groups to remove. Their items stay in the checklist, out of any group.'),
    },
    ['checklist_id'],
    (caller, { checklist_id, title, check = [], uncheck = [], add = [], edit = [], remove: gone = [], rename_groups = [], remove_groups = [] } = {}) => {
      const list = need(caller, checklist_id);
      const items = new Map(list.items.map((i) => [i.id, i]));
      // Everything is checked before the first change.
      const missing = [...check, ...uncheck, ...gone, ...edit.map((e) => e?.id)].filter((id) => !items.has(id));
      if (missing.length) throw new Error(`No item with id ${missing.map((id) => `"${id}"`).join(', ')} in this checklist. Nothing was changed.\n\n${block(list)}`);
      const noGroup = [...remove_groups, ...rename_groups.map((g) => g?.id)].filter((id) => !hasGroup(list, id));
      if (noGroup.length) throw new Error(`No group with id ${noGroup.map((id) => `"${id}"`).join(', ')} in this checklist. Nothing was changed.\n\n${block(list)}`);
      if (rename_groups.some((g) => !line(g.title, TITLE_MAX))) throw new Error('A group has an empty title; use "remove_groups" to take it out. Nothing was changed.');
      if (title !== undefined && !line(title, TITLE_MAX)) throw new Error('The title is empty. Nothing was changed.');
      if (edit.some((e) => e.text !== undefined && !line(e.text, ITEM_MAX))) throw new Error('An item has an empty text; use "remove" to take it out. Nothing was changed.');
      if (title === undefined && ![check, uncheck, add, edit, gone, rename_groups, remove_groups].some((l) => l.length)) throw new Error('Nothing to change: pass title, check, uncheck, add, edit, remove, rename_groups or remove_groups.');
      // The groups change in a copy: one too many throws, and leaves the checklist as it was.
      const next = { ...list, groups: list.groups.map((g) => ({ ...g })) };
      for (const g of rename_groups) next.groups.find((n) => n.id === g.id).title = line(g.title, TITLE_MAX);
      next.groups = next.groups.filter((g) => !remove_groups.includes(g.id));
      const added = makeItems(next, add, caller, ITEMS_MAX - list.items.length + new Set(gone).size);
      const regrouped = edit.filter((e) => e.group !== undefined).map((e) => [e.id, groupFor(next, e.group)]);
      for (const id of remove_groups) dropGroup(list, id);
      list.groups = next.groups;
      if (title !== undefined) list.title = line(title, TITLE_MAX);
      for (const e of edit) {
        if (e.text !== undefined) items.get(e.id).text = line(e.text, ITEM_MAX);
        if (e.description !== undefined) setDesc(items.get(e.id), e.description);
      }
      for (const [id, groupId] of regrouped) setGroup(items.get(id), groupId);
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
