// The office's checklists on the phone: the list, one checklist to check off, and the screens to
// make one, change an item, and change the title and the groups. Same operations as the window
// (ext.call of what main.js handles); every change comes back as a 'changed' event.
/* global MiniOfficePhone */
(() => {
  // New items being typed, while the page is open: checklist id + group id -> text.
  const drafts = new Map();
  const deleted = new Set(); // deleted here: its screen closes without saying it is gone

  const countDone = (items) => items.filter((i) => i.done).length;
  const isFull = (items) => !!items.length && countDone(items) === items.length;
  const countText = (items) => `${countDone(items)}/${items.length}`;
  const itemsIn = (list, groupId) => list.items.filter((i) => (i.group || '') === (groupId || ''));
  const titleOf = (ext, list) => list.title || ext.t('untitled');
  const groupTitle = (ext, group) => group.title || ext.t('untitledGroup');
  const whoName = (ext, id, name) => (id === 'me' ? ext.me().name : ext.agent(id)?.name) || name || '?';
  const loadLists = async (ext) => (await ext.call('lists', ext.office)) || [];
  const count = (ext, items) => ext.el('span', { class: `checklists-count${isFull(items) ? ' full' : ''}`, text: countText(items) });

  function bar(ext, items) {
    const fill = ext.el('span');
    fill.style.width = `${items.length ? (countDone(items) / items.length) * 100 : 0}%`;
    return ext.el('div', { class: `checklists-bar${isFull(items) ? ' full' : ''}` }, fill);
  }

  function gone(ext, id) {
    if (!deleted.has(id)) ext.toast(ext.t('phone.gone'));
    ext.back();
  }

  // Calls onLists with the checklists of the office now, after each change and on reconnecting.
  async function follow(ext, onLists) {
    const load = async () => {
      try {
        const lists = await loadLists(ext);
        if (ext.live()) onLists(lists);
      } catch (err) {
        if (ext.live()) ext.toast(ext.errorText(err), true);
        throw err;
      }
    };
    ext.on('changed', (p) => p?.cwd === ext.office && onLists(p.lists || []));
    ext.on('connected', () => load().catch(() => {}));
    ext.fill(ext.root, ext.spinner());
    await load().catch((err) => ext.live() && ext.fill(ext.root, ext.empty(ext.errorText(err))));
  }

  // One operation. Returns the checklist after it, or null when it failed (or it is gone).
  async function send(ext, op, ...args) {
    try {
      const res = await ext.call(op, ext.office, ...args);
      if (!res) ext.toast(ext.t('phone.gone'), true);
      return res || null;
    } catch (err) {
      ext.toast(ext.errorText(err), true);
      return null;
    }
  }

  // ---------- The checklists of the office ----------

  async function renderLists(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('title'));
    ext.action({ label: ext.t('new'), onclick: () => ext.go('new') });
    await follow(ext, (lists) =>
      fill(
        root,
        lists.length
          ? lists.map((list) =>
              el(
                'button',
                { type: 'button', class: 'checklists-row', onclick: () => ext.go('list', { id: list.id }) },
                el('span', { class: 'checklists-row-head' }, el('span', { class: 'checklists-row-title', text: titleOf(ext, list) }), count(ext, list.items)),
                bar(ext, list.items),
                el('span', { class: 'checklists-by', text: ext.t('by', { name: whoName(ext, list.author, list.authorName), when: ext.timeAgo(list.createdAt) }) }),
              ),
            )
          : ext.empty(ext.t('phone.empty')),
      ),
    );
  }

  // ---------- A new checklist ----------

  function renderNew(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('new'));
    const title = el('input', { type: 'text', maxlength: 200, autocomplete: 'off', placeholder: ext.t('untitled') });
    const items = el('textarea', { rows: 8 });
    let busy = false;
    const [, create] = ext.actions([
      { label: ext.t('phone.cancel'), onclick: () => ext.back() },
      {
        label: ext.t('phone.create'),
        primary: true,
        disabled: true,
        onclick: async () => {
          if (busy) return;
          busy = true;
          create.disabled = true;
          const list = await send(ext, 'create', title.value);
          // It exists from here on: if the items fail, their text waits in the field that adds items.
          if (list && items.value.trim() && !(await send(ext, 'add', list.id, items.value))) drafts.set(`${list.id}:`, items.value.trim());
          busy = false;
          if (!ext.live()) return;
          if (list) ext.replace('list', { id: list.id });
          else changed();
        },
      },
    ]);
    const changed = () => (create.disabled = busy || !(title.value.trim() || items.value.trim()));
    title.addEventListener('input', changed);
    items.addEventListener('input', changed);
    fill(root, el('div', { class: 'agent-form' }, ext.field(ext.t('phone.title'), title), ext.field(ext.t('phone.items'), items, ext.t('phone.itemsHint'))));
    title.focus();
  }

  // ---------- One checklist ----------

  async function renderList(ext) {
    const { el, fill, root } = ext;
    const { id } = ext.params;
    ext.action({ label: ext.t('phone.options'), icon: '⋯', onclick: () => ext.go('options', { id }) });

    let list = null;
    const checking = new Map(); // item id -> done, tapped and not saved yet: an event on the way doesnt undo it
    const sections = new Map(); // group id ('' for the items out of any) -> { node, update(group) }
    let shape = null; // the groups on screen, in order
    const top = el('div', { class: 'checklists-top' });

    async function check(item, done) {
      checking.set(item.id, done);
      paint();
      const res = await send(ext, 'check', id, item.id, done);
      if (checking.get(item.id) === done) checking.delete(item.id);
      const now = list.items.find((i) => i.id === item.id);
      if (res) list = res;
      else if (now && !checking.has(item.id)) now.done = !done;
      paint();
    }

    function itemRow(item) {
      const box = el('input', { type: 'checkbox' });
      box.checked = item.done;
      box.addEventListener('change', () => check(item, box.checked));
      return el(
        'li',
        { class: `checklists-item${item.done ? ' done' : ''}` },
        el(
          'div',
          { class: 'checklists-body' },
          el('label', { class: 'checklists-check' }, box, el('span', { class: 'checklists-text', text: item.text })),
          item.desc ? el('div', { class: 'checklists-desc', text: item.desc }) : null,
        ),
        el('button', { type: 'button', class: 'checklists-icon', 'aria-label': ext.t('edit'), onclick: () => ext.go('item', { id, item: item.id }), text: '✎' }),
      );
    }

    // The field that adds items stays in place when the rest is painted again: the keyboard stays open.
    function addRow(groupId) {
      const key = `${id}:${groupId}`;
      const input = el('input', { type: 'text', autocomplete: 'off', enterkeyhint: 'send' });
      input.value = drafts.get(key) || '';
      const keep = () => (input.value ? drafts.set(key, input.value) : drafts.delete(key));
      const add = async (text) => {
        if (!text.trim()) return;
        input.value = '';
        keep();
        if (await send(ext, 'add', id, text, groupId || null)) return;
        // Not saved: it comes back, before anything typed since.
        input.value = [text.trim(), input.value].filter(Boolean).join(' ');
        keep();
      };
      input.addEventListener('input', keep);
      input.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' || ev.isComposing) return;
        ev.preventDefault();
        add(input.value);
      });
      // A pasted list becomes one item per line.
      input.addEventListener('paste', (ev) => {
        const text = ev.clipboardData.getData('text/plain');
        if (!text.trim().includes('\n')) return;
        ev.preventDefault();
        add(`${input.value}${text}`);
      });
      const plus = el('button', { type: 'button', class: 'checklists-icon', 'aria-label': ext.t('addItem'), onclick: () => add(input.value), text: '+' });
      plus.addEventListener('pointerdown', (ev) => ev.preventDefault()); // the field keeps the focus
      return { input, node: el('div', { class: 'checklists-add' }, input, plus) };
    }

    function makeSection(groupId) {
      const head = groupId ? el('button', { type: 'button', class: 'checklists-group-head' }) : null;
      const rows = el('ul', { class: 'checklists-items' });
      const add = addRow(groupId);
      let group = null;
      head?.addEventListener('click', async () => {
        const res = await send(ext, 'collapseGroup', id, groupId, !group.collapsed);
        if (res) show(res);
      });
      const update = (next) => {
        group = next;
        const items = itemsIn(list, groupId);
        const closed = !!group?.collapsed;
        if (head) {
          head.setAttribute('aria-expanded', String(!closed));
          fill(head, el('span', { class: 'checklists-fold', 'aria-hidden': 'true', text: closed ? '▸' : '▾' }), el('span', { class: 'checklists-group-title', text: groupTitle(ext, group) }), count(ext, items));
        }
        const label = group ? ext.t('addToGroup', { group: groupTitle(ext, group) }) : ext.t('addItem');
        add.input.placeholder = label;
        add.input.setAttribute('aria-label', label);
        fill(rows, items.map(itemRow));
        rows.classList.toggle('hidden', closed || !items.length);
        add.node.classList.toggle('hidden', closed);
      };
      return { node: el('section', { class: 'checklists-section' }, head, rows, add.node), update };
    }

    function paint() {
      if (!ext.live() || !list) return;
      for (const item of list.items) if (checking.has(item.id)) item.done = checking.get(item.id);
      ext.setTitle(titleOf(ext, list));
      fill(top, bar(ext, list.items), count(ext, list.items));
      const ids = ['', ...list.groups.map((g) => g.id)];
      for (const key of ids) if (!sections.has(key)) sections.set(key, makeSection(key));
      for (const key of ids) sections.get(key).update(list.groups.find((g) => g.id === key));
      if (shape === ids.join()) return;
      shape = ids.join();
      fill(root, top, ids.map((key) => sections.get(key).node));
    }

    function show(next) {
      list = next;
      paint();
    }

    let closing = false;
    await follow(ext, (lists) => {
      const next = lists.find((l) => l.id === id);
      if (next) return show(next);
      if (closing) return;
      closing = true;
      gone(ext, id);
    });
  }

  // Loads the checklist for a screen that edits it: null when it (or the screen) is gone.
  async function loadOne(ext) {
    ext.fill(ext.root, ext.spinner());
    let list;
    try {
      list = (await loadLists(ext)).find((l) => l.id === ext.params.id);
    } catch (err) {
      if (ext.live()) ext.fill(ext.root, ext.empty(ext.errorText(err)));
      return null;
    }
    if (!ext.live()) return null;
    if (!list) gone(ext, ext.params.id);
    return list || null;
  }

  // ---------- One item: text, description and group ----------

  async function renderItem(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('phone.item'));
    const list = await loadOne(ext);
    if (!list) return;
    const item = list.items.find((i) => i.id === ext.params.item);
    if (!item) return gone(ext, '');

    const text = el('textarea', { rows: 2, maxlength: 1000 });
    text.value = item.text;
    const desc = el('textarea', { rows: 5, maxlength: 4000 });
    desc.value = item.desc || '';
    const group = el('select', {}, new Option(ext.t('phone.noGroup'), ''), list.groups.map((g) => new Option(groupTitle(ext, g), g.id)));
    group.value = item.group || '';

    let busy = false;
    const run = async (fn) => {
      if (busy) return;
      busy = true;
      save.disabled = true;
      const ok = await fn();
      busy = false;
      if (!ext.live()) return;
      if (ok) ext.back();
      else changed();
    };
    const [, save] = ext.actions([
      { label: ext.t('phone.cancel'), onclick: () => ext.back() },
      {
        label: ext.t('phone.save'),
        primary: true,
        onclick: () =>
          run(async () => {
            const reworded = text.value.trim() !== item.text || desc.value.trim() !== (item.desc || '');
            if (reworded && !(await send(ext, 'edit', list.id, item.id, text.value, desc.value))) return false;
            return group.value === (item.group || '') || send(ext, 'move', list.id, item.id, null, group.value || null);
          }),
      },
    ]);
    // Without text the item would go away: that is what the button below is for.
    const changed = () => (save.disabled = busy || !text.value.trim());
    text.addEventListener('input', changed);
    fill(
      root,
      el(
        'div',
        { class: 'agent-form' },
        ext.field(ext.t('itemText'), text),
        ext.field(ext.t('phone.desc'), desc),
        list.groups.length ? ext.field(ext.t('phone.group'), group) : null,
        el('button', { type: 'button', class: 'link danger', onclick: () => run(() => send(ext, 'remove', list.id, item.id)), text: ext.t('remove') }),
      ),
    );
  }

  // ---------- The title, the groups, uncheck all and delete ----------
  // The names save when you leave the field, or the screen.

  async function renderOptions(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('phone.options'));
    let list = await loadOne(ext);
    if (!list) return;
    let fields = []; // { input, saved, op, args }

    function nameField(value, placeholder, op, ...args) {
      const input = el('input', { type: 'text', maxlength: 200, autocomplete: 'off', placeholder, 'aria-label': placeholder });
      input.value = value;
      const field = { input, saved: value, op, args };
      input.addEventListener('change', () => flush([field]));
      fields.push(field);
      return input;
    }

    async function flush(which = fields) {
      await Promise.all(
        which.map(async (f) => {
          const next = f.input.value.trim();
          const before = f.saved;
          if (next === before) return;
          f.saved = next;
          const res = await send(ext, f.op, list.id, ...f.args, next);
          if (res) list = res;
          else f.saved = before;
        }),
      );
    }
    ext.onLeave(() => flush());

    // The names typed are saved first: painting again would lose them.
    const change = async (op, ...args) => {
      await flush();
      const res = await send(ext, op, list.id, ...args);
      if (!res || !ext.live()) return null;
      list = res;
      paint();
      return res;
    };

    function paint() {
      fields = [];
      const groups = list.groups.map((g) =>
        el(
          'div',
          { class: 'checklists-group-edit' },
          nameField(g.title, ext.t('untitledGroup'), 'renameGroup', g.id),
          el('button', { type: 'button', class: 'checklists-icon', 'aria-label': ext.t('removeGroup'), title: ext.t('removeGroup'), onclick: () => ext.confirm(ext.t('phone.removeGroupConfirm', { group: groupTitle(ext, g) })) && change('removeGroup', g.id), text: '×' }),
        ),
      );
      const addGroup = async () => {
        if (await change('addGroup', '')) fields.at(-1).input.focus();
      };
      const remove = async () => {
        if (!ext.confirm(ext.t('confirmDelete', { title: titleOf(ext, list) }))) return;
        fields = []; // nothing left to save
        deleted.add(list.id);
        if (!(await send(ext, 'delete', list.id))) deleted.delete(list.id);
        else if (ext.live()) ext.back(); // to the checklist, which closes too
      };
      fill(
        root,
        el(
          'div',
          { class: 'agent-form' },
          ext.field(ext.t('phone.title'), nameField(list.title, ext.t('untitled'), 'rename')),
          el('div', { class: 'field' }, el('span', { class: 'field-label', text: ext.t('phone.groups') }), groups, el('button', { type: 'button', onclick: addGroup, text: `+ ${ext.t('newGroup')}` })),
          countDone(list.items) ? el('button', { type: 'button', onclick: async () => (await change('uncheckAll')) && ext.back(), text: ext.t('uncheckAll') }) : null,
          el('button', { type: 'button', class: 'link danger', onclick: remove, text: ext.t('delete') }),
        ),
      );
    }
    paint();
  }

  const SCREENS = { new: renderNew, list: renderList, item: renderItem, options: renderOptions };

  MiniOfficePhone.extension({
    render: (ext) => (SCREENS[ext.view] || renderLists)(ext),

    // How many items are left to check in the office.
    async summary(ext) {
      const n = (await loadLists(ext)).reduce((sum, l) => sum + l.items.length - countDone(l.items), 0);
      return n ? ext.t(n === 1 ? 'phone.sumOne' : 'phone.sumMany', { n }) : '';
    },
  });
})();
