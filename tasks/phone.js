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
  const cardTitle = (card) => `${card.recurring ? '↻ ' : ''}${card.jiraKey ? `${card.jiraKey} · ` : ''}${card.title}`;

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

  // ---------- The board ----------

  async function renderBoard(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('title'));
    ext.action({ label: ext.t('phone.newTask'), onclick: () => ext.go('form') });
    let board = null;
    let column = ext.params.column || null;

    const paint = () => {
      if (!ext.live()) return;
      if (!board || !board.cards.length) return fill(root, ext.empty(ext.t('phone.noCards')));
      const counts = Object.fromEntries(board.columns.map((c) => [c.id, board.cards.filter((x) => x.column === c.id).length]));
      // First open: the column that needs you (waiting, review), else the first with cards.
      if (!column || !counts[column]) {
        const hot = board.cards.find((c) => c.run === 'waiting' || c.run === 'review') || board.cards.find((c) => c.column !== 'done');
        column = hot?.column || board.columns.find((c) => counts[c.id])?.id || 'todo';
      }
      const chips = el(
        'div',
        { class: 'tasks-chips', role: 'tablist' },
        board.columns
          .filter((c) => counts[c.id] || c.id === column)
          .map((c) =>
            el(
              'button',
              {
                type: 'button',
                role: 'tab',
                'aria-selected': String(c.id === column),
                class: `tasks-chip${c.id === column ? ' on' : ''}`,
                onclick: () => {
                  column = c.id;
                  ext.replace('', { column });
                },
              },
              el('span', { text: columnLabel(ext, board, c.id) }),
              el('span', { class: 'tasks-count', text: String(counts[c.id] || 0) }),
            ),
          ),
      );
      let cards = board.cards.filter((c) => c.column === column);
      const total = cards.length;
      if (column === 'done') cards = cards.slice(-DONE_SHOWN).reverse();
      // A person's cards: one group per status, Ready to review first (it needs you).
      const person = isAgentColumn(column) || column === 'me';
      const groups = person
        ? ['review', 'in_progress', 'todo']
            .map((stage) => [stage, cards.filter((c) => stageOf(c) === stage)])
            .filter(([, list]) => list.length)
            .map(([stage, list]) =>
              el('section', { class: `group tasks-col stage-${stage}` }, el('h2', { class: 'tasks-stage', text: `${ext.t(`phone.stage.${stage}`)} · ${list.length}` }), list.map((card) => cardRow(ext, board, card))),
            )
        : [
            el(
              'section',
              { class: `group tasks-col${column === 'done' ? ' done' : ''}` },
              cards.map((card) => cardRow(ext, board, card)),
              column === 'done' && total > cards.length ? el('p', { class: 'muted', text: ext.t('phone.doneShown', { n: cards.length, total }) }) : null,
            ),
          ];
      fill(root, chips, ...groups);
    };

    const load = async () => {
      try {
        board = await loadBoard(ext);
      } catch (err) {
        if (ext.live()) fill(root, ext.empty(ext.errorText(err)));
        return;
      }
      paint();
    };
    fill(root, ext.spinner());
    ext.on('boards', load);
    ext.on('agents', paint);
    ext.on('connected', load);
    await load();
  }

  function cardRow(ext, board, card) {
    const { el } = ext;
    const agent = isAgentColumn(card.column) ? ext.agent(card.column) : null;
    const busy = card.run === 'running' || card.run === 'waiting';
    return el(
      'div',
      { class: `card${card.run === 'waiting' ? ' urgent' : ''}`, role: 'button', tabindex: 0, onclick: () => ext.go('card', { id: card.id }) },
      el('div', { class: 'card-title', text: cardTitle(card) }),
      el(
        'div',
        { class: 'card-meta' },
        agent ? el('span', { class: 'tasks-who', text: agent.name }) : null,
        runBadge(ext, card),
        agent?.activity && busy ? el('span', { class: 'card-activity', text: `${agent.activity.emoji} ${agent.activity.text}` }) : null,
        canStart(card)
          ? el('button', {
              type: 'button',
              class: 'primary small',
              onclick: (ev) => {
                ev.stopPropagation();
                startCard(ext, board, card, ev.currentTarget);
              },
              text: card.recurring ? ext.t('phone.runNow') : ext.t('phone.start'),
            })
          : null,
      ),
    );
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

    const paint = (board, info) => {
      if (!ext.live()) return;
      const card = board?.cards.find((c) => c.id === id);
      if (!card) {
        ext.toast(ext.t('phone.cardGone'));
        return ext.back();
      }
      const assign = el(
        'select',
        {
          disabled: card.starting || undefined,
          onchange: async () => {
            const res = await safe(ext, () => ext.call('moveCard', board.cwd, card.id, assign.value));
            if (!ok(ext, res, ext.t('phone.cardMoved', { name: columnLabel(ext, board, assign.value) }))) assign.value = card.column;
          },
        },
        board.columns.map((c) => new Option(columnLabel(ext, board, c.id), c.id)),
      );
      assign.value = card.column;
      // Status in the person's row.
      const status = isAgentColumn(card.column) || card.column === 'me'
        ? el(
            'select',
            {
              disabled: card.starting || undefined,
              onchange: async () => {
                const res = await safe(ext, () => ext.call('moveCard', board.cwd, card.id, card.column, status.value));
                if (!ok(ext, res, ext.t('phone.cardMoved', { name: ext.t(`phone.stage.${status.value}`) }))) status.value = stageOf(card);
              },
            },
            STAGES.map((stage) => new Option(ext.t(`phone.stage.${stage}`), stage)),
          )
        : null;
      if (status) status.value = stageOf(card);
      const actions = [];
      if (canStart(card))
        actions.push(el('button', { type: 'button', class: 'primary', onclick: (ev) => startCard(ext, board, card, ev.currentTarget), text: card.recurring ? ext.t('phone.runNow') : ext.t('phone.start') }));
      if (card.column !== 'done')
        actions.push(
          el('button', {
            type: 'button',
            onclick: async () => ok(ext, await safe(ext, () => ext.call('moveCard', board.cwd, card.id, 'done')), ext.t('phone.cardMoved', { name: ext.t('phone.col.done') })),
            text: ext.t('phone.markDone'),
          }),
        );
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
          el('h1', { class: 'tasks-card-title', text: cardTitle(card) }),
          card.jiraUrl ? el('a', { class: 'muted', href: card.jiraUrl, target: '_blank', rel: 'noopener', text: card.jiraKey }) : null,
          ext.field(ext.t('phone.assignedTo'), assign),
          status ? ext.field(ext.t('phone.status'), status) : null,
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
      const review = cards.filter((c) => c.run === 'review').length;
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
      const mine = (board?.cards || []).filter((c) => c.column === agent.id && (c.run === 'running' || c.run === 'waiting' || c.run === 'review' || c.starting));
      return mine.slice(0, 3).map((card) => ({
        label: card.jiraKey || (card.title.length > 24 ? `${card.title.slice(0, 23)}…` : card.title),
        tone: card.run === 'waiting' ? 'accent' : card.run === 'review' ? 'ok' : '',
        onclick: () => ext.go('card', { id: card.id }),
      }));
    },
  });
})();
