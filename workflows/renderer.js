// Workflows extension, window part: its own screen (icon on the left bar) with the offices on the
// side bar and the workflows of the selected one in the center (list, run, editor), the "Workflows" menu on the agent page and "Run workflow" in
// the palette (⌘P). The runner is in main.js.
MiniOffice.extension((ext) => {
  const { el, button, section, chime } = ext.ui;
  // The app's toasts (newer apps); older ones only have the flash line on the screen.
  const toast = typeof ext.ui.toast === 'function' ? ext.ui.toast : null;
  const t = ext.t;
  const STEP_ICON = { shell: '⌨', claude: '✳' };
  const CURRENT = '@current'; // the agent it is started from (see runner.js)
  const WORKFLOW = '@workflow'; // a step that uses the workflow's agent
  const key = (cwd, id) => `${cwd}\n${id}`;

  const workflows = new Map(); // cwd -> [workflow], loaded when the tab opens
  const runs = new Map(); // key -> last run state
  const nextRuns = new Map(); // cwd -> { [id]: ms } next scheduled run (main.js plans them)
  const openOutput = new Set(); // `${key}\n${step}`: outputs left open
  let editing = null; // { cwd, id|null, name, steps } while the editor is open
  let body = null; // the screen body while it is open
  let selected = null; // office shown on the screen
  let flashText = '';

  const isShown = (cwd) => body && ext.view.isOpen() && selected === cwd;
  const rerender = () => {
    ext.view.rerender();
    ext.side.rerender();
  };

  // Opens the screen on one office.
  function showOffice(cwd) {
    if (selected !== cwd) editing = null;
    selected = cwd;
    if (globalOffice) ext.offices.set(cwd);
    if (ext.view.isOpen()) {
      ext.view.rerender();
      ext.side.rerender();
    } else ext.view.open();
  }

  // Default office: the open conversation's, else the first one with workflows, else the first.
  // The app's office switcher (top bar): the screen shows the picked office. Older apps have
  // none, and then the side bar lists the offices.
  const globalOffice = typeof ext.offices.current === 'function';
  const globalPick = () => {
    const cwd = ext.offices.current();
    return ext.offices.list().some((o) => o.cwd === cwd) ? cwd : null;
  };

  function pickOffice() {
    if (globalOffice) return globalPick();
    const offices = ext.offices.list();
    if (selected && offices.some((o) => o.cwd === selected)) return selected;
    const active = ext.agents.active();
    if (active && offices.some((o) => o.cwd === active.cwd)) return active.cwd;
    return (offices.find((o) => workflows.get(o.cwd)?.length) || offices[0])?.cwd || null;
  }

  function paintBadge() {
    let n = 0;
    for (const state of runs.values()) if (state.state === 'running') n++;
    ext.view.setBadge(n || '');
  }

  const loading = new Set(); // offices being read now (the agent bar asks on every paint)

  async function load(cwd) {
    if (loading.has(cwd)) return;
    loading.add(cwd);
    let list;
    let states;
    try {
      let next;
      [list, states, next] = await Promise.all([ext.invoke('list', cwd), ext.invoke('runs', cwd), ext.invoke('next', cwd).catch(() => ({}))]);
      nextRuns.set(cwd, next || {});
    } finally {
      loading.delete(cwd);
    }
    workflows.set(cwd, list || []);
    for (const state of states || []) runs.set(key(state.cwd, state.id), state);
    ext.agentBar.refresh();
    paintBadge();
    if (isShown(cwd) && !editing) rerender();
    else ext.side.rerender(); // counts in the side bar
  }

  async function save(cwd, list) {
    workflows.set(cwd, await ext.invoke('save', cwd, list));
    ext.agentBar.refresh();
    ext.side.rerender();
  }

  // The current agent outside the agent page: the open conversation, if it is from this office.
  const openAgent = (cwd) => {
    const a = ext.agents.active();
    return a?.cwd === cwd ? a : null;
  };

  // show: open the Workflows tab to follow the run (the agent page has its own buttons).
  // current: the agent it is started from; by default the open conversation.
  // inputs: the values of the workflow's form. A workflow with a form asks for them first.
  async function start(cwd, id, { show = true, current = openAgent(cwd)?.id, inputs } = {}) {
    const wfSaved = (workflows.get(cwd) || []).find((w) => w.id === id);
    if (wfSaved?.inputs?.length && !inputs) return askForm(cwd, wfSaved, (values) => start(cwd, id, { show, current, inputs: values }));
    const res = await ext.invoke('run', cwd, id, current || null, inputs || null);
    const errorText = { noCurrent: t('error.noCurrent'), missingInput: t('error.missingInput') };
    flashText = !res?.error || res.error === 'running' ? '' : errorText[res.error] || t('error.start');
    // Started from the agent page the screen doesnt open, so the error goes in a toast.
    if (flashText && toast) {
      const wf = (workflows.get(cwd) || []).find((w) => w.id === id);
      toast({ tone: 'error', text: t('toast.notStarted', { name: wf?.name || '' }), detail: flashText });
      if (!show) flashText = '';
    }
    if (show && !isShown(cwd)) showOffice(cwd);
    else if (isShown(cwd)) rerender();
  }

  const agentName = (id) => (id === CURRENT ? t('agent.current') : ext.agents.get(id)?.name || t('step.goneAgent'));
  const stepAgent = (wf, step) => (step.agentId === WORKFLOW || !step.agentId ? wf.agent || CURRENT : step.agentId);
  const stepLabel = (wf, step) => (step.type === 'shell' ? step.command.split('\n')[0] : `${agentName(stepAgent(wf, step))}: ${step.prompt.split('\n')[0]}`);
  // Agents the workflow talks to, in order (CURRENT stays CURRENT). Same as runner.js.
  const agentsOf = (wf) => [...new Set(wf.steps.filter((s) => s.type === 'claude').map((s) => stepAgent(wf, s)))];

  // Avatar of an agent; CURRENT shows the current agent if there is one, else a ◎ mark.
  function avatar(id, current, cls = 'wf-avatar') {
    const a = id === CURRENT ? current : ext.agents.get(id);
    if (!a?.avatar) {
      const mark = el('span', `${cls} wf-avatar-mark`, id === CURRENT ? '◎' : '?');
      mark.title = agentName(id);
      return mark;
    }
    const img = el('img', cls);
    img.src = a.avatar;
    img.alt = '';
    img.draggable = false;
    img.title = id === CURRENT ? `${t('agent.current')}: ${a.name}` : a.name;
    return img;
  }

  function avatars(wf, current) {
    const box = el('span', 'wf-avatars');
    for (const id of agentsOf(wf)) box.append(avatar(id, current));
    return box;
  }
  // ---------- Schedule ----------

  // Short weekday names in the app's language, 0 = Sunday (2026-01-04 was a Sunday).
  const dayName = (d) => new Date(2026, 0, 4 + d).toLocaleDateString(ext.locale(), { weekday: 'short' });

  // "Every day at 09:00", "Mon, Wed at 18:30", "Every 30 minutes".
  function scheduleText(sc) {
    if (sc.kind === 'daily') return t('schedule.dailyAt', { time: sc.time });
    if (sc.kind === 'weekly') return t('schedule.daysAt', { days: sc.days.map(dayName).join(', '), time: sc.time });
    return t(`schedule.every.${sc.unit}${sc.every === 1 ? '.one' : ''}`, { n: sc.every });
  }

  // When the next run is: "14:30", "tomorrow 09:00", "Fri 09:00", or a date.
  function whenText(ms) {
    const at = new Date(ms);
    const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((day(at) - day(new Date())) / 86400000);
    if (days <= 0) return clock(ms);
    if (days === 1) return t('schedule.tomorrow', { time: clock(ms) });
    if (days < 7) return `${dayName(at.getDay())} ${clock(ms)}`;
    return `${at.toLocaleDateString(ext.locale(), { day: 'numeric', month: 'short' })} ${clock(ms)}`;
  }

  // The workflow asks the current agent for something: a schedule can't run it.
  const needsCurrent = (agent, steps) => agent === CURRENT && steps.some((s) => s.type === 'claude' && (s.agentId === WORKFLOW || s.agentId === CURRENT || !s.agentId));

  const clock = (ms) => new Date(ms).toLocaleTimeString(ext.locale(), { hour: '2-digit', minute: '2-digit' });
  // 8s, 1m 05s, 1h 02m
  function took(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  // How a finished run ended, in words: { tone, text, detail, failedAt }.
  function outcome(state) {
    const wf = (workflows.get(state.cwd) || []).find((w) => w.id === state.id);
    const total = state.steps.length;
    const time = state.endedAt && state.startedAt ? t('result.took', { time: took(state.endedAt - state.startedAt) }) : '';
    if (state.state === 'done') return { tone: 'ok', text: t('result.done'), detail: time, failedAt: -1 };
    const at = state.steps.findIndex((st) => st.state === 'failed' || st.state === 'cancelled');
    const st = state.steps[at];
    const step = wf?.steps[at];
    const bits = [];
    if (step) bits.push(stepLabel(wf, step));
    if (st?.type === 'shell' && st.code !== undefined && st.code !== 0) bits.push(t('result.exit', { code: st.code }));
    const where = at >= 0 ? t(state.state === 'failed' ? 'result.failedAt' : 'result.stoppedAt', { n: at + 1, total }) : t(`state.${state.state}`);
    return { tone: 'error', text: where, detail: bits.join(' · '), failedAt: at };
  }

  // Toast when a run ends: green when it worked, red with the step that broke and its output.
  function announce(state) {
    const office = ext.offices.get(state.cwd)?.name || '';
    const result = outcome(state);
    if (result.failedAt >= 0 && (state.steps[result.failedAt]?.output || '').trim()) openOutput.add(`${key(state.cwd, state.id)}\n${result.failedAt}`);
    if (!toast) return;
    const text = t(`toast.${state.state}`, { name: state.name });
    const detail = [result.tone === 'ok' ? '' : result.text, result.detail, office].filter(Boolean).join(' · ');
    const actions = [{ label: result.tone === 'ok' ? t('toast.open') : t('toast.seeOutput'), run: () => showOffice(state.cwd) }];
    toast({ tone: state.state === 'done' ? 'ok' : state.state === 'cancelled' ? 'info' : 'error', icon: state.state === 'cancelled' ? '■' : undefined, text, detail, actions });
  }

  // ---------- Run form ----------

  // The form of a workflow, asked when it runs. Last values per workflow, so running it again
  // starts from what was typed (the session only).
  const lastValues = new Map(); // key -> { name: value }
  const formModal = el('div', 'modal hidden wf-form-modal');
  document.body.append(formModal);
  ext.onDispose(() => formModal.remove());
  let closeForm = null;

  function askForm(cwd, wf, onRun) {
    closeForm?.();
    const last = lastValues.get(key(cwd, wf.id)) || {};
    const form = el('form', 'dialog wf-form');
    form.autocomplete = 'off';
    form.append(el('h2', '', `▶ ${wf.name}`));
    const fields = wf.inputs.map((f, i) => {
      const id = `wf-form-${i}`;
      const label = el('label', 'wf-form-label', f.required ? `${f.label} *` : f.label);
      label.htmlFor = id;
      const control = el(f.type === 'long' ? 'textarea' : 'input', 'wf-form-input');
      control.id = id;
      if (f.type === 'long') control.rows = 4;
      else control.type = 'text';
      control.value = last[f.name] ?? f.default ?? '';
      control.placeholder = f.default ? t('form.defaultIs', { value: f.default.split('\n')[0] }) : '';
      control.spellcheck = f.type === 'long';
      // Enter runs from a one-line field; ⌘Enter from anywhere.
      control.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
          ev.preventDefault();
          form.requestSubmit();
        }
      });
      form.append(label, control);
      return { f, control };
    });
    const flash = el('p', 'hub-flash error');
    const actions = el('div', 'form-actions');
    const cancel = button('', t('cancel'), () => closeForm());
    const run = el('button', 'primary', `▶ ${t('run')}`);
    run.type = 'submit';
    actions.append(el('span', 'spacer'), cancel, run);
    form.append(flash, actions);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const values = {};
      for (const { f, control } of fields) {
        const v = control.value.trim();
        if (f.required && !v && !f.default) {
          flash.textContent = t('form.required', { label: f.label });
          control.focus();
          return;
        }
        values[f.name] = v;
      }
      lastValues.set(key(cwd, wf.id), values);
      closeForm();
      onRun(values);
    });
    const onKey = (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      closeForm();
    };
    formModal.replaceChildren(form);
    formModal.classList.remove('hidden');
    document.addEventListener('keydown', onKey, true);
    closeForm = () => {
      document.removeEventListener('keydown', onKey, true);
      formModal.classList.add('hidden');
      formModal.replaceChildren();
      closeForm = null;
    };
    fields[0]?.control.focus();
  }
  formModal.addEventListener('mousedown', (ev) => ev.target === formModal && closeForm?.());
  ext.onDispose(() => closeForm?.());

  // ---------- List ----------

  // ---------- Side bar: the offices ----------

  // Each office with how many workflows it has (highlighted while one runs). Click shows them.
  function renderSide(container) {
    const offices = ext.offices.list();
    if (!offices.length) return container.append(el('p', 'hint wf-side-none', t('noOffice')));
    const current = pickOffice();
    for (const office of offices) {
      if (!workflows.has(office.cwd)) load(office.cwd);
      const list = workflows.get(office.cwd) || [];
      const running = list.filter((wf) => runs.get(key(office.cwd, wf.id))?.state === 'running').length;
      const row = button(`side-item${office.cwd === current ? ' on' : ''}${running ? ' busy' : ''}`, '', () => showOffice(office.cwd), office.cwd);
      row.append(el('span', 'wf-side-icon', '▤'), el('span', 'side-item-label', office.name));
      if (list.length) {
        const count = el('span', 'side-item-count', running ? `▶ ${running}` : String(list.length));
        count.title = running ? t('agentBar.running', { n: running }) : '';
        row.append(count);
      }
      container.append(row);
    }
  }

  // ---------- List ----------

  function renderList(cwd) {
    if (!cwd) {
      body.append(el('p', 'hint', t('noOffice')));
      return;
    }
    const list = workflows.get(cwd);
    const box = section(ext.offices.get(cwd).name, button('hub-action', `+ ${t('new')}`, () => edit(cwd, null)));
    box.append(el('p', 'hint', t('hint')), el('p', 'hub-flash error', flashText));
    if (!list) {
      box.append(el('p', 'hint', '…'));
      load(cwd);
    } else if (!list.length) box.append(el('p', 'hint', t('empty')));
    const wrap = el('div', 'wf-list');
    for (const wf of list || []) wrap.append(card(cwd, wf));
    box.append(wrap);
    body.append(box);
  }

  function card(cwd, wf) {
    const state = runs.get(key(cwd, wf.id));
    const running = state?.state === 'running';
    const node = el('div', 'wf-card');
    node.dataset.state = state?.state || 'idle';
    const head = el('div', 'wf-head');
    const title = el('div', 'wf-title');
    const current = openAgent(cwd);
    if (agentsOf(wf).length) title.append(avatars(wf, current));
    title.append(el('span', 'wf-name', wf.name));
    if (agentsOf(wf).length) title.append(el('span', 'wf-who', agentName(wf.agent || CURRENT)));
    if (state) {
      const who = state.runAs ? ` · ${ext.agents.get(state.runAs)?.name || ''}` : '';
      const by = state.by === 'schedule' ? `⏰ ` : '';
      title.append(el('span', `wf-badge ${state.state}`, `${by}${t(`state.${state.state}`)} · ${clock(state.endedAt || state.startedAt)}${who}`));
    }
    const actions = el('div', 'wf-actions');
    if (running) actions.append(button('hub-action wf-stop', `■ ${t('stop')}`, () => ext.invoke('cancel', cwd, wf.id)));
    else {
      const needsCurrent = agentsOf(wf).includes(CURRENT);
      const runTitle = needsCurrent ? (current ? t('runAs', { name: current.name }) : t('error.noCurrent')) : '';
      actions.append(
        button('hub-action wf-run', `▶ ${t('run')}`, () => start(cwd, wf.id), runTitle),
        button('hub-action', '✎', () => edit(cwd, wf.id), t('edit')),
        button('hub-action', '🗑', async () => {
          if (!ext.ui.confirm(t('confirmDelete', { name: wf.name }))) return;
          await save(cwd, workflows.get(cwd).filter((w) => w.id !== wf.id));
          rerender();
        }, t('delete')),
      );
    }
    head.append(title, actions);
    node.append(head);
    if (wf.schedule) {
      const at = nextRuns.get(cwd)?.[wf.id];
      const line = el('div', 'wf-schedule', `⏰ ${scheduleText(wf.schedule)}`);
      if (at) line.append(el('span', 'wf-schedule-next', t('schedule.next', { when: whenText(at) })));
      node.append(line);
    }
    if (wf.inputs?.length) {
      const line = el('div', 'wf-form-line');
      line.append(el('span', 'wf-form-icon', '📝'));
      for (const f of wf.inputs) {
        const v = state?.inputs?.[f.name];
        const chip = el('span', 'wf-form-chip', v ? `${f.label}: ${v.split('\n')[0]}` : f.label);
        chip.title = v ? `${f.label}\n${v}` : `{{${f.name}}}`;
        line.append(chip);
      }
      node.append(line);
    }
    // How the last run ended, in one line under the name.
    if (state && state.state !== 'running') {
      const result = outcome(state);
      const line = el('div', `wf-result ${state.state}`);
      line.append(el('span', 'wf-result-text', `${result.tone === 'ok' ? '✓' : state.state === 'cancelled' ? '■' : '✕'} ${result.text}`));
      if (result.detail) line.append(el('span', 'wf-result-detail', result.detail));
      node.append(line);
    }
    const steps = el('ol', 'wf-steps');
    wf.steps.forEach((step, i) => {
      const st = state?.steps?.[i];
      const li = el('li', `wf-step ${st?.state || 'idle'}`);
      const row = el('div', 'wf-step-row');
      row.title = step.type === 'shell' ? step.command : step.prompt;
      row.append(
        step.type === 'claude' ? avatar(stepAgent(wf, step), current, 'wf-avatar wf-step-avatar') : el('span', 'wf-step-icon', STEP_ICON[step.type]),
        el('span', 'wf-step-text', stepLabel(wf, step)),
      );
      if (st && st.state !== 'pending' && st.state !== 'skipped') {
        const mark = { running: '…', done: '✓', failed: '✕', cancelled: '■' }[st.state] || '';
        const code = st.type === 'shell' && st.code !== undefined && st.code !== 0 ? ` (${st.code})` : '';
        row.append(el('span', 'wf-step-state', `${mark}${code}`));
      }
      li.append(row);
      if (st?.output) {
        const k = `${key(cwd, wf.id)}\n${i}`;
        const det = el('details', 'wf-output');
        det.open = openOutput.has(k);
        det.addEventListener('toggle', () => (det.open ? openOutput.add(k) : openOutput.delete(k)));
        det.append(el('summary', '', t('output')), el('pre', '', st.output));
        li.append(det);
      }
      steps.append(li);
    });
    node.append(steps);
    return node;
  }

  // ---------- Editor ----------

  function edit(cwd, id) {
    const wf = (workflows.get(cwd) || []).find((w) => w.id === id);
    editing = {
      cwd,
      id,
      name: wf?.name || '',
      agent: wf?.agent || CURRENT,
      steps: wf ? wf.steps.map((s) => ({ ...s })) : [{ type: 'shell', command: '' }],
      // The form: saved fields keep their name, new ones take it from the label.
      inputs: (wf?.inputs || []).map((f) => ({ ...f })),
      // The schedule form keeps every field, so switching kinds doesnt lose what was typed.
      schedule: {
        kind: 'off',
        time: '09:00',
        every: 30,
        unit: 'minutes',
        days: [1, 2, 3, 4, 5],
        ...(wf?.schedule || {}),
      },
    };
    paintEditor();
  }

  function closeEditor() {
    editing = null;
    rerender();
  }

  function paintEditor() {
    const ed = editing;
    if (!ed || !isShown(ed.cwd)) return;
    const team = ext.agents.list(ed.cwd);
    const box = section(`${ed.id ? `✎ ${t('edit')}` : `+ ${t('new')}`} · ${ext.offices.get(ed.cwd).name}`);
    const name = el('input', 'wf-input');
    name.type = 'text';
    name.placeholder = t('namePlaceholder');
    name.value = ed.name;
    name.addEventListener('input', () => (ed.name = name.value));
    box.append(el('label', 'wf-label', t('name')), name);

    // Who runs it: the current agent or a fixed one. Agent steps use it unless they pick another.
    const option = (value, text, selected) => {
      const o = el('option', '', text);
      o.value = value;
      o.selected = selected;
      return o;
    };
    const runAs = el('select', 'wf-select');
    if (ed.agent !== CURRENT && !team.some((a) => a.id === ed.agent)) ed.agent = CURRENT;
    runAs.append(option(CURRENT, `◎ ${t('agent.current')}`, ed.agent === CURRENT), ...team.map((a) => option(a.id, a.name, a.id === ed.agent)));
    const runAsRow = el('div', 'wf-row wf-runas');
    const paintRunAsAvatar = () => runAsRow.firstChild.replaceWith(avatar(ed.agent, null));
    runAsRow.append(el('span'), runAs);
    paintRunAsAvatar();
    runAs.addEventListener('change', () => {
      ed.agent = runAs.value;
      if (ed.schedule.kind !== 'off') paintEditor(); // the schedule warning depends on it
      else paintRunAsAvatar();
    });
    box.append(el('label', 'wf-label', t('agent.label')), runAsRow, el('p', 'hint', t('agent.hint')));

    box.append(el('label', 'wf-label', t('form.label')), inputsForm(ed), el('p', 'hint', t('form.hint')));

    const steps = el('ol', 'wf-edit-steps');
    ed.steps.forEach((step, i) => {
      const li = el('li', 'wf-edit-step');
      const top = el('div', 'wf-edit-top');
      const type = el('select', 'wf-select');
      for (const v of ['shell', 'claude']) {
        const o = el('option', '', `${STEP_ICON[v]} ${t(`step.${v}`)}`);
        o.value = v;
        o.selected = step.type === v;
        type.append(o);
      }
      type.addEventListener('change', () => {
        ed.steps[i] =
          type.value === 'shell'
            ? { type: 'shell', command: step.prompt || '' }
            : { type: 'claude', agentId: WORKFLOW, prompt: step.command || '' };
        paintEditor();
      });
      top.append(el('span', 'wf-edit-num', `${i + 1}`), type);
      if (step.type === 'claude') {
        const who = el('select', 'wf-select');
        if (step.agentId !== WORKFLOW && !team.some((a) => a.id === step.agentId)) step.agentId = WORKFLOW;
        who.append(option(WORKFLOW, t('step.workflowAgent'), step.agentId === WORKFLOW), ...team.map((a) => option(a.id, a.name, a.id === step.agentId)));
        who.addEventListener('change', () => (step.agentId = who.value));
        top.append(who);
      }
      const move = (d) => {
        const j = i + d;
        if (j < 0 || j >= ed.steps.length) return;
        [ed.steps[i], ed.steps[j]] = [ed.steps[j], ed.steps[i]];
        paintEditor();
      };
      const up = button('wf-icon', '↑', () => move(-1), t('up'));
      up.disabled = i === 0;
      const down = button('wf-icon', '↓', () => move(1), t('down'));
      down.disabled = i === ed.steps.length - 1;
      const del = button('wf-icon', '×', () => {
        ed.steps.splice(i, 1);
        paintEditor();
      }, t('removeStep'));
      top.append(el('span', 'wf-grow'), up, down, del);
      const field = step.type === 'shell' ? 'command' : 'prompt';
      const area = el('textarea', 'wf-input wf-code');
      area.rows = step.type === 'shell' ? 2 : 3;
      area.spellcheck = step.type === 'claude';
      area.placeholder = t(`step.${step.type}Placeholder`);
      area.value = step[field] || '';
      area.addEventListener('input', () => (step[field] = area.value));
      li.append(top, area);
      steps.append(li);
    });
    box.append(el('label', 'wf-label', t('steps')), steps);

    const adds = el('div', 'wf-row');
    adds.append(
      button('hub-action', `+ ${STEP_ICON.shell} ${t('step.shell')}`, () => {
        ed.steps.push({ type: 'shell', command: '' });
        paintEditor();
      }),
      button('hub-action', `+ ${STEP_ICON.claude} ${t('step.claude')}`, () => {
        ed.steps.push({ type: 'claude', agentId: WORKFLOW, prompt: '' });
        paintEditor();
      }),
    );
    box.append(adds, el('p', 'hint', t('outputHint')));
    if (ed.inputs.some((f) => f.label.trim())) box.append(el('p', 'hint', t('form.stepsHint', { names: ed.inputs.filter((f) => f.label.trim()).map((f) => `{{${fieldName(f)}}}`).join(' ') })));
    box.append(el('label', 'wf-label', t('schedule.label')), scheduleForm(ed));

    const flash = el('p', 'hub-flash error');
    const foot = el('div', 'wf-row wf-foot');
    foot.append(
      button('hub-action', t('cancel'), closeEditor),
      button('hub-action wf-run', t('save'), async () => {
        const filled = ed.steps.filter((s) => (s.type === 'shell' ? s.command?.trim() : s.prompt?.trim() && s.agentId));
        if (!filled.length) {
          flash.textContent = t('error.noSteps');
          return;
        }
        const schedule = formSchedule(ed.schedule);
        if (schedule?.error) {
          flash.textContent = t(schedule.error);
          return;
        }
        if (schedule && needsCurrent(ed.agent, filled)) {
          flash.textContent = t('error.scheduleCurrent');
          return;
        }
        const inputs = ed.inputs.filter((f) => f.label.trim()).map((f) => ({ name: fieldName(f), label: f.label.trim(), type: f.type, required: !!f.required, default: f.default || '' }));
        const names = inputs.map((f) => f.name);
        if (names.some((n, i) => !n || n === 'output' || names.indexOf(n) !== i)) {
          flash.textContent = t('error.formNames');
          return;
        }
        if (schedule && inputs.some((f) => f.required && !f.default.trim())) {
          flash.textContent = t('error.scheduleForm');
          return;
        }
        const others = workflows.get(ed.cwd) || [];
        const mine = { id: ed.id || undefined, name: ed.name.trim(), agent: ed.agent, inputs, steps: filled, ...(schedule ? { schedule } : {}) };
        await save(ed.cwd, ed.id ? others.map((w) => (w.id === ed.id ? mine : w)) : [...others, mine]);
        closeEditor();
      }),
    );
    box.append(flash, foot);
    body.replaceChildren(box);
    if (!ed.name && !ed.id) name.focus();
  }

  // Same as slugName in runner.js: "PR link" -> "pr_link".
  const slug = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'n$1')
      .slice(0, 30);
  const fieldName = (f) => f.name || slug(f.label);

  // The fields asked when the workflow runs: label, one line or several, required, default.
  function inputsForm(ed) {
    const wrap = el('div', 'wf-inputs');
    ed.inputs.forEach((f, i) => {
      const row = el('div', 'wf-input-row');
      const label = el('input', 'wf-input wf-input-label');
      label.type = 'text';
      label.placeholder = t('form.labelPlaceholder');
      label.value = f.label;
      const chip = el('code', 'wf-input-name', f.label.trim() ? `{{${fieldName(f)}}}` : '');
      chip.title = t('form.nameTitle');
      label.addEventListener('input', () => {
        f.label = label.value;
        chip.textContent = f.label.trim() ? `{{${fieldName(f)}}}` : '';
      });
      const type = el('select', 'wf-select');
      for (const v of ['text', 'long']) {
        const o = el('option', '', t(`form.type.${v}`));
        o.value = v;
        o.selected = (f.type || 'text') === v;
        type.append(o);
      }
      type.addEventListener('change', () => (f.type = type.value));
      const req = el('label', 'wf-input-req');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = !!f.required;
      box.addEventListener('change', () => (f.required = box.checked));
      req.append(box, document.createTextNode(` ${t('form.required.label')}`));
      const def = el('input', 'wf-input wf-input-default');
      def.type = 'text';
      def.placeholder = t('form.defaultPlaceholder');
      def.value = f.default || '';
      def.addEventListener('input', () => (f.default = def.value));
      const del = button('wf-icon', '×', () => {
        ed.inputs.splice(i, 1);
        paintEditor();
      }, t('form.remove'));
      const top = el('div', 'wf-row');
      top.append(label, chip, type, req, del);
      row.append(top, def);
      wrap.append(row);
    });
    wrap.append(
      button('hub-action', `+ ${t('form.add')}`, () => {
        ed.inputs.push({ label: '', type: 'text', required: true, default: '' });
        paintEditor();
        const inputs = body?.querySelectorAll('.wf-input-label');
        inputs?.[inputs.length - 1]?.focus();
      }),
    );
    return wrap;
  }

  // What the schedule form becomes when saved: null (off), a schedule, or { error }.
  function formSchedule(sc) {
    if (sc.kind === 'off') return null;
    if (sc.kind === 'interval') {
      const every = Math.floor(Number(sc.every));
      if (!(every >= 1 && every <= 999)) return { error: 'error.scheduleEvery' };
      return { kind: 'interval', every, unit: sc.unit, ...(sc.since ? { since: sc.since } : {}) };
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(sc.time || '')) return { error: 'error.scheduleTime' };
    if (sc.kind === 'daily') return { kind: 'daily', time: sc.time };
    if (!sc.days.length) return { error: 'error.scheduleDays' };
    return { kind: 'weekly', days: [...sc.days].sort(), time: sc.time };
  }

  // Schedule: off, every day at a time, every N minutes/hours, or some weekdays at a time.
  function scheduleForm(ed) {
    const sc = ed.schedule;
    const wrap = el('div', 'wf-sched');
    const kind = el('select', 'wf-select');
    for (const v of ['off', 'daily', 'interval', 'weekly']) {
      const o = el('option', '', t(`schedule.kind.${v}`));
      o.value = v;
      o.selected = sc.kind === v;
      kind.append(o);
    }
    kind.addEventListener('change', () => {
      sc.kind = kind.value;
      paintEditor();
    });
    const row = el('div', 'wf-row wf-sched-row');
    row.append(kind);
    const timeInput = () => {
      const input = el('input', 'wf-input wf-sched-time');
      input.type = 'time';
      input.value = sc.time;
      input.addEventListener('input', () => (sc.time = input.value));
      return input;
    };
    if (sc.kind === 'daily') row.append(el('span', 'wf-sched-at', t('schedule.at')), timeInput());
    if (sc.kind === 'interval') {
      const n = el('input', 'wf-input wf-sched-every');
      n.type = 'number';
      n.min = '1';
      n.max = '999';
      n.value = String(sc.every);
      n.addEventListener('input', () => (sc.every = n.value));
      const unit = el('select', 'wf-select');
      for (const v of ['minutes', 'hours']) {
        const o = el('option', '', t(`schedule.unit.${v}`));
        o.value = v;
        o.selected = sc.unit === v;
        unit.append(o);
      }
      unit.addEventListener('change', () => (sc.unit = unit.value));
      row.append(el('span', 'wf-sched-at', t('schedule.each')), n, unit);
    }
    wrap.append(row);
    if (sc.kind === 'weekly') {
      const days = el('div', 'wf-row wf-sched-days');
      // Monday first, Sunday last.
      for (const d of [1, 2, 3, 4, 5, 6, 0]) {
        const on = sc.days.includes(d);
        const b = button(`wf-day${on ? ' on' : ''}`, dayName(d), () => {
          sc.days = on ? sc.days.filter((x) => x !== d) : [...sc.days, d];
          paintEditor();
        });
        b.setAttribute('aria-pressed', String(on));
        days.append(b);
      }
      days.append(el('span', 'wf-sched-at', t('schedule.at')), timeInput());
      wrap.append(days);
    }
    if (sc.kind !== 'off') {
      wrap.append(el('p', 'hint', t('schedule.hint')));
      if (needsCurrent(ed.agent, ed.steps)) wrap.append(el('p', 'hint wf-sched-warn', t('error.scheduleCurrent')));
    }
    return wrap;
  }

  // ---------- Wiring ----------

  ext.view.set({
    title: () => t('tab'),
    render(container) {
      body = container;
      selected = pickOffice();
      if (editing && editing.cwd !== selected) editing = null;
      if (editing) return paintEditor();
      renderList(selected);
    },
    keep: () => !!editing, // a refresh doesnt close the editor
    leave() {
      body = null;
      editing = null;
      flashText = '';
    },
  });

  if (globalOffice) ext.offices.onChange(() => body && ext.view.isOpen() && ext.view.rerender());
  else ext.side.set({ render: renderSide });

  ext.palette.add(() => {
    for (const office of ext.offices.list()) if (!workflows.has(office.cwd)) load(office.cwd); // shows up next time
    const items = [];
    for (const [cwd, list] of workflows) {
      const office = ext.offices.get(cwd).name;
      for (const wf of list) items.push({ icon: '▶', label: t('palette.run', { name: wf.name }), hint: office, run: () => start(cwd, wf.id) });
    }
    return items;
  });

  // Agent page: a "Workflows" button next to the name that opens a menu with the workflows of
  // the agent's office. Click runs one; while it runs, click stops it. The hint on the right
  // shows how the last run ended.
  ext.agentBar.add((agent) => {
    const cwd = agent.cwd;
    if (!workflows.has(cwd)) load(cwd);
    const list = workflows.get(cwd) || [];
    const running = list.filter((wf) => runs.get(key(cwd, wf.id))?.state === 'running').length;
    return [
      {
        icon: '⚡',
        label: running ? `${t('tab')} · ${running}` : t('tab'),
        title: running ? t('agentBar.running', { n: running }) : t('tab'),
        busy: running > 0,
        menu: () => {
          const entries = list.map((wf) => {
            const state = runs.get(key(cwd, wf.id));
            const busy = state?.state === 'running';
            // CURRENT is this agent here, so its avatar shows.
            const faces = agentsOf(wf)
              .map((id) => (id === CURRENT ? agent : ext.agents.get(id))?.avatar)
              .filter(Boolean);
            const who = agentsOf(wf).map((id) => (id === CURRENT ? agent.name : agentName(id))).join(', ');
            return {
              icon: busy ? '■' : '▶',
              avatar: faces,
              label: wf.name,
              hint: state ? (busy ? t('state.running') : `${t(`state.${state.state}`)} ${clock(state.endedAt)}`) : '',
              title: `${busy ? t('stop') : t('run')}: ${wf.name}${who ? ` (${who})` : ''}`,
              busy,
              state: state?.state,
              run: () => (busy ? ext.invoke('cancel', cwd, wf.id) : start(cwd, wf.id, { show: false, current: agent.id })),
            };
          });
          if (!entries.length) entries.push({ icon: '', label: workflows.has(cwd) ? t('agentBar.empty') : '…', disabled: true });
          entries.push({ separator: true }, { icon: '⚙︎', label: t('agentBar.manage'), run: () => showOffice(cwd) });
          return entries;
        },
      },
    ];
  });

  ext.on('next', ({ cwd, next }) => {
    nextRuns.set(cwd, next || {});
    if (isShown(cwd) && !editing) ext.view.rerender();
  });

  ext.on('state', (state) => {
    const prev = runs.get(key(state.cwd, state.id));
    runs.set(key(state.cwd, state.id), state);
    ext.agentBar.refresh();
    paintBadge();
    if (prev?.state === 'running' && state.state !== 'running') {
      chime(state.state === 'done' ? 'reply' : 'call');
      announce(state);
    }
    if (ext.view.isOpen() && !editing) ext.view.rerender();
    ext.side.rerender(); // the side bar shows who is running too
  });

  // The palette lists workflows of every office, so load them up front.
  for (const office of ext.offices.list()) load(office.cwd);
});
