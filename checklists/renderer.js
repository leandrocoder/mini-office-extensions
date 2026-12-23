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
  const drafts = new Map(); // checklist id -> new item being typed
  let editing = null; // id of the item whose text is being changed
  let painting = false; // a repaint takes the focused field out: that is not the user leaving it

  let pressing = false; // the pointer is down: a repaint now would lose the click
  let pending = false; // a repaint is waiting for that click

  const canPanel = () => !!ext.panel && ext.panel.available();
  const listsOf = (cwd) => all[cwd] || [];
  const openList = (cwd) => listsOf(cwd).find((l) => l.id === picked.get(cwd)) || listsOf(cwd)[0] || null;
  const titleOf = (list) => list.title || t('untitled');
  const doneOf = (list) => list.items.filter((i) => i.done).length;
  const countOf = (list) => `${doneOf(list)}/${list.items.length}`;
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

  async function removeList(cwd, list) {
    if (!(await ext.ui.confirm(t('confirmDelete', { title: titleOf(list) })))) return;
    drafts.delete(list.id);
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

  let dragged = null; // id of the item being dragged

  function itemRow(cwd, list, item) {
    const row = el('li', `ck-item${item.done ? ' done' : ''}`);
    row.dataset.item = item.id;

    if (editing === item.id) {
      const input = field('input', 'ck-edit', `edit:${item.id}`, item.text, t('itemText'));
      const close = () => {
        editing = null;
        paint();
      };
      onDone(input, () => {
        const text = input.value;
        close();
        if (text.trim() !== item.text) send('edit', cwd, list.id, item.id, text);
      }, close);
      row.append(input);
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

    // Drag by the handle, or the arrow keys on it.
    const grip = iconButton('ck-grip', '⠿', t('move'), () => {});
    grip.dataset.key = `grip:${item.id}`;
    grip.draggable = true;
    grip.addEventListener('dragstart', (ev) => {
      dragged = item.id;
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', item.text);
      ev.dataTransfer.setDragImage(row, 10, 10);
      row.classList.add('dragging');
    });
    grip.addEventListener('dragend', () => {
      dragged = null;
      paint();
    });
    grip.addEventListener('keydown', (ev) => {
      const at = list.items.indexOf(item);
      if (ev.key === 'ArrowUp' && at > 0) send('move', cwd, list.id, item.id, list.items[at - 1].id);
      else if (ev.key === 'ArrowDown' && at < list.items.length - 1) send('move', cwd, list.id, item.id, list.items[at + 2]?.id);
      else return;
      ev.preventDefault();
    });

    const startEdit = () => {
      editing = item.id;
      const root = row.closest('.ck-root');
      paint();
      const input = root?.querySelector(`[data-key="edit:${item.id}"]`);
      input?.focus();
      input?.select();
    };
    row.append(
      grip,
      label,
      iconButton('ck-pencil', '✎', t('edit'), startEdit),
      iconButton('ck-remove', '×', t('remove'), () => send('remove', cwd, list.id, item.id)),
    );
    return row;
  }

  function itemsBox(cwd, list) {
    const box = el('ul', 'ck-items');
    box.append(...list.items.map((item) => itemRow(cwd, list, item)));
    // Where a dragged item would fall: before the row under the pointer, or at the end.
    const target = (ev) => [...box.children].find((row) => ev.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2);
    const clear = () => box.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
    const mine = () => list.items.some((i) => i.id === dragged);
    box.addEventListener('dragover', (ev) => {
      if (!mine()) return;
      ev.preventDefault();
      clear();
      const row = target(ev);
      if (row) row.classList.add('drop-before');
      else box.lastElementChild?.classList.add('drop-after');
    });
    box.addEventListener('dragleave', (ev) => !box.contains(ev.relatedTarget) && clear());
    box.addEventListener('drop', (ev) => {
      if (!mine()) return;
      ev.preventDefault();
      const id = dragged;
      const before = target(ev)?.dataset.item;
      clear();
      if (before !== id) send('move', cwd, list.id, id, before);
    });
    return box;
  }

  function addField(cwd, list) {
    const input = field('input', 'ck-add', 'add', drafts.get(list.id) || '', t('addItem'));
    const add = (text) => {
      drafts.delete(list.id);
      input.value = '';
      send('add', cwd, list.id, text).then((res) => {
        const last = res && [...document.querySelectorAll(`[data-item="${res.items.at(-1)?.id}"]`)].pop();
        last?.closest('.ck-main')?.querySelector('.ck-add')?.scrollIntoView({ block: 'nearest' });
      });
    };
    input.addEventListener('input', () => drafts.set(list.id, input.value));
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

    main.append(head, info, itemsBox(cwd, list), addField(cwd, list));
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
    const typed = active?.matches('input:not([type="checkbox"])') ? { value: active.value, from: active.selectionStart, to: active.selectionEnd } : null;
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
    const typing = roots.some((r) => r.node.contains(document.activeElement) && document.activeElement.matches('input:not([type="checkbox"])'));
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
