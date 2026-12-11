// The board on the phone: one office's cards by person (the Backlog, you, each agent, Done), each
// person's cards by status (To do, In progress, Ready to review), a card's progress, and new or
// edited cards. Talks to main.js through ext.call (the handlers in its "Phone" section).
/* global MiniOfficePhone */
(() => {
  const DONE_SHOWN = 10;
  const STAGES = ['todo', 'in_progress', 'review'];
  const stageOf = (card) => (STAGES.includes(card.stage) ? card.stage : 'todo');
  const isAgentColumn = (id) => id !== 'todo' && id !== 'me' && id !== 'done';
  const canStart = (card) => isAgentColumn(card.column) && (!card.startedAt || card.recurring) && !card.starting;
  const cardTitle = (card) => `${card.recurring ? '↻ ' : ''}${card.title}`;

  const knownOffice = (ext) => ext.offices().some((o) => o.cwd === ext.office);
  const loadBoard = (ext) => ext.call('board', ext.office, knownOffice(ext));

  function columnLabel(ext, board, id) {
    if (id === 'todo') return ext.t('phone.col.todo');
    if (id === 'done') return ext.t('phone.col.done');
    return board?.columns.find((c) => c.id === id)?.name || id;
  }

  // Shows an error the handler returned ({ error }) or threw. True when it went fine.
  function ok(ext, result, text) {
    if (result?.error) {
      ext.toast(ext.t(`phone.err.${result.error}`) === `phone.err.${result.error}` ? ext.errorText(result) : ext.t(`phone.err.${result.error}`), true);
      return false;
    }
    if (text) ext.toast(text);
    return true;
  }

  async function safe(ext, fn) {
    try {
      return await fn();
    } catch (err) {
      ext.toast(ext.errorText(err), true);
      return { error: err.code || 'failed', thrown: true };
    }
  }

  function runBadge(ext, card) {
    const { el } = ext;
    if (card.starting) return el('span', { class: 'run queued', text: ext.t('phone.starting') });
    if (card.run) return el('span', { class: `run ${card.run}`, text: ext.t(`phone.run.${card.run}`) + (card.tokens ? ` · ${ext.shortTokens(card.tokens)}` : '') });
    if (card.startedAt) return el('span', { text: ext.t('phone.started') });
    return null;
  }

  async function startCard(ext, board, card, button) {
    if (button) button.disabled = true;
    const res = await safe(ext, () => ext.call('startCard', board.cwd, card.id));
    ok(ext, res, ext.t('phone.cardStarted', { name: columnLabel(ext, board, card.column) }));
    if (button) button.disabled = false;
  }

  // ---------- Pieces ----------

  // Who a column is: { id, name, appearance } for the Backlog, you and each agent.
  function person(ext, board, id) {
    if (id === 'me') return { id, name: ext.me().name || columnLabel(ext, board, id), appearance: ext.me().appearance || null };
    if (id === 'todo') return { id, name: columnLabel(ext, board, id), appearance: null, backlog: true };
    const agent = ext.agent(id);
    return { id, name: agent?.name || columnLabel(ext, board, id), appearance: agent?.appearance || null };
  }

  // A small face; the Backlog and people without a look get a letter.
  function face(ext, who, cls = 'tasks-face') {
    if (who.appearance) {
      const box = ext.avatar(who.appearance);
      box.className = cls;
      return box;
    }
    return ext.el('span', { class: `${cls} letter`, text: who.backlog ? '☰' : (who.name || '?').slice(0, 1).toUpperCase() });
  }

  // A sheet from the bottom of the screen with a list of choices (like Trello's and Jira's
  // action menus). items: [{ label, hint?, icon?, on?, danger?, run }] or a heading { title }.
  let openSheet = null;
  function sheet(ext, title, items) {
    const { el } = ext;
    closeSheet();
    const close = () => closeSheet();
    const panel = el(
      'div',
      { class: 'tasks-sheet', role: 'dialog', 'aria-label': title },
      el('div', { class: 'tasks-sheet-grip' }),
      title ? el('div', { class: 'tasks-sheet-title', text: title }) : null,
      items.map((item) =>
        item.title
          ? el('div', { class: 'tasks-sheet-head', text: item.title })
          : el(
              'button',
              {
                type: 'button',
                class: `tasks-sheet-item${item.on ? ' on' : ''}${item.danger ? ' danger' : ''}`,
                disabled: item.disabled || undefined,
                onclick: () => {
                  close();
                  item.run();
                },
              },
              item.icon || null,
              el('span', { class: 'tasks-sheet-label', text: item.label }),
              item.hint ? el('span', { class: 'tasks-sheet-hint', text: item.hint }) : null,
              item.on ? el('span', { class: 'tasks-sheet-check', text: '✓' }) : null,
            ),
      ),
      el('button', { type: 'button', class: 'tasks-sheet-cancel', onclick: close, text: ext.t('phone.cancel') }),
    );
    const backdrop = el('div', { class: 'tasks-sheet-backdrop', onclick: (ev) => ev.target === backdrop && close() }, panel);
    document.body.append(backdrop);
    requestAnimationFrame(() => backdrop.classList.add('open'));
    openSheet = backdrop;
  }
  function closeSheet() {
    openSheet?.remove();
    openSheet = null;
  }

  const LANES = ['todo', 'in_progress', 'review', 'done'];
  const STAGE_ICON = { backlog: '☰', todo: '○', in_progress: '◐', review: '◉', done: '✓' };

  async function move(ext, board, card, column, stage) {
    const res = await safe(ext, () => ext.call('moveCard', board.cwd, card.id, column, stage));
    const name = column === 'done' ? ext.t('phone.col.done') : stage && column === card.column ? ext.t(`phone.stage.${stage}`) : columnLabel(ext, board, column);
    return ok(ext, res, ext.t('phone.cardMoved', { name }));
  }

  // The row a Done card goes back to: whoever finished it, else you.
  const ownerOf = (board, card) => (card.column !== 'done' ? card.column : board.columns.some((c) => c.id === card.doneBy) ? card.doneBy : 'me');

  // Status choices (Jira's transitions): the statuses of the card's row, and Done.
  function statusItems(ext, board, card) {
    const owner = ownerOf(board, card);
    const items = [];
    if (owner === 'todo') items.push({ icon: ext.el('span', { class: 'tasks-lozenge backlog', text: STAGE_ICON.backlog }), label: ext.t('phone.col.todo'), on: card.column === 'todo', run: () => {} });
    else
      for (const stage of STAGES)
        items.push({
          icon: ext.el('span', { class: `tasks-lozenge ${stage}`, text: STAGE_ICON[stage] }),
          label: ext.t(`phone.stage.${stage}`),
          on: card.column !== 'done' && stageOf(card) === stage,
          run: () => (card.column !== 'done' && stageOf(card) === stage ? null : move(ext, board, card, owner, stage)),
        });
    items.push({
      icon: ext.el('span', { class: 'tasks-lozenge done', text: STAGE_ICON.done }),
      label: ext.t('phone.col.done'),
      on: card.column === 'done',
      run: () => (card.column === 'done' ? null : move(ext, board, card, 'done')),
    });
    return items;
  }

  // People choices: the Backlog, you and each agent.
  function assignItems(ext, board, card) {
    return board.columns
      .filter((c) => c.id !== 'done')
      .map((c) => {
        const who = person(ext, board, c.id);
        return { icon: face(ext, who), label: who.name, on: card.column === c.id, run: () => (card.column === c.id ? null : move(ext, board, card, c.id)) };
      });
  }

  // Everything you can do with a card, from its ⋯ button or a long press.
  function cardSheet(ext, board, card) {
    const items = [{ title: ext.t('phone.status') }, ...statusItems(ext, board, card), { title: ext.t('phone.assignedTo') }, ...assignItems(ext, board, card), { title: ext.t('phone.more') }];
    if (canStart(card)) items.push({ label: card.recurring ? ext.t('phone.runNow') : ext.t('phone.start'), icon: ext.el('span', { class: 'tasks-sheet-icon', text: '▶' }), run: () => startCard(ext, board, card) });
    items.push({ label: ext.t('phone.open'), icon: ext.el('span', { class: 'tasks-sheet-icon', text: '↗' }), run: () => ext.go('card', { id: card.id }) });
    if (card.deletable)
      items.push({
        label: ext.t('phone.delete'),
        danger: true,
        icon: ext.el('span', { class: 'tasks-sheet-icon', text: '🗑' }),
        run: async () => {
          if (ext.confirm(ext.t('phone.deleteConfirm', { title: card.title }))) ok(ext, await safe(ext, () => ext.call('deleteCard', board.cwd, card.id)), ext.t('phone.deleted'));
        },
      });
    sheet(ext, card.title, items);
  }

  // ---------- The board ----------

  // What you looked at last in each office: { who, lane }. Kept while the page is open, so
  // coming back from a card shows the same place.
  const remembered = new Map();

  async function renderBoard(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('title'));
    let board = null;
    const view = remembered.get(ext.office) || { who: ext.params.column || null, lane: null };
    remembered.set(ext.office, view);
    let adding = null; // the text typed in the quick add box, while it is open
    ext.action({ label: ext.t('phone.newTask'), onclick: () => ext.go('form', view.who && view.who !== 'all' ? { column: view.who } : {}) });
    ext.onLeave(closeSheet);

    // Cards of a person (or everyone) in one lane.
    const laneCards = (who, lane) => {
      if (who === 'todo') return board.cards.filter((c) => c.column === 'todo');
      if (lane === 'done') {
        const done = board.cards.filter((c) => c.column === 'done' && (who === 'all' || c.doneBy === who));
        return done.slice(-DONE_SHOWN).reverse();
      }
      return board.cards.filter((c) => c.column !== 'done' && c.column !== 'todo' && (who === 'all' || c.column === who) && stageOf(c) === lane);
    };
    const openCount = (who) => board.cards.filter((c) => c.column !== 'done' && (who === 'all' ? c.column !== 'todo' : c.column === who)).length;

    const paint = () => {
      if (!ext.live()) return;
      if (!board) return fill(root, ext.empty(ext.t('phone.noCards')));
      const people = board.columns.filter((c) => c.id !== 'done' && c.id !== 'todo').map((c) => c.id);
      // First open: the person who needs you (waiting, ready to review), else everyone.
      if (!view.who || (view.who !== 'all' && view.who !== 'todo' && !people.includes(view.who))) {
        const hot = board.cards.find((c) => c.run === 'waiting') || board.cards.find((c) => c.column !== 'done' && c.column !== 'todo' && stageOf(c) === 'review');
        view.who = hot ? 'all' : openCount('all') || !board.cards.some((c) => c.column === 'todo') ? 'all' : 'todo';
      }
      const lanes = view.who === 'todo' ? ['backlog'] : LANES;
      if (!lanes.includes(view.lane)) {
        const first = lanes.find((l) => l === 'backlog' || (l !== 'done' && laneCards(view.who, l).length));
        view.lane = first || lanes[0];
      }

      // People filter (Jira's assignee avatars): everyone, the Backlog, you, each agent.
      const chip = (id, who, count) =>
        el(
          'button',
          {
            type: 'button',
            class: `tasks-person${view.who === id ? ' on' : ''}`,
            'aria-pressed': String(view.who === id),
            onclick: () => {
              if (view.who === id) return;
              view.who = id;
              view.lane = null;
              adding = null;
              paint();
            },
          },
          who ? face(ext, who) : el('span', { class: 'tasks-face letter all', text: '◎' }),
          el('span', { class: 'tasks-person-name', text: who ? who.name : ext.t('phone.all') }),
          count ? el('span', { class: 'tasks-person-count', text: String(count) }) : null,
        );
      const filter = el(
        'div',
        { class: 'tasks-people' },
        chip('all', null, openCount('all')),
        chip('todo', person(ext, board, 'todo'), openCount('todo')),
        people.map((id) => chip(id, person(ext, board, id), openCount(id))),
      );

      // Lanes side by side, one screen each with a peek of the next (Trello's lists), and tabs
      // above them with the counts (Jira's columns). Swipe or tap a tab.
      const tabs = el('div', { class: 'tasks-tabs', role: 'tablist' });
      const track = el('div', { class: 'tasks-lanes' });
      const laneEls = [];
      lanes.forEach((lane, i) => {
        const list = laneCards(view.who, lane);
        const total = lane === 'done' ? board.cards.filter((c) => c.column === 'done' && (view.who === 'all' || c.doneBy === view.who)).length : list.length;
        const name = lane === 'backlog' ? ext.t('phone.col.todo') : lane === 'done' ? ext.t('phone.col.done') : ext.t(`phone.stage.${lane}`);
        tabs.append(
          el(
            'button',
            { type: 'button', role: 'tab', class: `tasks-tab ${lane}${lane === view.lane ? ' on' : ''}`, 'aria-selected': String(lane === view.lane), onclick: () => scrollTo(i, true) },
            el('span', { text: name }),
            el('span', { class: 'tasks-tab-count', text: String(total) }),
          ),
        );
        const body = el('div', { class: 'tasks-lane-body' });
        if (!list.length) body.append(el('p', { class: 'tasks-lane-empty', text: ext.t(lane === 'review' ? 'phone.emptyReview' : 'phone.emptyLane') }));
        for (const card of list) body.append(cardTile(ext, board, card, view.who === 'all'));
        if (lane === 'done' && total > list.length) body.append(el('p', { class: 'muted tasks-lane-more', text: ext.t('phone.doneShown', { n: list.length, total }) }));
        // Quick add at the end of the list (Trello's "+ Add a card"): a card in this lane of
        // this person. Everyone has no row to add to, so it uses the New task button.
        if (view.who !== 'all' && lane !== 'done') body.append(quickAdd(lane));
        const node = el('section', { class: `tasks-lane ${lane}`, 'data-lane': lane }, body);
        laneEls.push(node);
        track.append(node);
      });
      const scrollTo = (i, smooth) => {
        const node = laneEls[i];
        if (node) track.scrollTo({ left: node.offsetLeft - track.offsetLeft, behavior: smooth ? 'smooth' : 'auto' });
      };
      // The tab follows the swipe.
      let ticking = false;
      track.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          ticking = false;
          const mid = track.scrollLeft + track.clientWidth / 2;
          const i = Math.max(0, laneEls.findIndex((n) => n.offsetLeft - track.offsetLeft + n.offsetWidth > mid));
          if (lanes[i] === view.lane) return;
          view.lane = lanes[i];
          [...tabs.children].forEach((t, j) => {
            t.classList.toggle('on', j === i);
            t.setAttribute('aria-selected', String(j === i));
          });
          tabs.children[i]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
      });

      const keepFocus = root.contains(document.activeElement) && document.activeElement.classList.contains('tasks-add-input');
      fill(root, filter, lanes.length > 1 ? tabs : null, track);
      filter.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
      scrollTo(lanes.indexOf(view.lane), false);
      if (keepFocus) root.querySelector('.tasks-add-input')?.focus();
    };

    // "+ Add a card" that opens into a box in place. Enter adds and keeps it open for the next.
    function quickAdd(lane) {
      if (adding?.lane !== lane)
        return el('button', { type: 'button', class: 'tasks-add', onclick: () => ((adding = { lane, text: '' }), paint()), text: `+ ${ext.t('phone.addCard')}` });
      const input = el('textarea', { class: 'tasks-add-input', rows: 2, maxlength: 300, placeholder: ext.t('phone.titlePlaceholder') });
      input.value = adding.text;
      input.addEventListener('input', () => (adding.text = input.value));
      const add = async () => {
        const title = input.value.trim();
        if (!title) return input.focus();
        input.disabled = true;
        const column = view.who;
        const res = await safe(ext, () => ext.call('addCard', ext.office, { title, column, stage: lane === 'backlog' ? undefined : lane }, knownOffice(ext)));
        input.disabled = false;
        if (res?.thrown || !ok(ext, res)) return;
        adding = { lane, text: '' };
        await load();
        root.querySelector('.tasks-add-input')?.focus();
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          add();
        }
      });
      setTimeout(() => input.isConnected && document.activeElement !== input && input.focus(), 0);
      return el(
        'div',
        { class: 'tasks-add-box' },
        input,
        el(
          'div',
          { class: 'tasks-add-actions' },
          el('button', { type: 'button', class: 'primary small', onclick: add, text: ext.t('phone.add') }),
          el('button', { type: 'button', class: 'link', onclick: () => ((adding = null), paint()), text: '✕' }),
        ),
      );
    }

    const load = async () => {
      try {
        board = await loadBoard(ext);
      } catch (err) {
        if (ext.live()) fill(root, ext.empty(ext.errorText(err)));
        return;
      }
      // Typing a new card: the board updates under it without closing the box.
      if (adding && root.contains(document.activeElement) && document.activeElement.classList.contains('tasks-add-input')) adding.text = document.activeElement.value;
      paint();
    };
    fill(root, ext.spinner());
    ext.on('boards', load);
    ext.on('agents', paint);
    ext.on('connected', load);
    await load();
  }

  // A card on the board: status stripe, title, and badges at the bottom (who has it, what the
  // agent is doing, repeats, has details, how long ago). Tap opens it; ⋯ or a long press opens
  // its actions.
  function cardTile(ext, board, card, showWho) {
    const { el } = ext;
    const agent = isAgentColumn(card.column) ? ext.agent(card.column) : null;
    const busy = card.run === 'running' || card.run === 'waiting';
    const stage = card.column === 'done' ? 'done' : card.column === 'todo' ? 'backlog' : stageOf(card);
    let pressed = null;
    let longPress = false;
    const node = el(
      'div',
      {
        class: `tasks-tile ${stage}${card.run === 'waiting' ? ' urgent' : ''}${card.starting ? ' starting' : ''}`,
        role: 'button',
        tabindex: 0,
        onclick: () => {
          if (longPress) return (longPress = false);
          ext.go('card', { id: card.id });
        },
        oncontextmenu: (ev) => {
          ev.preventDefault();
          cardSheet(ext, board, card);
        },
      },
      el('div', { class: 'tasks-tile-title', text: cardTitle(card) }),
      el(
        'div',
        { class: 'tasks-tile-meta' },
        showWho && card.column !== 'done' ? face(ext, person(ext, board, card.column), 'tasks-face small') : null,
        card.column === 'done' && card.doneBy && card.doneBy !== 'you' && board.columns.some((c) => c.id === card.doneBy) ? face(ext, person(ext, board, card.doneBy), 'tasks-face small') : null,
        runBadge(ext, card),
        card.hasDetails ? el('span', { class: 'tasks-badge', title: ext.t('phone.details'), text: '≡' }) : null,
        el('span', { class: 'tasks-tile-time', text: ext.timeAgo(card.doneAt || card.activeAt || card.runAt || card.createdAt) }),
        el('button', {
          type: 'button',
          class: 'tasks-more',
          'aria-label': ext.t('phone.more'),
          onclick: (ev) => {
            ev.stopPropagation();
            cardSheet(ext, board, card);
          },
          text: '⋯',
        }),
      ),
      agent?.activity && busy ? el('div', { class: 'card-activity tasks-tile-activity', text: `${agent.activity.emoji} ${agent.activity.text}` }) : null,
      canStart(card)
        ? el('button', {
            type: 'button',
            class: 'primary small tasks-tile-start',
            onclick: (ev) => {
              ev.stopPropagation();
              startCard(ext, board, card, ev.currentTarget);
            },
            text: card.recurring ? ext.t('phone.runNow') : ext.t('phone.start'),
          })
        : null,
    );
    // Long press (Trello opens the card's menu the same way). A move of the finger cancels it.
    node.addEventListener('touchstart', () => {
      clearTimeout(pressed);
      pressed = setTimeout(() => {
        longPress = true;
        navigator.vibrate?.(10);
        cardSheet(ext, board, card);
      }, 500);
    }, { passive: true });
    for (const type of ['touchend', 'touchmove', 'touchcancel']) node.addEventListener(type, () => clearTimeout(pressed), { passive: true });
    return node;
  }

  // ---------- One card ----------

  function progressBlock(ext, board, card, info) {
    const { el } = ext;
    const steps = ['queued', 'running', 'review'];
    const state = card.starting ? 'queued' : card.run;
    const agent = info?.agent || null;
    const rows = [];
    if (!isAgentColumn(card.column)) {
      rows.push(el('p', { class: 'muted', text: card.column === 'done' ? ext.t('phone.cardDone') : ext.t('phone.notAssigned') }));
    } else if (!state && !card.startedAt) {
      rows.push(el('p', { class: 'muted', text: ext.t('phone.notStarted', { name: columnLabel(ext, board, card.column) }) }));
    } else {
      const at = state === 'waiting' || state === 'stopped' ? 1 : Math.max(0, steps.indexOf(state));
      rows.push(
        el(
          'div',
          { class: 'tasks-steps' },
          steps.map((step, i) =>
            el('div', { class: `step${i < at ? ' done' : ''}${i === at ? ` now ${state || ''}` : ''}` }, el('span', { class: 'dot' }), el('span', { text: ext.t(`phone.step.${step}`) })),
          ),
        ),
      );
      const bits = [state ? ext.t(`phone.run.${state}`) : ext.t('phone.started')];
      if (card.runAt) bits.push(ext.timeAgo(card.runAt));
      if (card.tokens) bits.push(`${ext.shortTokens(card.tokens)} tokens`);
      rows.push(el('div', { class: `tasks-line ${state || ''}`, text: bits.join(' · ') }));
      if (agent?.activity && (state === 'running' || state === 'waiting' || state === 'queued')) rows.push(el('div', { class: 'muted', text: `${agent.activity.emoji} ${agent.activity.text}` }));
      if (info?.reply)
        rows.push(el('div', { class: 'tasks-reply' }, el('div', { class: 'field-label', text: ext.t('phone.lastReply', { name: agent?.name || '' }) }), el('div', { class: 'bubble-text' }, ext.richText(info.reply))));
    }
    if (agent) rows.push(el('button', { type: 'button', class: 'small', onclick: () => ext.openAgent(agent.id), text: ext.t('phone.openChat', { name: agent.name }) }));
    return el('section', { class: 'tasks-box' }, el('h2', { text: ext.t('phone.progress') }), rows);
  }

  async function renderCard(ext) {
    const { el, fill, root } = ext;
    const id = ext.params.id;
    ext.setTitle(ext.t('phone.task'));
    ext.onLeave(closeSheet);

    const paint = (board, info) => {
      if (!ext.live()) return;
      const card = board?.cards.find((c) => c.id === id);
      if (!card) {
        ext.toast(ext.t('phone.cardGone'));
        return ext.back();
      }
      // Status and assignee as buttons that open a sheet (Jira's status lozenge and assignee).
      const stage = card.column === 'done' ? 'done' : card.column === 'todo' ? 'backlog' : stageOf(card);
      const stageName = stage === 'backlog' ? ext.t('phone.col.todo') : stage === 'done' ? ext.t('phone.col.done') : ext.t(`phone.stage.${stage}`);
      const owner = person(ext, board, ownerOf(board, card));
      const pills = el(
        'div',
        { class: 'tasks-pills' },
        el(
          'button',
          { type: 'button', class: `tasks-status ${stage}`, disabled: card.starting || undefined, onclick: () => sheet(ext, ext.t('phone.status'), statusItems(ext, board, card)) },
          el('span', { text: `${STAGE_ICON[stage]} ${stageName}` }),
          el('span', { class: 'tasks-caret', text: '▾' }),
        ),
        el(
          'button',
          { type: 'button', class: 'tasks-assignee', disabled: card.starting || undefined, onclick: () => sheet(ext, ext.t('phone.assignedTo'), assignItems(ext, board, card)) },
          face(ext, owner, 'tasks-face small'),
          el('span', { text: card.column === 'todo' ? ext.t('phone.nobody') : owner.name }),
          el('span', { class: 'tasks-caret', text: '▾' }),
        ),
      );
      const actions = [];
      if (canStart(card))
        actions.push(el('button', { type: 'button', class: 'primary', onclick: (ev) => startCard(ext, board, card, ev.currentTarget), text: card.recurring ? ext.t('phone.runNow') : ext.t('phone.start') }));
      if (card.column !== 'done') actions.push(el('button', { type: 'button', onclick: () => move(ext, board, card, 'done'), text: ext.t('phone.markDone') }));
      if (!card.readOnly) actions.push(el('button', { type: 'button', onclick: () => ext.go('form', { id: card.id }), text: ext.t('phone.edit') }));
      if (card.deletable)
        actions.push(
          el('button', {
            type: 'button',
            class: 'link danger',
            onclick: async () => {
              if (!ext.confirm(ext.t('phone.deleteConfirm', { title: card.title }))) return;
              if (ok(ext, await safe(ext, () => ext.call('deleteCard', board.cwd, card.id)), ext.t('phone.deleted'))) ext.back();
            },
            text: ext.t('phone.delete'),
          }),
        );
      fill(
        root,
        el(
          'div',
          { class: 'tasks-card' },
          pills,
          el('h1', { class: 'tasks-card-title', text: cardTitle(card) }),
          progressBlock(ext, board, card, info),
          info?.handoff?.length ? el('p', { class: 'muted', text: ext.t('phone.handoffNext', { names: info.handoff.join(' → ') }) }) : null,
          info?.details ? el('section', { class: 'tasks-box' }, el('h2', { text: ext.t('phone.details') }), el('div', { class: 'bubble-text' }, ext.richText(info.details))) : null,
          el('div', { class: 'form-actions tasks-actions' }, actions),
        ),
      );
    };

    // The card, its details, and the agent's last reply while it works on it.
    const load = async () => {
      try {
        const [board, card] = await Promise.all([loadBoard(ext), ext.call('card', ext.office, id)]);
        let info = null;
        if (card) {
          const agent = card.agentId ? ext.agent(card.agentId) : null;
          let reply = null;
          if (agent && card.started) {
            const detail = await ext.agentDetail(agent.id);
            reply = [...(detail?.chat || [])].reverse().find((m) => m.role === 'assistant')?.text || null;
            if (reply && reply.length > 1500) reply = `${reply.slice(0, 1500)}…`;
          }
          info = { details: card.details, handoff: card.handoff, agent, reply };
        }
        paint(board, info);
      } catch (err) {
        if (ext.live()) fill(root, ext.empty(ext.errorText(err)));
      }
    };
    fill(root, ext.spinner());
    ext.on('boards', load);
    ext.on('agents', load);
    ext.on('connected', load);
    await load();
  }

  // ---------- New card / edit card ----------

  async function renderForm(ext) {
    const { el, root } = ext;
    const id = ext.params.id || null;
    ext.setTitle(id ? ext.t('phone.editTask') : ext.t('phone.newTask'));
    root.replaceChildren(ext.spinner());
    let board;
    let details = '';
    try {
      board = await loadBoard(ext);
      if (id) details = (await ext.call('card', ext.office, id))?.details || '';
    } catch (err) {
      return ext.live() && root.replaceChildren(ext.empty(ext.errorText(err)));
    }
    if (!ext.live()) return;
    const card = id ? board?.cards.find((c) => c.id === id) : null;
    if (id && !card) return ext.back();

    const title = el('input', { type: 'text', maxlength: 300, placeholder: ext.t('phone.titlePlaceholder'), autocomplete: 'off' });
    title.value = card?.title || '';
    const text = el('textarea', { rows: 6, placeholder: ext.t('phone.detailsPlaceholder') });
    text.value = details;
    const columns = board?.columns || [
      { id: 'todo', name: '' },
      { id: 'me', name: ext.me().name || 'Me' },
      ...ext.agents().map((a) => ({ id: a.id, name: a.name })),
    ];
    const assign = card ? null : el('select', {}, columns.filter((c) => c.id !== 'done').map((c) => new Option(c.name && c.id !== 'todo' ? c.name : columnLabel(ext, board, c.id), c.id)));
    const startNow = el('input', { type: 'checkbox' });
    const startBox = el('label', { class: 'check-row' }, startNow, el('span', { text: ext.t('phone.startNow') }));
    const paintStart = () => startBox.classList.toggle('hidden', !assign || !isAgentColumn(assign.value));
    if (assign && ext.params.column && columns.some((c) => c.id === ext.params.column)) assign.value = ext.params.column;
    assign?.addEventListener('change', paintStart);
    paintStart();

    const save = el('button', { type: 'submit', class: 'primary', text: card ? ext.t('phone.save') : ext.t('phone.create') });
    const form = el(
      'form',
      {
        class: 'agent-form',
        onsubmit: async (ev) => {
          ev.preventDefault();
          if (!title.value.trim()) {
            title.focus();
            return ext.toast(ext.t('phone.err.empty'), true);
          }
          save.disabled = true;
          const body = { title: title.value.trim(), details: text.value };
          const res = await safe(ext, () =>
            card ? ext.call('editCard', ext.office, id, body) : ext.call('addCard', ext.office, { ...body, column: assign.value, start: isAgentColumn(assign.value) && startNow.checked }, knownOffice(ext)),
          );
          save.disabled = false;
          if (res?.thrown) return;
          // A new card that was made but did not start still opens.
          if (!card && res?.id) {
            ok(ext, res, ext.t('phone.created'));
            return ext.replace('card', { id: res.id });
          }
          if (ok(ext, res, card ? ext.t('phone.saved') : ext.t('phone.created'))) ext.back();
        },
      },
      ext.field(ext.t('phone.taskTitle'), title),
      ext.field(ext.t('phone.details'), text),
      assign ? ext.field(ext.t('phone.assignedTo'), assign) : null,
      startBox,
      el('div', { class: 'form-actions' }, el('button', { type: 'button', text: ext.t('phone.cancel'), onclick: () => ext.back() }), save),
    );
    root.replaceChildren(form);
    if (!card) title.focus();
  }

  MiniOfficePhone.extension({
    render(ext) {
      if (ext.view === 'card') return renderCard(ext);
      if (ext.view === 'form') return renderForm(ext);
      return renderBoard(ext);
    },

    // The line under Tasks in the menu.
    async summary(ext) {
      const board = await loadBoard(ext);
      const cards = board?.cards || [];
      const review = cards.filter((c) => c.column !== 'done' && c.column !== 'todo' && stageOf(c) === 'review').length;
      if (review) return { text: ext.t('phone.sumReview', { n: review }), hot: true };
      const waiting = cards.filter((c) => c.run === 'waiting').length;
      if (waiting) return { text: ext.t('phone.sumWaiting', { n: waiting }), hot: true };
      const running = cards.filter((c) => c.run === 'running' || c.run === 'queued').length;
      if (running) return ext.t('phone.sumRunning', { n: running });
      const open = cards.filter((c) => c.column !== 'done').length;
      return open ? ext.t('phone.sumOpen', { n: open }) : '';
    },

    // Above the agent's message box: the cards this agent is working on.
    async agentActions(ext, agent) {
      const board = await ext.call('board', agent.cwd, true);
      const mine = (board?.cards || []).filter((c) => c.column === agent.id && (c.run === 'running' || c.run === 'waiting' || c.starting || stageOf(c) === 'review'));
      return mine.slice(0, 3).map((card) => ({
        label: (card.title.length > 24 ? `${card.title.slice(0, 23)}…` : card.title),
        tone: card.run === 'waiting' ? 'accent' : stageOf(card) === 'review' ? 'ok' : '',
        onclick: () => ext.go('card', { id: card.id }),
      }));
    },
  });
})();
