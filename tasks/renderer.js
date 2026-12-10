// Tasks extension, window part: its own screen (icon on the left bar) with the board of the
// picked office in the center. On the left the Backlog (cards nobody has yet), on the right one
// row per person (you and each agent of the office) with To do, In progress, Ready to review and
// Done. Click a card to open it (details, repeat, GitHub trigger, hand-off), double click to
// rename, drag to move, "Start" hands it to the agent of its row.
//
// Also: the office's task settings (automatic queue, Jira filter) and the Jira connection behind
// the gear on the board, a tile, a box and the points in the office panel, "Board: <office>" in
// the palette (⌘P) and card hits in the search. A card's History and the board's Deleted list
// read the office's log (main.js), where every move says who made it.
// The data and everything that moves cards by itself is in main.js.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const appT = ext.appT;

  // ---------- State (a copy of main.js's, kept up to date by its events) ----------

  let boards = {}; // cwd -> cards
  let starting = new Set(); // ids of cards being handed to an agent
  let pending = []; // offices with a task not done
  let officeSettings = {}; // cwd -> { autoQueue?, jira? }
  let loaded = false;

  let selected = null; // office shown on the screen
  let mode = 'board'; // 'board' | 'settings'
  let body = null; // the screen body while it is open
  let filterOpen = false;
  const filters = new Map(); // cwd -> ids of the rows picked in the filter (empty = all)
  const collapsed = new Set(); // "cwd\0person" of the rows closed on the board
  let addTo = ''; // who gets the next card added on the board ('' = Backlog)
  let addDraft = ''; // the text in the new task box
  let addCaret = null; // [start, end] while the box has the focus (the app empties the screen
  // before painting it again, so the old box cant be asked)
  // Scroll of the board's lists, kept while you scroll: the app empties the screen before
  // painting it again, so it can't be read from the old one. cwd -> Map(list key -> scrollTop)
  const scrolls = new Map();
  let draggingCard = null; // id of the card being dragged

  const cardsOf = (cwd) => boards[cwd] || [];
  const meName = () => ext.me().name;

  function keepOffices() {
    ext.offices.keep(pending, { label: t('office.leftoverTasks'), open: openBoard });
  }

  function setBoard(cwd, cards) {
    if (cards.length) boards[cwd] = cards;
    else delete boards[cwd];
  }

  function paintBadge() {
    const running = Object.values(boards).flat().filter((c) => c.run && ['queued', 'running', 'waiting'].includes(c.run.state)).length;
    ext.view.setBadge(running || '');
  }

  async function loadState() {
    const s = await ext.invoke('state');
    boards = s.boards || {};
    starting = new Set(s.starting || []);
    pending = s.pending || [];
    officeSettings = s.offices || {};
    loaded = true;
    keepOffices();
    paintBadge();
    ext.hub.refresh();
    refresh();
  }

  // Pushes from main.js per office. The answer of a change made here is older than a push that
  // came while it was on the way, so it is dropped then (see boardDo).
  const pushes = new Map(); // cwd -> count

  function applyPush({ cwd, cards, starting: ids, pending: cwds }) {
    pushes.set(cwd, (pushes.get(cwd) || 0) + 1);
    setBoard(cwd, cards);
    if (ids) starting = new Set(ids);
    if (cwds) {
      pending = cwds;
      keepOffices();
    }
    paintBadge();
    ext.hub.refresh();
    refresh();
  }

  ext.on('changed', applyPush);
  ext.on('updated', applyPush);
  ext.on('officeSettings', ({ cwd, settings }) => {
    officeSettings[cwd] = settings;
    if (mode === 'settings' && selected === cwd && isShown()) refresh();
  });

  // ---------- Screen ----------

  const isShown = () => body && ext.view.isOpen();
  // The app's office switcher (top bar): the screen shows the picked office. Older apps have
  // none, and then the side bar lists the offices.
  const globalOffice = typeof ext.offices.current === 'function';
  const globalPick = () => {
    const cwd = ext.offices.current();
    return ext.offices.list().some((o) => o.cwd === cwd) ? cwd : null;
  };

  function pickOffice() {
    if (globalOffice) return globalPick();
    const offices = ext.offices.list().map((o) => o.cwd);
    if (selected && offices.includes(selected)) return selected;
    const current = ext.agents.active()?.cwd;
    return offices.includes(current) ? current : offices[0] || null;
  }

  // Opens the screen on one office.
  function openBoard(cwd, { settings = false } = {}) {
    if (cwd && selected !== cwd) filterOpen = false;
    if (cwd) selected = cwd;
    if (cwd && globalOffice) ext.offices.set(cwd);
    mode = settings ? 'settings' : 'board';
    if (ext.view.isOpen()) {
      ext.view.rerender();
      ext.side.rerender();
    } else ext.view.open();
  }

  // Something changed outside: the screen paints again, unless a card is being dragged or renamed.
  // On the board of the same office with the same people, only the Backlog and the rows paint
  // again (the bar, with the box being typed in and the open filter, stays as it is).
  function refresh() {
    ext.side.rerender();
    if (!isShown()) return;
    if (draggingCard || body.querySelector('.card-edit')) return;
    if (mode === 'settings' && body.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
    const board = body.querySelector('#board');
    const cwd = pickOffice();
    if (mode === 'board' && board && board.dataset.cwd === cwd) {
      const people = peopleOf(cwd);
      if (board.dataset.people === people.map((p) => p.id).join(',')) return paintMain(cwd, board.querySelector('#board-columns'), people);
    }
    ext.view.rerender();
  }

  function renderSide(container) {
    const offices = ext.offices.list();
    if (!offices.length) return container.append(el('p', 'hint', t('noOffice')));
    const current = pickOffice();
    for (const office of offices) {
      const cards = cardsOf(office.cwd);
      const open = cards.filter((c) => c.column !== 'done').length;
      const busy = cards.some((c) => c.run && ['queued', 'running', 'waiting'].includes(c.run.state));
      const row = button(`side-item${office.cwd === current ? ' on' : ''}${busy ? ' busy' : ''}`, '', () => openBoard(office.cwd), office.cwd);
      row.append(el('span', 'tk-side-icon', '▤'), el('span', 'side-item-label', office.name));
      if (open) row.append(el('span', 'side-item-count', String(open)));
      container.append(row);
    }
  }

  function renderScreen(container) {
    body = container;
    labelModal(); // the language may have changed
    selected = pickOffice();
    if (!selected) return container.append(el('p', 'hint', t('noOffice')));
    if (!loaded) return container.append(el('p', 'hint', '…'));
    if (mode === 'settings') return renderSettings(container, selected);
    renderBoard(container, selected);
  }

  // ---------- Board ----------

  const RUN_ICONS = { queued: '⏳', running: '⚙️', waiting: '✋', review: '✅', stopped: '⏹' };

  // The answer of a change on the board, if it is still open on the same office.
  async function boardDo(cwd, request) {
    const seen = pushes.get(cwd) || 0;
    const cards = await request;
    if (Array.isArray(cards) && (pushes.get(cwd) || 0) === seen) setBoard(cwd, cards);
    refresh();
    return cards;
  }

  // The cells of a person's row, in screen order.
  const STAGES = ['todo', 'in_progress', 'review', 'done'];
  const isPersonColumn = (column) => column !== 'todo' && column !== 'done';
  // Cell of a card in its row (main.js sets stage; this covers a card from an older copy).
  const stageOf = (card) => (card.column === 'done' ? 'done' : ['todo', 'in_progress', 'review'].includes(card.stage) ? card.stage : 'todo');

  function peopleOf(cwd) {
    const me = ext.me();
    // Who can get tasks: you, who belong to no office and so show on every board, and the
    // agents of the office.
    const people = [
      { id: 'me', title: `${meName()} (${t('board.meTag')})`, role: appT('me.role'), avatar: me.avatar },
      ...ext.agents.list(cwd).map((a) => ({ id: a.id, title: a.name, agent: a, role: a.profession, avatar: a.avatar })),
    ];
    // main.js only keeps cards with people of the office, so a card of someone the window
    // doesnt know (yet: the list loads after the board) keeps its row instead of jumping to the
    // Backlog.
    const known = new Set(people.map((p) => p.id));
    for (const card of cardsOf(cwd)) {
      if (card.column === 'todo' || card.column === 'done' || known.has(card.column)) continue;
      known.add(card.column);
      const agent = ext.agents.get(card.column);
      people.push({ id: card.column, title: agent?.name || '…', agent: agent || undefined, role: agent?.profession, avatar: agent?.avatar });
    }
    return people;
  }

  function avatarImg(src) {
    const img = el('img');
    img.alt = '';
    img.draggable = false;
    img.src = src;
    return img;
  }

  function renderBoard(container, cwd) {
    const office = ext.offices.get(cwd);
    const root = el('div');
    root.id = 'board';
    root.dataset.cwd = cwd;
    const head = el('div', 'board-head');
    const title = el('h2', '', office.name);
    title.id = 'board-title';
    const where = el('span', '', ext.ui.tildify(cwd));
    where.id = 'board-path';
    where.title = cwd;
    const gear = button('link board-settings-btn', `⚙ ${t('settings.title')}`, () => openBoard(cwd, { settings: true }), t('settings.hint'));
    const trash = button('link board-deleted-btn', `🗑 ${t('board.deleted')}`, () => toggleDeleted(cwd, root), t('board.deletedHint'));
    head.append(title, where, el('span', 'spacer'), trash, gear);

    const people = peopleOf(cwd);
    root.dataset.people = people.map((p) => p.id).join(',');
    if (!filters.has(cwd)) filters.set(cwd, new Set());
    const picked = filters.get(cwd);
    for (const id of picked) if (!people.some((c) => c.id === id)) picked.delete(id); // left the office
    if (addTo && !people.some((p) => p.id === addTo)) addTo = '';

    // The bar: the filter, and the new task box with who gets it. The text being typed is kept
    // in addDraft, so even a full repaint (an agent hired, another office) doesnt lose it.
    const bar = el('div', 'board-bar');
    const filterEl = el('div');
    filterEl.id = 'board-filter';
    renderFilter(filterEl, cwd, people, picked);
    const add = el('input');
    add.id = 'board-add';
    add.type = 'text';
    add.maxLength = 300;
    add.autocomplete = 'off';
    add.placeholder = t('board.add');
    add.value = addDraft;
    const keepCaret = () => (addCaret = [add.selectionStart, add.selectionEnd]);
    add.addEventListener('input', () => {
      addDraft = add.value;
      keepCaret();
    });
    for (const type of ['focus', 'keyup', 'click', 'select']) add.addEventListener(type, keepCaret);
    // A blur because the box left the screen (a repaint) keeps the focus for the new box.
    add.addEventListener('blur', () => setTimeout(() => add.isConnected && (addCaret = null)));
    const assign = el('select');
    assign.id = 'board-add-to';
    assign.title = t('board.addToHint');
    assign.append(new Option(t('board.addToBacklog'), ''), ...people.map((p) => new Option(t('board.addToPerson', { name: p.agent ? p.title : meName() }), p.id)));
    assign.value = addTo;
    assign.addEventListener('change', () => {
      addTo = assign.value;
      add.focus();
    });
    add.addEventListener('keydown', async (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing) return;
      ev.preventDefault();
      const text = add.value.trim();
      if (!text) return;
      add.value = '';
      addDraft = '';
      const column = addTo || 'todo';
      await boardDo(cwd, ext.invoke('add', cwd, text, { column }));
      const list = body?.querySelector(column === 'todo' ? '[data-column="todo"] .cards' : `[data-column="${CSS.escape(column)}"][data-stage="todo"] .cards`);
      if (list) list.scrollTop = list.scrollHeight;
    });
    bar.append(filterEl, add, assign);

    const main = el('div');
    main.id = 'board-columns';
    // scroll doesnt bubble: listen while it goes down. Kept per office (see scrolls).
    main.addEventListener(
      'scroll',
      (ev) => {
        if (ev.target.id === 'board-lanes' || ev.target.classList?.contains('cards')) scrollsOf(cwd).set(scrollKey(ev.target), ev.target.scrollTop);
      },
      true,
    );
    root.append(head, bar, main);
    container.replaceChildren(root);
    paintMain(cwd, main, people);
    if (addCaret) {
      const caret = addCaret;
      add.focus();
      add.setSelectionRange(...caret);
    }
  }

  // ---------- Deleted cards and a card's history (the office's log in main.js) ----------

  const nameOfPerson = (id) => (id === 'me' ? meName() : ext.agents.get(id)?.name || '?');
  // Who did it: you, an agent, the agent's run, a hand-off, Jira or the app.
  function whoText(entry) {
    if (entry.by === 'you') return t('history.you');
    if (entry.by === 'run') return t('history.run', { name: nameOfPerson(entry.agent) });
    if (['handoff', 'jira', 'app'].includes(entry.by)) return t(`history.${entry.by}`);
    return nameOfPerson(entry.by);
  }
  function placeText(place) {
    if (!place || place.column === 'todo') return t('board.backlog');
    if (place.column === 'done') return `${t('board.done')} · ${nameOfPerson(place.doneBy || 'me')}`;
    return `${t(`board.stage.${place.stage || 'todo'}`)} · ${nameOfPerson(place.column)}`;
  }
  function historyText(entry) {
    const who = whoText(entry);
    if (entry.action === 'add') return t('history.added', { who, place: placeText(entry.to) });
    if (entry.action === 'delete') return t('history.deletedBy', { who });
    if (entry.action === 'restore') return t('history.restored', { who, place: placeText(entry.to) });
    return t('history.moved', { who, from: placeText(entry.from), to: placeText(entry.to) });
  }

  async function toggleDeleted(cwd, root) {
    const open = root.querySelector('.board-deleted');
    if (open) return open.remove();
    const panel = el('div', 'board-deleted');
    root.querySelector('.board-bar').after(panel);
    const paint = async () => {
      const list = await ext.invoke('deleted', cwd);
      const head = el('div', 'board-deleted-head');
      head.append(el('strong', '', t('board.deletedTitle')), el('span', 'spacer'), button('link', '×', () => panel.remove(), appT('form.cancel')));
      const rows = list.map((item) => {
        const row = el('div', 'board-deleted-row');
        const text = el('span', 'board-deleted-text');
        text.append(el('span', 'board-deleted-title', item.title), el('span', 'hint', `${t('history.deletedBy', { who: whoText(item) })} · ${placeText(item.from)} · ${ext.ui.when(item.at)}`));
        row.append(
          text,
          button('', t('board.restore'), async () => {
            await boardDo(cwd, ext.invoke('restore', cwd, item.id));
            paint();
          }),
        );
        return row;
      });
      panel.replaceChildren(head, ...(rows.length ? rows : [el('p', 'hint', t('board.deletedEmpty'))]));
    };
    await paint();
  }

  const scrollsOf = (cwd) => {
    if (!scrolls.has(cwd)) scrolls.set(cwd, new Map());
    return scrolls.get(cwd);
  };
  const cellKey = (cell) => `${cell.dataset.column}\0${cell.dataset.stage || ''}\0${cell.dataset.owner || ''}`;
  const scrollKey = (node) => (node.id === 'board-lanes' ? 'lanes' : cellKey(node.parentElement));

  // The Backlog and the rows. A change on the board or in the agents paints only this part, so
  // the box where a task is being typed is never rebuilt.
  function paintMain(cwd, main, people = peopleOf(cwd)) {
    const picked = filters.get(cwd) || new Set();
    // A card of an agent who left is in the Backlog; a finished one, in the row of who did it
    // (yours when that person is not here anymore). The filter only hides rows.
    const known = new Set(people.map((p) => p.id));
    const ownerOf = (card) => {
      if (card.column === 'done') return known.has(card.doneBy) ? card.doneBy : 'me';
      return known.has(card.column) ? card.column : null;
    };
    const cards = cardsOf(cwd);
    const visible = people.filter((p) => !picked.size || picked.has(p.id));

    const backlogCards = cards.filter((card) => ownerOf(card) === null);
    const backlog = renderCell(cwd, { column: 'todo' }, backlogCards, null, 'board-column board-backlog');
    const backlogHead = el('header');
    const backlogLabel = el('div', 'column-label');
    backlogLabel.append(el('span', 'column-name', t('board.backlog')), el('span', 'column-role', t('board.backlogHint')));
    backlogHead.append(backlogLabel, el('span', 'column-count', String(backlogCards.length)));
    backlog.prepend(backlogHead);

    const lanes = el('div');
    lanes.id = 'board-lanes';
    lanes.append(...visible.map((person) => renderLane(cwd, person, cards.filter((card) => ownerOf(card) === person.id))));
    main.replaceChildren(backlog, lanes);
    const scroll = scrollsOf(cwd);
    for (const node of [lanes, ...main.querySelectorAll('.cards')]) node.scrollTop = scroll.get(scrollKey(node)) || 0;
  }

  const BUSY = new Set(['queued', 'running', 'waiting']);

  // The card the agent is on now: the one whose run is going, else the last one it took
  // (activeAt) while it is working. Null when it is not working on a card of the board.
  function nowCard(agent, inProgress) {
    const running = inProgress.find((c) => BUSY.has(c.run?.state));
    if (running) return running;
    if (!agent || (agent.status !== 'working' && agent.status !== 'calling')) return null;
    return inProgress.filter((c) => c.activeAt).sort((a, b) => b.activeAt.localeCompare(a.activeAt))[0] || null;
  }

  // What the agent is doing, live: a status dot, what it is doing now and its current task.
  function laneLive(agent) {
    const box = el('span', 'lane-live');
    const status = agent.status || 'away';
    const dot = el('span', `lane-dot ${status}`);
    box.append(dot, el('span', `lane-status ${status}`, t(`board.agent.${status}`)));
    if (agent.doing) box.append(el('span', 'lane-doing', agent.doing));
    if (agent.task?.text) box.append(el('span', 'lane-task', `📌 ${agent.task.text}`));
    box.title = [t(`board.agent.${status}`), agent.doing, agent.task?.text].filter(Boolean).join(' · ');
    return box;
  }

  const DONE_SHOWN = 5;
  const doneOpen = new Set(); // "cwd\0person" of the Done cells showing every card

  // A person's row: the name (click closes or opens it), what the agent is doing, and the cells.
  function renderLane(cwd, { id, title, agent, role, avatar }, cards) {
    const key = `${cwd}\0${id}`;
    const closed = collapsed.has(key);
    const lane = el('section', `lane${closed ? ' closed' : ''}`);
    lane.dataset.person = id;
    const head = button('lane-head', '', () => {
      if (!collapsed.delete(key)) collapsed.add(key);
      refresh();
    });
    head.setAttribute('aria-expanded', String(!closed));
    head.append(el('span', 'lane-caret', closed ? '▸' : '▾'));
    if (avatar) head.append(avatarImg(avatar));
    const label = el('span', 'column-label');
    const name = el('span', 'column-name', title);
    name.title = title;
    label.append(name);
    if (role) {
      const roleEl = el('span', 'column-role', role);
      roleEl.title = role;
      label.append(roleEl);
    }
    head.append(label);
    if (agent) head.append(laneLive(agent));
    const byStage = Object.fromEntries(STAGES.map((stage) => [stage, cards.filter((card) => stageOf(card) === stage)]));
    // Closed, the row still says how many cards it has in each column.
    const counts = el('span', 'lane-counts');
    if (closed) {
      for (const stage of STAGES) {
        if (!byStage[stage].length) continue;
        counts.append(el('span', `lane-count stage-${stage}`, `${t(`board.stage.${stage}`)} · ${byStage[stage].length}`));
      }
    } else counts.append(el('span', 'column-count', String(cards.length)));
    head.append(counts);
    lane.append(head);
    if (closed) return lane;
    const now = agent ? nowCard(agent, byStage.in_progress) : null;
    const cells = el('div', 'lane-cells');
    for (const stage of STAGES) {
      let shown = byStage[stage];
      let more = null;
      if (stage === 'done') {
        // The latest first; only a few unless opened.
        shown = [...shown].sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
        if (shown.length > DONE_SHOWN) {
          const open = doneOpen.has(key);
          const hidden = shown.length - DONE_SHOWN;
          if (!open) shown = shown.slice(0, DONE_SHOWN);
          more = button('link done-more', open ? t('board.doneLess') : t('board.doneMore', { n: hidden }), () => {
            if (!doneOpen.delete(key)) doneOpen.add(key);
            refresh();
          });
        }
      }
      const cell = renderCell(cwd, stage === 'done' ? { column: 'done', owner: id } : { column: id, stage }, shown, agent, `lane-cell stage-${stage}`, now?.id);
      const cellHead = el('div', 'lane-cell-head');
      cellHead.append(el('span', 'lane-cell-name', t(`board.stage.${stage}`)), el('span', 'lane-cell-count', String(byStage[stage].length)));
      cell.prepend(cellHead);
      if (more) cell.append(more);
      cells.append(cell);
    }
    lane.append(cells);
    return lane;
  }

  // A place cards can be dropped in: the Backlog, or one cell of a person's row.
  // where: { column, stage?, owner? } (owner: whose Done). nowId: the card the agent is on.
  function renderCell(cwd, where, cards, agent, className, nowId = null) {
    const cell = el('div', className);
    cell.dataset.column = where.column;
    if (where.stage) cell.dataset.stage = where.stage;
    if (where.owner) cell.dataset.owner = where.owner;
    const list = el('div', 'cards');
    list.append(...cards.map((card) => renderCard(cwd, card, card.column === 'done' ? null : agent, card.id === nowId)));
    cell.append(list);
    setupColumnDrop(cwd, cell, list, where);
    return cell;
  }

  // One click opens the card; it waits a little because two clicks rename it.
  const CARD_CLICK_MS = 250;
  let cardClickTimer = null;

  function renderCard(cwd, card, agent, now = false) {
    const isStarting = starting.has(card.id);
    const node = el('div', `card${now ? ' now' : ''}`);
    if (now) node.append(el('span', 'card-now', `● ${t('board.now')}`));
    node.draggable = !isStarting;
    node.dataset.id = card.id;
    node.title = card.jira ? t('jira.cardHint') : t('board.editHint');
    const del = button('card-delete', '×', () => {
      if (confirm(t('confirm.deleteCard', { title: card.title }))) boardDo(cwd, ext.invoke('delete', cwd, card.id));
    }, t('board.delete'));
    del.hidden = isStarting || (card.jira && !card.jira.gone); // a Jira card only leaves when it leaves the filter
    node.append(el('span', 'card-text', card.title), del);
    if (card.jira) node.append(renderCardJira(card));
    if (card.hasDetails) {
      const mark = el('span', 'card-details-mark');
      mark.title = t('board.hasDetails');
      mark.setAttribute('aria-label', t('board.hasDetails'));
      mark.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M3 8h10M3 12h6" /></svg>';
      node.append(mark);
    }
    if (card.from) node.append(el('span', 'card-from', t('board.from', { name: card.from })));
    if (card.handoff?.length || card.handoffNote) node.append(renderCardHandoff(card));
    if (card.recurrence) node.append(renderCardRepeat(card, agent));
    if (card.trigger) node.append(renderCardTrigger(card, agent));
    const startPart = agent ? renderCardStart(cwd, card, agent) : null;
    if (startPart) node.append(startPart);
    else if (card.run && !agent) node.append(renderCardRun(card));
    if ((card.recurrence || card.trigger) && card.run && agent) node.append(renderCardRun(card));

    const ignoresClick = (ev) => isStarting || ev.target.closest('button, a, .card-edit');
    node.addEventListener('click', (ev) => {
      if (ignoresClick(ev) || ev.detail !== 1) return;
      clearTimeout(cardClickTimer);
      cardClickTimer = setTimeout(() => openCardForm(cwd, card), CARD_CLICK_MS);
    });
    node.addEventListener('dblclick', (ev) => {
      if (ignoresClick(ev) || card.jira) return; // the Jira title doesnt change here
      clearTimeout(cardClickTimer);
      editCard(cwd, node, card);
    });
    node.addEventListener('dragstart', (ev) => {
      draggingCard = card.id;
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', '');
      node.classList.add('dragging');
    });
    node.addEventListener('dragend', () => {
      const cancelled = !!draggingCard; // a drop on a column already cleared it
      draggingCard = null;
      node.classList.remove('dragging');
      clearCardDrop();
      if (cancelled) refresh(); // something may have changed during the drag
    });
    return node;
  }

  function editCard(cwd, node, card) {
    node.draggable = false;
    const box = el('textarea', 'card-edit');
    box.rows = 3;
    box.maxLength = 300;
    box.value = card.title;
    let finished = false;
    const finish = (save) => {
      if (finished) return;
      finished = true;
      const title = box.value.trim();
      box.remove(); // refresh() waits while a .card-edit is on screen
      if (save && title && title !== card.title) boardDo(cwd, ext.invoke('rename', cwd, card.id, title));
      else refresh();
    };
    box.addEventListener('keydown', (ev) => {
      if (ev.isComposing) return;
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        finish(true);
      } else if (ev.key === 'Escape') {
        ev.stopPropagation();
        finish(false);
      }
    });
    box.addEventListener('blur', () => finish(true));
    node.replaceChildren(box);
    box.focus();
    box.select();
  }

  // Hands the card to the agent of its row. An agent out of the office starts first, so it can take a while.
  async function startCard(cwd, card, agent) {
    starting.add(card.id);
    refresh();
    const seen = pushes.get(cwd) || 0;
    const { cards, error } = await ext.invoke('start', cwd, card.id);
    starting.delete(card.id);
    if ((pushes.get(cwd) || 0) === seen) setBoard(cwd, cards);
    refresh();
    if (error) alert(t(`board.startError.${error}`, { name: agent.name }));
  }

  // A time ahead: ui.when only talks about the past.
  function nextRunLabel(iso) {
    const d = new Date(iso);
    const hm = d.toLocaleTimeString(ext.locale(), { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) return appT('when.today', { time: hm });
    return `${d.toLocaleDateString(ext.locale(), { day: '2-digit', month: '2-digit' })} ${hm}`;
  }

  function renderCardRepeat(card, agent) {
    const rec = card.recurrence;
    const box = el('div', 'card-repeat');
    box.title = rec.lastRunAt ? t('board.repeatLast', { when: ext.ui.when(rec.lastRunAt) }) : t('board.repeatNever');
    const status = el('span', 'card-repeat-status');
    if (!agent) status.textContent = t('board.repeatPaused');
    else if (rec.lastError) {
      status.classList.add('failed');
      status.textContent = t(`board.startError.${rec.lastError}`, { name: agent.name });
    } else if (new Date(rec.nextRunAt).getTime() <= Date.now()) status.textContent = t('board.repeatWaiting');
    else status.textContent = t('board.repeatNextAt', { when: nextRunLabel(rec.nextRunAt) });
    box.append(el('span', 'card-repeat-every', `↻ ${t(`board.every.${rec.unit}`, { n: rec.every })}`), status);
    return box;
  }

  // The followed run: main.js updates it through the agent's hooks while it works.
  function renderCardRun(card) {
    const pill = el('span', `card-run ${card.run.state}`, `${RUN_ICONS[card.run.state] || ''} ${t(`board.run.${card.run.state}`)}`);
    pill.title = ext.ui.when(card.run.at);
    if (card.run.tokens) pill.textContent += ` · ${appT('usage.tokens', { n: ext.ui.tokens(card.run.tokens) })}`;
    return pill;
  }

  // Hand-off on the card: "next → Ana → You", or the delivery waiting for the next one to be free.
  function renderCardHandoff(card) {
    const nameOf = (step) => (step === 'me' ? meName() : ext.agents.get(step)?.name || '?');
    const parts = [];
    if (card.handoffNote) parts.push(t('board.handoffWaiting'));
    if (card.handoff?.length) parts.push(`${t('board.handoffNext')} ${card.handoff.map(nameOf).join(' → ')}`);
    const box = el('div', 'card-handoff', `🔁 ${parts.join(' · ')}`);
    box.title = t('board.handoffHint');
    return box;
  }

  // GitHub trigger: the type and how it is (waiting for an event, events queued, error).
  function renderCardTrigger(card, agent) {
    const tr = card.trigger;
    const box = el('div', 'card-repeat');
    const status = el('span', 'card-repeat-status');
    if (!agent) status.textContent = t('board.repeatPaused');
    else if (tr.lastError) {
      status.classList.add('failed');
      status.textContent = t(`board.triggerError.${tr.lastError}`, { name: agent.name });
    } else if (tr.pending?.length) status.textContent = t('board.triggerPending', { count: tr.pending.length });
    else if (!tr.seen) status.textContent = t('board.triggerFirst');
    else status.textContent = t('board.triggerWatching');
    box.title = tr.checkedAt ? t('board.triggerChecked', { when: ext.ui.when(tr.checkedAt) }) : '';
    box.append(el('span', 'card-repeat-every', `⚡ ${t(`board.trigger.${tr.type}`)}`), status);
    return box;
  }

  function renderCardStart(cwd, card, agent) {
    if (card.run && !card.recurrence && !card.trigger) return renderCardRun(card);
    // Taken by the agent itself (move_task): it is already on it, Start would send it again.
    if (stageOf(card) !== 'todo' && !card.startedAt && !card.recurrence && !card.trigger) {
      if (!card.activeAt) return null;
      const taken = el('span', 'card-started', `▶ ${t('board.taken')}`);
      taken.title = t('board.startedWhen', { when: ext.ui.when(card.activeAt) });
      return taken;
    }
    if (card.startedAt && !card.recurrence) {
      const done = el('span', 'card-started', `▶ ${t('board.started')}`);
      done.title = t('board.startedWhen', { when: ext.ui.when(card.startedAt) });
      return done;
    }
    const busy = starting.has(card.id);
    const idle = card.recurrence ? t('board.runNow') : t('board.start');
    const btn = button('card-start', busy ? t('board.starting') : `▶ ${idle}`, () => startCard(cwd, card, agent));
    btn.disabled = busy;
    return btn;
  }

  // The issue key (opens it in Jira) and, when it applies, the error or out-of-filter note.
  function renderCardJira(card) {
    const box = el('div', 'card-jira-row');
    const link = el('a', 'card-jira', card.jira.key);
    link.href = card.jira.url;
    link.title = [t('jira.open'), card.jira.status?.name].filter(Boolean).join(' · ');
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      ext.ui.openExternal(card.jira.url);
    });
    box.append(link);
    const note = card.jira.error ? t(`jira.error.${card.jira.error}`) : card.jira.gone ? t('jira.gone') : '';
    if (note) box.append(el('span', `card-jira-warn${card.jira.error ? ' failed' : ''}`, note));
    return box;
  }

  // ---------- Drag and drop ----------

  const cardSlot = el('div', 'card-slot');

  function clearCardDrop() {
    cardSlot.remove();
    for (const col of body?.querySelectorAll('.drop-target') || []) col.classList.remove('drop-target');
  }

  // First card below the pointer: the dropped card goes before it.
  function cardBelow(list, y) {
    return [...list.querySelectorAll('.card:not(.dragging)')].find((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
  }

  function setupColumnDrop(cwd, col, list, where) {
    col.addEventListener('dragover', (ev) => {
      if (!draggingCard) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      if (!col.classList.contains('drop-target')) {
        clearCardDrop();
        col.classList.add('drop-target');
      }
      const below = cardBelow(list, ev.clientY) || null;
      if (cardSlot.parentElement !== list || cardSlot.nextElementSibling !== below) list.insertBefore(cardSlot, below);
    });
    col.addEventListener('dragleave', (ev) => {
      if (draggingCard && !col.contains(ev.relatedTarget)) clearCardDrop();
    });
    col.addEventListener('drop', (ev) => {
      if (!draggingCard) return;
      ev.preventDefault();
      const id = draggingCard;
      const below = cardBelow(list, ev.clientY);
      draggingCard = null;
      clearCardDrop();
      const { column, stage, owner } = where;
      boardDo(cwd, ext.invoke('move', cwd, id, column, below?.dataset.id, stage ? { stage } : owner ? { doneBy: owner } : {}));
    });
  }

  // ---------- Filter: a checkbox per person (row), like in Jira. None checked = all. ----------

  function filterOption(key, label, checked, onChange, { avatar, profession } = {}) {
    const row = el('label', 'filter-option');
    row.title = profession ? `${label} · ${profession}` : label;
    const box = el('input');
    box.type = 'checkbox';
    box.checked = checked;
    box.dataset.key = key;
    box.addEventListener('change', onChange);
    row.append(box);
    if (avatar) {
      const img = el('img');
      img.alt = '';
      img.draggable = false;
      img.src = avatar;
      row.append(img);
    }
    const text = el('span', 'filter-option-text');
    text.append(el('span', 'filter-option-name', label));
    if (profession) text.append(el('span', 'filter-option-role', profession));
    row.append(text);
    return row;
  }

  function setFilterOpen(open) {
    filterOpen = open;
    const root = body?.querySelector('#board-filter');
    root?.querySelector('.filter-button')?.setAttribute('aria-expanded', String(open));
    root?.querySelector('.filter-panel')?.toggleAttribute('hidden', !open);
  }

  function renderFilter(root, cwd, assignees, picked) {
    const repaint = () => {
      ext.view.rerender();
      body?.querySelector(`#board-filter [data-key="${CSS.escape(focusKey)}"]`)?.focus();
    };
    let focusKey = 'button';
    const btn = button('filter-button', '', () => setFilterOpen(!filterOpen));
    btn.dataset.key = 'button';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', String(filterOpen));
    btn.classList.toggle('active', picked.size > 0);
    btn.append(el('span', '', t('board.filter')));
    if (picked.size) btn.append(el('span', 'filter-count', String(picked.size)));
    btn.append(el('span', 'filter-caret', '▾'));

    const panel = el('div', 'filter-panel');
    panel.hidden = !filterOpen;
    panel.append(
      filterOption('all', t('board.filterAll'), picked.size === 0, () => {
        picked.clear();
        focusKey = 'all';
        repaint();
      }),
      ...assignees.map((c) =>
        filterOption(
          c.id,
          c.title,
          picked.has(c.id),
          () => {
            if (!picked.delete(c.id)) picked.add(c.id);
            if (picked.size === assignees.length) picked.clear();
            focusKey = c.id;
            repaint();
          },
          { avatar: c.avatar, profession: c.role },
        ),
      ),
    );
    root.replaceChildren(btn, panel);
  }

  const closeFilterOutside = (ev) => {
    if (filterOpen && !ev.target.closest?.('#board-filter')) setFilterOpen(false);
  };
  document.addEventListener('mousedown', closeFilterOutside);
  ext.onDispose(() => document.removeEventListener('mousedown', closeFilterOutside));

  // ---------- Card dialog ----------

  const modal = el('div', 'modal hidden');
  modal.id = 'card-modal';
  modal.innerHTML = `
    <form id="card-form" class="dialog" autocomplete="off">
      <h2 class="c-title"></h2>
      <div class="card-jira-note c-jira" hidden>
        <a href="#" class="card-jira c-jira-link"></a>
        <span class="c-jira-hint"></span>
      </div>
      <label for="c-name" class="c-name-label"></label>
      <textarea id="c-name" rows="2" maxlength="300"></textarea>
      <div class="c-place">
        <div><label for="c-owner" class="c-owner-label"></label><select id="c-owner"></select></div>
        <div><label for="c-stage" class="c-stage-label"></label><select id="c-stage"></select></div>
      </div>
      <label for="c-details" class="c-details-label"></label>
      <textarea id="c-details" maxlength="100000"></textarea>
      <p class="hint c-details-hint"></p>
      <div class="c-extras">
        <label class="check"><input id="c-repeat" type="checkbox" /> <span class="c-repeat-label"></span></label>
        <div class="c-schedule" hidden>
          <div class="repeat-row">
            <div><label for="c-every" class="c-every-label"></label><input id="c-every" type="number" min="1" max="999" step="1" required /></div>
            <div>
              <label for="c-unit" class="c-unit-label"></label>
              <select id="c-unit">
                <option value="minutes"></option><option value="hours"></option><option value="days"></option><option value="weeks"></option>
              </select>
            </div>
            <div><label for="c-next" class="c-next-label"></label><input id="c-next" type="datetime-local" /></div>
          </div>
          <p class="hint c-repeat-hint"></p>
        </div>
        <label for="c-trigger" class="c-trigger-label"></label>
        <select id="c-trigger">
          <option value=""></option><option value="ciFailed"></option><option value="reviewRequested"></option><option value="issueAssigned"></option>
        </select>
        <p class="hint c-trigger-hint"></p>
        <label class="c-handoff-label"></label>
        <div class="handoff-steps c-handoff"></div>
        <p class="hint c-handoff-hint"></p>
      </div>
      <div class="c-history" hidden>
        <label class="c-history-label"></label>
        <ul class="c-history-list"></ul>
      </div>
      <div class="form-actions">
        <span class="spacer"></span>
        <button type="button" class="c-cancel"></button>
        <button type="submit" class="primary c-save"></button>
      </div>
    </form>`;
  document.body.append(modal);
  ext.onDispose(() => modal.remove());

  const q = (sel) => modal.querySelector(sel);
  const form = q('#card-form');
  const cName = q('#c-name');
  const cDetails = q('#c-details');
  const cRepeat = q('#c-repeat');
  const cSchedule = q('.c-schedule');
  const cEvery = q('#c-every');
  const cUnit = q('#c-unit');
  const cNext = q('#c-next');
  const cTrigger = q('#c-trigger');
  const cHandoff = q('.c-handoff');
  const cJira = q('.c-jira');
  const cJiraLink = q('.c-jira-link');
  const cExtras = q('.c-extras');
  const cSave = q('.c-save');
  const cOwner = q('#c-owner');
  const cStage = q('#c-stage');

  function labelModal() {
    const set = (sel, key, app = false) => (q(sel).textContent = app ? appT(key) : t(key));
    set('.c-title', 'board.detailsTitle');
    set('.c-jira-hint', 'jira.readOnlyHint');
    set('.c-name-label', 'board.cardName');
    set('.c-owner-label', 'board.assignedTo');
    set('.c-stage-label', 'board.status');
    set('.c-details-label', 'board.details');
    cDetails.placeholder = t('board.detailsPlaceholder');
    set('.c-details-hint', 'board.detailsHint');
    set('.c-repeat-label', 'board.repeat');
    set('.c-every-label', 'board.repeatEvery');
    set('.c-unit-label', 'board.repeatUnit');
    for (const o of cUnit.options) o.textContent = t(`board.unit.${o.value}`);
    set('.c-next-label', 'board.repeatNext');
    set('.c-repeat-hint', 'board.repeatHint');
    set('.c-trigger-label', 'board.trigger');
    for (const o of cTrigger.options) o.textContent = t(`board.trigger.${o.value || 'none'}`);
    set('.c-trigger-hint', 'board.triggerHint');
    set('.c-handoff-label', 'board.handoff');
    set('.c-handoff-hint', 'board.handoffHint');
    set('.c-history-label', 'history.title');
    set('.c-cancel', 'form.cancel', true);
    set('.c-save', 'form.save', true);
  }
  labelModal();

  cJiraLink.addEventListener('click', (ev) => {
    ev.preventDefault();
    if (cJiraLink.dataset.url) ext.ui.openExternal(cJiraLink.dataset.url);
  });

  let openedCard = null; // { cwd, id, title, details, recurrence, repeat, nextInput } as it was when opened
  let draftHandoff = []; // ids of the next ones (or 'me'), in order
  let autoNext = false; // the next run follows the interval until you pick one

  const UNIT_MS = { minutes: 60000, hours: 3600000, days: 86400000, weeks: 604800000 };
  // Format of <input type="datetime-local">, in local time.
  const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const repeatSnapshot = () => JSON.stringify([cRepeat.checked, cEvery.value, cUnit.value, cNext.value, cTrigger.value, draftHandoff, cOwner.value, cStage.value]);

  // Who has the card and its column: '' = Backlog (no column to pick).
  function fillPlace(cwd, card) {
    const people = peopleOf(cwd);
    cOwner.replaceChildren(new Option(t('board.backlog'), ''), ...people.map((p) => new Option(p.agent ? p.title : meName(), p.id)));
    cStage.replaceChildren(...STAGES.map((stage) => new Option(t(`board.stage.${stage}`), stage)));
    const known = new Set(people.map((p) => p.id));
    const owner = card.column === 'done' ? (known.has(card.doneBy) ? card.doneBy : 'me') : known.has(card.column) ? card.column : '';
    cOwner.value = owner;
    cStage.value = owner ? stageOf(card) : 'todo';
    // A Jira card moves on the board only (dragging), like before.
    cOwner.disabled = !!card.jira;
    cStage.disabled = !owner || !!card.jira;
  }
  cOwner.addEventListener('change', () => {
    cStage.disabled = !cOwner.value;
    if (!cOwner.value) cStage.value = 'todo';
  });

  // The move the form asks for, or null when the card stays where it is.
  function placeMove(card) {
    const owner = cOwner.value;
    const stage = cStage.value;
    if (owner === openedCard.owner && stage === openedCard.stage) return null;
    if (!owner) return ['todo', {}];
    if (stage === 'done') return ['done', { doneBy: owner }];
    return [owner, { stage }];
  }

  function suggestNext() {
    const every = Number(cEvery.value);
    if (autoNext && every >= 1) cNext.value = localInput(Date.now() + every * UNIT_MS[cUnit.value]);
  }
  cRepeat.addEventListener('change', () => {
    cSchedule.hidden = !cRepeat.checked;
    if (cRepeat.checked) suggestNext();
  });
  cEvery.addEventListener('input', suggestNext);
  cUnit.addEventListener('change', suggestNext);
  cNext.addEventListener('input', () => {
    autoNext = false;
  });

  // Hand-off: a list of "and then to", one select per step. The last empty one adds another;
  // "You" ends the list.
  function renderHandoff() {
    const team = ext.agents.list(openedCard.cwd);
    const steps = [...draftHandoff];
    if (steps.length < 4 && steps[steps.length - 1] !== 'me') steps.push('');
    cHandoff.replaceChildren(
      ...steps.map((value, i) => {
        const row = el('div', 'handoff-step');
        const select = el('select');
        select.append(new Option(i === 0 ? t('board.handoffNone') : t('board.handoffStop'), ''));
        for (const a of team) select.append(new Option(a.name, a.id));
        select.append(new Option(t('board.handoffMe', { name: meName() }), 'me'));
        select.value = value;
        select.addEventListener('change', () => {
          draftHandoff = select.value ? [...draftHandoff.slice(0, i), select.value] : draftHandoff.slice(0, i);
          renderHandoff();
        });
        row.append(el('span', 'handoff-arrow', i === 0 ? t('board.handoffFirst') : t('board.handoffThen')), select);
        return row;
      }),
    );
  }

  function formRecurrence() {
    if (!cRepeat.checked) return null;
    // Untouched, the exact value from before counts: the field doesnt keep the seconds.
    const untouched = cNext.value === openedCard.nextInput;
    const chosen = cNext.value ? new Date(cNext.value).toISOString() : null;
    return { every: Number(cEvery.value), unit: cUnit.value, nextRunAt: untouched ? openedCard.recurrence?.nextRunAt : chosen };
  }

  async function openCardForm(cwd, card) {
    const details = card.hasDetails ? await ext.invoke('details', cwd, card.id) : '';
    const rec = card.recurrence;
    cName.value = card.title;
    cDetails.value = details;
    cRepeat.checked = !!rec;
    cSchedule.hidden = !rec;
    cEvery.value = rec?.every ?? 1;
    cUnit.value = rec?.unit ?? 'days';
    cNext.value = rec ? localInput(new Date(rec.nextRunAt).getTime()) : '';
    cTrigger.value = card.trigger?.type || '';
    draftHandoff = [...(card.handoff || [])];
    autoNext = !rec;
    // A Jira card is read only; its content changes there.
    const fromJira = !!card.jira;
    cJira.hidden = !fromJira;
    cJiraLink.textContent = fromJira ? `${card.jira.key} ↗` : '';
    cJiraLink.dataset.url = fromJira ? card.jira.url : '';
    cName.readOnly = fromJira;
    cDetails.readOnly = fromJira;
    cExtras.hidden = fromJira;
    cSave.hidden = fromJira;
    fillPlace(cwd, card);
    openedCard = { cwd, id: card.id, title: card.title, details, recurrence: rec, owner: cOwner.value, stage: cStage.value, repeat: repeatSnapshot(), nextInput: cNext.value };
    renderHandoff();
    paintHistory(cwd, card.id);
    modal.classList.remove('hidden');
    cDetails.focus();
  }

  // Where the card has been and who moved it, the latest first.
  async function paintHistory(cwd, id) {
    const box = q('.c-history');
    const list = q('.c-history-list');
    box.hidden = true;
    const entries = await ext.invoke('history', cwd, id).catch(() => []);
    if (openedCard?.id !== id) return;
    list.replaceChildren(
      ...entries.slice(0, 12).map((e) => {
        const li = el('li');
        li.append(el('span', 'c-history-when', ext.ui.when(e.at)), el('span', '', historyText(e)));
        return li;
      }),
    );
    box.hidden = !entries.length;
  }

  function closeCardForm() {
    if (!openedCard) return;
    const changed = cName.value !== openedCard.title || cDetails.value !== openedCard.details || repeatSnapshot() !== openedCard.repeat;
    if (changed && !confirm(t('confirm.discardCard'))) return;
    hideCardForm();
  }

  function hideCardForm() {
    modal.classList.add('hidden');
    openedCard = null;
    body?.querySelector('#board-add')?.focus();
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = cName.value.trim();
    if (!title) return cName.focus();
    const { cwd, id } = openedCard;
    try {
      const move = placeMove();
      // main.js pushes the board after each change, so the answers are not needed here.
      await ext.invoke('save', cwd, id, {
        title,
        details: cDetails.value,
        recurrence: formRecurrence(),
        trigger: cTrigger.value ? { type: cTrigger.value } : null,
        handoff: draftHandoff,
      });
      if (move) await ext.invoke('move', cwd, id, move[0], undefined, move[1]);
      hideCardForm();
      refresh();
    } catch (err) {
      console.error('[tasks] save failed', err);
      alert(t('board.saveError')); // the form stays open so the text isnt lost
    }
  });
  q('.c-cancel').addEventListener('click', closeCardForm);
  modal.addEventListener('mousedown', (ev) => {
    if (ev.target === modal) closeCardForm();
  });
  modal.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      closeCardForm();
    } else if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) form.requestSubmit();
  });

  // ---------- Office task settings and the Jira connection ----------

  function field(labelText, input, hint) {
    const box = el('div');
    const label = el('label', '', labelText);
    box.append(label, input);
    if (hint) box.append(el('p', 'hint', hint));
    return box;
  }

  function input(type, value, { mono = false, placeholder = '', max } = {}) {
    const node = el(type === 'textarea' ? 'textarea' : 'input', mono ? 'mono' : '');
    if (type !== 'textarea') node.type = type;
    else node.rows = 2;
    node.value = value || '';
    node.spellcheck = false;
    if (placeholder) node.placeholder = placeholder;
    if (max) node.maxLength = max;
    return node;
  }

  function renderSettings(container, cwd) {
    const office = ext.offices.get(cwd);
    const settings = officeSettings[cwd] || {};
    const root = el('div', 'tk-settings');
    const head = el('div', 'board-head');
    head.append(el('h2', '', t('settings.titleFor', { office: office.name })), el('span', 'spacer'), button('link', `← ${t('settings.back')}`, () => openBoard(cwd)));

    // Automatic queue
    const queue = el('label', 'check');
    const queueBox = el('input');
    queueBox.type = 'checkbox';
    queueBox.checked = !!settings.autoQueue;
    queueBox.addEventListener('change', () => ext.invoke('setOfficeSettings', cwd, { autoQueue: queueBox.checked }));
    queue.append(queueBox, el('span', '', t('officeForm.autoQueue')));

    // Jira filter of the office
    const jira = settings.jira || {};
    const project = input('text', jira.project, { mono: true, placeholder: t('jira.projectPlaceholder'), max: 20 });
    const jql = input('textarea', jira.jql, { mono: true });
    const done = input('text', jira.doneStatus, { max: 60 });
    const status = el('p', 'hint');
    const jiraBox = el('div');
    const offNote = el('p', 'hint', t('jira.officeNotConnected'));
    const paintJql = async () => {
      jql.placeholder = (await ext.invoke('jira.defaultJql', project.value)) || t('jira.jqlPlaceholder');
    };
    project.addEventListener('input', paintJql);
    paintJql();
    const saveJira = button('', t('settings.saveJira'), async () => {
      await ext.invoke('setOfficeSettings', cwd, { jira: { project: project.value, jql: jql.value, doneStatus: done.value } });
      status.textContent = t('settings.saved');
    });
    const row = el('div', 'tk-row');
    row.append(saveJira);
    jiraBox.append(field(t('jira.office'), project), field(t('jira.jql'), jql), field(t('jira.doneStatus'), done), row, status);
    ext.invoke('jira.office', cwd).then((info) => {
      done.placeholder = info.defaultDone;
      // Not connected: only the note, but what was set up stays.
      jiraBox.hidden = !info.connected && !settings.jira;
      offNote.hidden = info.connected;
      if (info.error) status.textContent = t(`jira.error.${info.error}`) + (info.detail ? ` (${info.detail})` : '');
      else if (info.checkedAt) status.textContent = t('jira.officeSynced', { count: info.count, when: ext.ui.when(info.checkedAt) });
    });

    root.append(
      head,
      el('h3', '', t('settings.queueTitle')),
      queue,
      el('p', 'hint', t('officeForm.autoQueueHint')),
      el('h3', '', t('settings.jiraOfficeTitle')),
      offNote,
      jiraBox,
      el('p', 'hint', t('jira.officeHint')),
      renderJiraConnection(),
    );
    container.replaceChildren(root);
  }

  // The Jira connection, for all offices: site, e-mail and API token (kept encrypted).
  function renderJiraConnection() {
    const box = el('div');
    const site = input('text', '', { mono: true, placeholder: t('jira.sitePlaceholder') });
    const email = input('email', '');
    const token = input('password', '');
    token.autocomplete = 'off';
    const status = el('p', 'hint');
    const tokenHint = el('p', 'hint');
    const link = el('a', 'external', 'id.atlassian.com');
    link.href = 'https://id.atlassian.com/manage-profile/security/api-tokens';
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      ext.ui.openExternal(link.href);
    });
    tokenHint.append(el('span', '', `${t('jira.tokenHint')} `), link);
    const disconnect = button('link', t('jira.disconnect'), async () => {
      if (!confirm(t('jira.disconnectConfirm'))) return;
      await ext.invoke('jira.disconnect');
      load();
    });
    const connect = button('', t('jira.connect'), async () => {
      connect.disabled = true;
      status.className = 'hint';
      status.textContent = t('jira.connecting');
      const result = await ext.invoke('jira.connect', { site: site.value, email: email.value, token: token.value });
      connect.disabled = false;
      if (result.ok) {
        await load();
        status.textContent = t('jira.connectedAs', { name: result.name });
      } else {
        status.className = 'hint failed';
        status.textContent = t(`jira.error.${result.error}`) + (result.detail ? ` (${result.detail})` : '');
      }
    });
    async function load() {
      const info = await ext.invoke('jira.get');
      site.value = info.site;
      email.value = info.email;
      token.value = '';
      token.placeholder = info.hasToken ? t('jira.tokenSaved') : '';
      disconnect.hidden = !info.hasToken;
      status.className = 'hint';
      status.textContent = !info.canEncrypt ? t('jira.error.noEncryption') : info.hasToken ? t('jira.connected') : t('jira.notConnected');
    }
    load();
    const row = el('div', 'tk-row');
    row.append(connect, disconnect);
    box.append(el('h3', '', t('settings.jiraTitle')), el('p', 'hint', t('jira.intro')), field(t('jira.site'), site), field(t('jira.email'), email), field(t('jira.token'), token), tokenHint, row, status);
    return box;
  }

  // ---------- Registration ----------

  ext.view.set({
    title: () => t('title'),
    render: renderScreen,
    // A refresh doesnt close what is being typed (a renamed card, the settings).
    keep: () => !!draggingCard || !!body?.querySelector('.card-edit'),
    escape() {
      if (filterOpen) {
        setFilterOpen(false);
        return true;
      }
      if (mode === 'settings') {
        openBoard(selected);
        return true;
      }
      return false;
    },
    leave() {
      body = null;
      addCaret = null; // back on the board later, the box doesnt take the focus
      filterOpen = false;
      mode = 'board';
    },
  });
  if (globalOffice) {
    ext.offices.onChange(() => {
      if (!isShown()) return;
      filterOpen = false;
      if (mode === 'settings') mode = 'board';
      refresh();
    });
  } else ext.side.set({ render: renderSide });

  // Agents changed (name, office, status): their columns.
  ext.agents.onChange(() => {
    if (isShown() && mode === 'board') refresh();
    else ext.side.rerender();
  });

  ext.search.onOpen((hit) => openBoard(hit.cwd));

  ext.palette.add(() => ext.offices.list().map((o) => ({ icon: '📋', label: t('palette.board', { office: o.name }), run: () => openBoard(o.cwd) })));

  // ---------- Office panel ----------

  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  ext.hub.tile((cwd) => {
    const cards = cardsOf(cwd);
    const today = dayKey();
    const open = cards.filter((c) => c.column !== 'done').length;
    const doneToday = cards.filter((c) => c.column === 'done' && c.doneAt && dayKey(new Date(c.doneAt)) === today).length;
    return { icon: '📋', value: open, label: t('hub.tile.open'), sub: t('hub.tile.doneToday', { n: doneToday }), open: () => openBoard(cwd) };
  });

  ext.hub.section((cwd) => {
    const cards = cardsOf(cwd);
    const box = ext.ui.section(`📋 ${t('hub.board.title')}`, button('link', t('hub.board.open'), () => openBoard(cwd)));
    box.classList.add('tk-hub-box');
    const names = new Map(ext.agents.list(cwd).map((a) => [a.id, a.name]));
    const columnName = (c) => (c === 'todo' ? t('board.backlog') : c === 'me' ? meName() : names.get(c) || t('board.backlog'));
    const open = cards.filter((c) => c.column !== 'done');
    const counts = el('div', 'hub-counts');
    const byColumn = new Map();
    for (const card of open) byColumn.set(columnName(card.column), (byColumn.get(columnName(card.column)) || 0) + 1);
    for (const [name, n] of byColumn) counts.append(el('span', 'hub-chip', `${name} · ${n}`));
    counts.append(el('span', 'hub-chip done', `${t('board.done')} · ${cards.length - open.length}`));
    box.append(counts);
    if (!open.length) box.append(el('p', 'hint', t('hub.board.empty')));
    const ul = el('ul', 'hub-cards');
    for (const card of open.slice(0, 6)) {
      const li = el('li');
      li.append(el('span', 'hub-card-title', card.title), el('span', 'hub-card-col', columnName(card.column)));
      li.title = card.title;
      li.addEventListener('click', () => openBoard(cwd));
      ul.append(li);
    }
    if (open.length > 6) ul.append(el('li', 'hint', t('hub.board.more', { n: open.length - 6 })));
    box.append(ul);
    return box;
  });

  // Employee of the month: 10 points per task the agent finished this month.
  ext.hub.score((cwd, agentId, month) => cardsOf(cwd).filter((c) => c.column === 'done' && c.doneBy === agentId && (c.doneAt || '').startsWith(month)).length);

  // "Next: today 14:30" turns into "Waiting for the agent" when the time passes.
  const tick = setInterval(() => {
    if (isShown() && mode === 'board' && cardsOf(selected).some((c) => c.recurrence)) refresh();
  }, 30000);
  ext.onDispose(() => clearInterval(tick));

  loadState();
});
