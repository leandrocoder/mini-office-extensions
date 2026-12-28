// Checklists extension, window part. The same content shows in two places:
// - the panel on the right of the conversation (ext.panel, newer apps): one checklist at a time,
//   of the office of the open conversation, with a picker on top;
// - its own screen: the checklists of the office on the left, the open one on the right.
//
// Every change goes to main.js as one small operation and comes back as a 'changed' event, also
// when an agent made it. A repaint keeps the focus and what is being typed.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;

  let all = {}; // cwd -> checklists, newest first
  let loaded = false;
  const picked = new Map(); // office -> id of its open checklist, the same in the panel and on the screen
  const drafts = new Map(); // checklist id + group id -> new item being typed
  let editing = null; // { id, text, desc } of the item being changed, with what is typed so far
  let painting = false; // a repaint takes the focused field out: that is not the user leaving it

  let pressing = false; // the pointer is down: a repaint now would lose the click
  let pending = false; // a repaint is waiting for that click

  const canPanel = () => !!ext.panel && ext.panel.available();
  const listsOf = (cwd) => all[cwd] || [];
  const openList = (cwd) => listsOf(cwd).find((l) => l.id === picked.get(cwd)) || listsOf(cwd)[0] || null;
  const titleOf = (list) => list.title || t('untitled');
  const countDone = (items) => items.filter((i) => i.done).length;
  const doneOf = (list) => countDone(list.items);
  const countOf = (list) => `${doneOf(list)}/${list.items.length}`;
  const groupTitle = (group) => group.title || t('untitledGroup');
  // The items of a group, or without it the ones out of any group.
  const itemsIn = (list, groupId) => list.items.filter((i) => (i.group || '') === (groupId || ''));
  const draftKey = (list, groupId) => `${list.id}:${groupId || ''}`;
  const TYPING = 'input:not([type="checkbox"]), textarea';
  const whoName = (id, name) => (id === 'me' ? ext.me().name : ext.agents.get(id)?.name || name || '?');

  const screenOffice = () => {
    const cwd = ext.offices.current?.() || ext.agents.active()?.cwd;
    return ext.offices.list().some((o) => o.cwd === cwd) ? cwd : null;
  };
  const panelOffice = () => ext.agents.active()?.cwd || screenOffice();

  // ---------- Changes ----------

  function failed(err) {
    console.error('[checklists]', err);
    ext.ui.toast?.({ text: t('saveFailed'), tone: 'error' });
    paint();
  }

  // One operation on a checklist. The event repaints; an answer of null means it was gone already.
  const send = (op, cwd, id, ...args) => ext.invoke(op, cwd, id, ...args).then((res) => (res || paint(), res), failed);

  async function newList(cwd) {
    const list = await ext.invoke('create', cwd, '').catch(failed);
    if (!list) return;
    picked.set(cwd, list.id);
    paint();
    // The place the user is in: the one with the button they clicked.
    const root = roots.find((r) => r.node.isConnected && r.office() === cwd);
    root?.node.querySelector('[data-key="title"]')?.focus();
  }

  async function newGroup(cwd, list, root) {
    const res = await send('addGroup', cwd, list.id, '');
    if (!res) return;
    paint();
    root?.querySelector(`[data-key="group:${res.groups.at(-1).id}"]`)?.focus();
  }

  async function removeList(cwd, list) {
    if (!(await ext.ui.confirm(t('confirmDelete', { title: titleOf(list) })))) return;
    for (const key of [...drafts.keys()]) if (key.startsWith(`${list.id}:`)) drafts.delete(key);
    send('delete', cwd, list.id);
  }

  function pick(cwd, id) {
    picked.set(cwd, id);
    editing = null;
    paint();
  }

  // ---------- Drawing ----------

  function iconButton(cls, text, label, onClick) {
    const b = button(`ck-icon ${cls}`, text, onClick, label);
    b.setAttribute('aria-label', label);
    return b;
  }

  function field(tag, cls, key, value, placeholder) {
    const input = el(tag, cls);
    input.dataset.key = key;
    input.value = value;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    return input;
  }

  // Enter saves, Esc gives up, and leaving the field saves.
  function onDone(input, save, cancel) {
    let over = false;
    const finish = (fn) => {
      if (over || painting) return;
      over = true;
      fn();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.isComposing || (ev.key !== 'Enter' && ev.key !== 'Escape')) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(ev.key === 'Enter' ? save : cancel);
    });
    input.addEventListener('blur', () => finish(save));
  }

  let dragged = null; // id of the item or group being dragged

  // A handle to drag a row by. onArrow(-1 or 1) is the arrow keys on it.
  function gripFor(key, label, id, text, row, onArrow) {
    const grip = iconButton('ck-grip', '⠿', label, () => {});
    grip.dataset.key = key;
    grip.draggable = true;
    grip.addEventListener('dragstart', (ev) => {
      dragged = id;
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', text);
      ev.dataTransfer.setDragImage(row(), 10, 10);
      row().classList.add('dragging');
    });
    grip.addEventListener('dragend', () => {
      dragged = null;
      paint();
    });
    grip.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
      ev.preventDefault();
      onArrow(ev.key === 'ArrowUp' ? -1 : 1);
    });
    return grip;
  }

  // One step up or down. Past the first or the last item of a group, it goes to the group next to it.
  function stepItem(cwd, list, item, by) {
    const items = itemsIn(list, item.group);
    const at = items.indexOf(item);
    const move = (beforeId, groupId) => send('move', cwd, list.id, item.id, beforeId, groupId);
    if (items[at + by]) return move(items[by < 0 ? at - 1 : at + 2]?.id, item.group);
    const groups = [undefined, ...list.groups.map((g) => g.id)];
    const next = groups.indexOf(item.group) + by;
    if (next < 0 || next >= groups.length) return;
    // A collapsed group opens, so the item doesnt vanish from under the keyboard.
    if (list.groups[next - 1]?.collapsed) send('collapseGroup', cwd, list.id, groups[next], false);
    move(by < 0 ? undefined : itemsIn(list, groups[next])[0]?.id, groups[next]);
  }

  // The text and the description, changed together. Enter saves (Shift+Enter is a new line in the
  // description), Esc gives up, and leaving both fields saves.
  function itemEditor(cwd, list, item) {
    const draft = editing;
    const form = el('div', 'ck-form');
    const text = field('input', 'ck-edit', `edit:${item.id}`, draft.text, t('itemText'));
    const desc = field('textarea', 'ck-edit ck-edit-desc', `desc:${item.id}`, draft.desc, t('itemDesc'));
    desc.rows = 2;
    text.addEventListener('input', () => (draft.text = text.value));
    desc.addEventListener('input', () => (draft.desc = desc.value));
    const finish = (save) => {
      if (painting || editing !== draft) return;
      editing = null;
      paint();
      if (save && (draft.text.trim() !== item.text || draft.desc.trim() !== (item.desc || ''))) send('edit', cwd, list.id, item.id, draft.text, draft.desc);
    };
    form.addEventListener('keydown', (ev) => {
      if (ev.isComposing || (ev.key !== 'Enter' && ev.key !== 'Escape')) return;
      if (ev.key === 'Enter' && ev.shiftKey && ev.target === desc) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(ev.key === 'Enter');
    });
    form.addEventListener('focusout', (ev) => !form.contains(ev.relatedTarget) && finish(true));
    form.append(text, desc);
    return form;
  }

  function itemRow(cwd, list, item) {
    const row = el('li', `ck-item${item.done ? ' done' : ''}`);
    row.dataset.item = item.id;

    if (editing?.id === item.id) {
      row.append(itemEditor(cwd, list, item));
      return row;
    }

    const label = el('label', 'ck-check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = item.done;
    box.dataset.key = `check:${item.id}`;
    box.addEventListener('change', () => {
      row.classList.toggle('done', box.checked);
      send('check', cwd, list.id, item.id, box.checked);
    });
    label.append(box, el('span', 'ck-text', item.text));
    if (item.done && item.doneBy) label.title = t('checkedBy', { name: whoName(item.doneBy, item.doneByName) });

    const grip = gripFor(`grip:${item.id}`, t('move'), item.id, item.text, () => row, (by) => stepItem(cwd, list, item, by));
    const body = el('div', 'ck-body');
    body.append(label);
    if (item.desc) body.append(el('div', 'ck-desc', item.desc));

    const startEdit = () => {
      editing = { id: item.id, text: item.text, desc: item.desc || '' };
      const root = row.closest('.ck-root');
      paint();
      const input = root?.querySelector(`[data-key="edit:${item.id}"]`);
      input?.focus();
      input?.select();
    };
    row.append(
      grip,
      body,
      iconButton('ck-pencil', '✎', t('edit'), startEdit),
      iconButton('ck-remove', '×', t('remove'), () => send('remove', cwd, list.id, item.id)),
    );
    return row;
  }

  function addField(cwd, list, group) {
    const draft = draftKey(list, group?.id);
    const input = field('input', 'ck-add', `add:${group?.id || ''}`, drafts.get(draft) || '', group ? t('addToGroup', { group: groupTitle(group) }) : t('addItem'));
    const add = (text) => {
      drafts.delete(draft);
      input.value = '';
      send('add', cwd, list.id, text, group?.id).then((res) => {
        const last = res && [...document.querySelectorAll(`[data-item="${res.items.at(-1)?.id}"]`)].pop();
        last?.closest('.ck-section')?.querySelector('.ck-add')?.scrollIntoView({ block: 'nearest' });
      });
    };
    input.addEventListener('input', () => drafts.set(draft, input.value));
    input.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing) return;
      ev.preventDefault();
      if (input.value.trim()) add(input.value);
    });
    // A pasted list becomes one item per line.
    input.addEventListener('paste', (ev) => {
      const text = ev.clipboardData.getData('text/plain');
      if (!text.trim().includes('\n')) return;
      ev.preventDefault();
      add(`${input.value}${text}`);
    });
    return input;
  }

  function groupHead(cwd, list, group, section) {
    const head = el('div', 'ck-group-head');
    const items = itemsIn(list, group.id);
    const at = list.groups.indexOf(group);
    const grip = gripFor(`group-grip:${group.id}`, t('moveGroup'), group.id, groupTitle(group), section, (by) => {
      if (list.groups[at + by]) send('moveGroup', cwd, list.id, group.id, list.groups[by < 0 ? at - 1 : at + 2]?.id);
    });
    const title = field('input', 'ck-group-title', `group:${group.id}`, group.title, t('untitledGroup'));
    onDone(title, () => {
      if (title.value.trim() !== group.title) send('renameGroup', cwd, list.id, group.id, title.value);
      const add = section().querySelector('.ck-add'); // none when collapsed
      if (document.activeElement === title) add ? add.focus() : title.blur();
      paint();
    }, () => {
      title.value = group.title;
      title.blur();
      paint();
    });
    const full = items.length && countDone(items) === items.length;
    const fold = iconButton('ck-fold', group.collapsed ? '▸' : '▾', t(group.collapsed ? 'expandGroup' : 'collapseGroup', { group: groupTitle(group) }), () =>
      send('collapseGroup', cwd, list.id, group.id, !group.collapsed),
    );
    fold.dataset.key = `fold:${group.id}`;
    fold.setAttribute('aria-expanded', String(!group.collapsed));
    head.append(
      grip,
      fold,
      title,
      el('span', `ck-count${full ? ' full' : ''}`, `${countDone(items)}/${items.length}`),
      iconButton('ck-remove', '×', t('removeGroup'), () => send('removeGroup', cwd, list.id, group.id)),
    );
    return head;
  }

  // The items of one group with its title, or without a group the ones out of any.
  function section(cwd, list, group) {
    const collapsed = !!group?.collapsed;
    const node = el('section', `ck-section${group ? ' ck-group' : ''}`);
    const box = el('ul', 'ck-items');
    if (!collapsed) box.append(...itemsIn(list, group?.id).map((item) => itemRow(cwd, list, item)));
    if (group) node.append(groupHead(cwd, list, group, () => node));
    if (!collapsed) node.append(box, addField(cwd, list, group));

    // Where what is dragged would fall. An item: before the row under the pointer, or at the end of
    // this group. A group: before or after this one.
    const upper = (n, ev) => ev.clientY < n.getBoundingClientRect().top + n.offsetHeight / 2;
    const target = (ev) => [...box.children].find((row) => upper(row, ev));
    const clear = () => [node, ...box.children].forEach((n) => n.classList.remove('drop-before', 'drop-after'));
    const itemOver = () => list.items.some((i) => i.id === dragged);
    const groupOver = () => list.groups.some((g) => g.id === dragged);
    const groupBefore = (ev) => (group && upper(node, ev) ? group : list.groups[list.groups.indexOf(group) + 1]);
    node.addEventListener('dragover', (ev) => {
      if (!itemOver() && !groupOver()) return;
      ev.preventDefault();
      clear();
      if (groupOver()) return node.classList.add(group && upper(node, ev) ? 'drop-before' : 'drop-after');
      const row = target(ev);
      if (row) row.classList.add('drop-before');
      else (box.lastElementChild || node).classList.add('drop-after');
    });
    node.addEventListener('dragleave', (ev) => !node.contains(ev.relatedTarget) && clear());
    node.addEventListener('drop', (ev) => {
      if (!itemOver() && !groupOver()) return;
      ev.preventDefault();
      const id = dragged;
      clear();
      const before = groupOver() ? groupBefore(ev)?.id : target(ev)?.dataset.item;
      if (before === id) return;
      if (groupOver()) send('moveGroup', cwd, list.id, id, before);
      else send('move', cwd, list.id, id, before, group?.id);
    });
    return node;
  }

  function checklist(cwd, list, inPanel) {
    const main = el('div', 'ck-main');
    const done = doneOf(list);
    const total = list.items.length;

    const head = el('div', 'ck-head');
    const title = field('input', 'ck-title', 'title', list.title, t('untitled'));
    onDone(title, () => {
      if (title.value.trim() !== list.title) send('rename', cwd, list.id, title.value);
      if (document.activeElement === title) main.querySelector('.ck-add')?.focus();
      paint();
    }, () => {
      title.value = list.title;
      title.blur();
      paint();
    });
    head.append(title);
    if (done) head.append(iconButton('', '⟲', t('uncheckAll'), () => send('uncheckAll', cwd, list.id)));
    if (!inPanel && canPanel() && panelOffice() === cwd) head.append(button('hub-action', t('openBeside'), () => ext.panel.open()));
    head.append(iconButton('ck-delete', '🗑', t('delete'), () => removeList(cwd, list)));

    const info = el('div', 'ck-info');
    const bar = el('div', `ck-bar${total && done === total ? ' full' : ''}`);
    const fill = el('span');
    fill.style.width = `${total ? (done / total) * 100 : 0}%`;
    bar.append(fill);
    info.append(bar, el('span', 'ck-count', countOf(list)), el('span', 'ck-by', t('by', { name: whoName(list.author, list.authorName), when: ext.ui.when(list.createdAt) })));

    const addGroup = button('ck-new-group', `+ ${t('newGroup')}`, () => newGroup(cwd, list, main.closest('.ck-root')));
    addGroup.dataset.key = 'new-group';
    main.append(head, info, section(cwd, list), ...list.groups.map((group) => section(cwd, list, group)), addGroup);
    return main;
  }

  // The panel picks the checklist from a menu on top; the screen has the list on the left.
  function picker(cwd, list) {
    const bar = el('div', 'ck-picker');
    const select = el('select');
    select.dataset.key = 'picker';
    select.setAttribute('aria-label', t('pick'));
    for (const l of listsOf(cwd)) {
      const option = el('option', '', `${titleOf(l)} (${countOf(l)})`);
      option.value = l.id;
      select.append(option);
    }
    select.value = list.id;
    select.addEventListener('change', () => pick(cwd, select.value));
    bar.append(select, iconButton('ck-new', '+', t('new'), () => newList(cwd)));
    return bar;
  }

  function sideList(cwd, open) {
    const side = el('nav', 'ck-side');
    side.append(button('hub-action', `+ ${t('new')}`, () => newList(cwd)));
    for (const l of listsOf(cwd)) {
      const row = button(`ck-row${l === open ? ' on' : ''}`, '', () => pick(cwd, l.id));
      row.dataset.key = `row:${l.id}`;
      if (l === open) row.setAttribute('aria-current', 'true');
      const full = l.items.length && doneOf(l) === l.items.length;
      row.append(el('span', 'ck-row-title', titleOf(l)), el('span', `ck-count${full ? ' full' : ''}`, countOf(l)));
      side.append(row);
    }
    return side;
  }

  function draw(root) {
    const { node, inPanel } = root;
    const cwd = root.office();
    const list = cwd && openList(cwd);
    if (!loaded) return node.replaceChildren();
    if (!cwd) return node.replaceChildren(el('p', 'ck-empty', t('noOffice')));
    if (!list) {
      const empty = el('div', 'ck-empty');
      empty.append(el('p', '', t('none')), button('hub-action', `+ ${t('new')}`, () => newList(cwd)));
      return node.replaceChildren(empty);
    }
    node.replaceChildren(inPanel ? picker(cwd, list) : sideList(cwd, list), checklist(cwd, list, inPanel));
  }

  // Draws again, keeping the scroll, the focus and what is being typed.
  function repaint(root) {
    if (!root.node.isConnected) return;
    const active = root.node.contains(document.activeElement) ? document.activeElement : null;
    const key = active?.dataset.key;
    const typed = active?.matches(TYPING) ? { value: active.value, from: active.selectionStart, to: active.selectionEnd } : null;
    const list = root.node.dataset.list;
    const scroll = root.node.querySelector('.ck-main')?.scrollTop || 0;
    draw(root);
    root.node.dataset.list = openList(root.office())?.id || '';
    if (root.node.dataset.list !== list) return;
    const main = root.node.querySelector('.ck-main');
    if (main) main.scrollTop = scroll;
    const next = key && [...root.node.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key);
    if (!next) return;
    if (typed) next.value = typed.value;
    next.focus({ preventScroll: true });
    if (typed) next.setSelectionRange(typed.from, typed.to);
  }

  const makeRoot = (inPanel, office) => ({ node: el('div', `ck-root ${inPanel ? 'ck-in-panel' : 'ck-screen'}`), inPanel, office });
  const panelRoot = makeRoot(true, panelOffice);
  const screenRoot = makeRoot(false, screenOffice);
  const roots = [panelRoot, screenRoot];

  function paint() {
    if (painting || dragged) return; // the end of the drag paints
    if (pressing) return void (pending = true);
    pending = false;
    painting = true;
    try {
      roots.forEach(repaint);
    } finally {
      painting = false;
    }
    ext.agentBar.refresh();
  }

  // Leaving a field saves it and paints, and so does an agent: both wait for the click in progress.
  let releaseTimer = null;
  for (const { node } of roots) {
    node.addEventListener(
      'pointerdown',
      (ev) => {
        clearTimeout(releaseTimer); // the last click's, still waiting on a busy computer
        pressing = !ev.target.closest('select');
      },
      true,
    );
    node.addEventListener('click', () => (pressing = false), true);
  }
  const released = () => {
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => {
      pressing = false;
      if (pending) paint();
    });
  };
  for (const name of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(name, released);
    ext.onDispose(() => window.removeEventListener(name, released));
  }

  function show(root, body) {
    body.append(root.node);
    paint();
  }

  // ---------- Places ----------

  ext.view.set({ title: () => t('title'), render: (body) => show(screenRoot, body) });
  ext.panel?.set({
    title: () => t('title'),
    render: (body) => show(panelRoot, body),
    leave: () => (editing = null),
  });

  // Beside the conversation, or the screen when the app has no panel (or it was turned off).
  const openBeside = () => (canPanel() ? ext.panel.open() : ext.view.open());

  ext.agentBar.add((agent) => {
    const lists = listsOf(agent.cwd);
    const list = lists.length && openList(agent.cwd);
    return [
      {
        icon: '☑',
        label: list ? countOf(list) : t('title'),
        title: list ? `${t('title')}: ${titleOf(list)}` : t('title'),
        on: canPanel() ? ext.panel.isOpen() : undefined,
        run: () => (canPanel() ? ext.panel.toggle() : ext.view.open()),
      },
    ];
  });

  ext.palette.add(() => {
    const cwd = panelOffice();
    const run = (fn) => () => {
      openBeside();
      fn?.();
    };
    return [
      { icon: '☑', label: t('palette.open'), run: run() },
      ...(cwd ? [{ icon: '☑', label: t('palette.new'), run: run(() => newList(cwd)) }] : []),
      ...listsOf(cwd).map((l) => ({ icon: '☑', label: t('palette.list', { title: titleOf(l) }), hint: countOf(l), run: run(() => pick(cwd, l.id)) })),
    ];
  });

  ext.offices.onChange?.(() => paint());

  ext.on('changed', ({ cwd, lists }) => {
    if (lists.length) all[cwd] = lists;
    else delete all[cwd];
    paint();
  });

  // An agent made one. An open panel goes to it, unless you are typing in it; otherwise a message
  // offers to open it.
  ext.on('created', ({ cwd, id, agentId }) => {
    const list = listsOf(cwd).find((l) => l.id === id);
    if (!list) return;
    const typing = roots.some((r) => r.node.contains(document.activeElement) && document.activeElement.matches(TYPING));
    if (!typing) pick(cwd, id);
    if (!typing && canPanel() && ext.panel.isOpen() && panelOffice() === cwd) return;
    ext.ui.toast?.({
      text: t('created', { name: whoName(agentId, list.authorName) }),
      detail: titleOf(list),
      icon: '☑',
      actions: [
        {
          label: t('open'),
          run: () => {
            if (panelOffice() !== cwd) ext.agents.open(agentId);
            openBeside();
            pick(cwd, id);
          },
        },
      ],
    });
  });

  ext.invoke('state').then((state) => {
    all = state || {};
    loaded = true;
    paint();
  }, failed);
});
