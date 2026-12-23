// Workflows on the phone. The first screen has every workflow of the office, with what it is
// doing (or how its last run ended) and a run button; a tap opens it: who runs it, its form, and
// the steps with their output. In an agent's chat the same list is behind the ⚡ next to the
// message box, and runs as that agent. Uses the window's handlers (list, runs, next, run, cancel).
/* global MiniOfficePhone */
(() => {
  const CURRENT = '@current';
  const WORKFLOW = '@workflow';
  const AGENT_KEY = 'mini-office-workflows-agent'; // the last one picked to run them, per office
  const ICON = { pending: '', running: '', done: '✓', failed: '✕', cancelled: '–', skipped: '–' };
  const PLAY = 'M8 5.3v13.4a.8.8 0 0 0 1.2.7l10.6-6.7a.8.8 0 0 0 0-1.4L9.2 4.6a.8.8 0 0 0-1.2.7Z';
  const STOP = 'M8.5 6.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z';

  // Needs the agent it is started from (the same rule as resolveAgents in runner.js).
  const usesCurrent = (wf) => {
    const runsAsCurrent = (wf.agent || CURRENT) === CURRENT;
    return wf.steps.some((s) => s.type === 'claude' && (s.agentId === CURRENT || (s.agentId === WORKFLOW && runsAsCurrent)));
  };
  const hasForm = (wf) => !!wf.inputs?.length;
  const isRunning = (r) => r?.state === 'running';

  function icon(path) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('fill', 'currentColor');
    p.setAttribute('d', path);
    svg.append(p);
    return svg;
  }

  function savedAgents(change) {
    try {
      const all = JSON.parse(localStorage.getItem(AGENT_KEY) || '{}');
      if (change) localStorage.setItem(AGENT_KEY, JSON.stringify({ ...all, ...change }));
      return all;
    } catch {
      return {};
    }
  }

  // True when it started. What went wrong shows as a toast.
  async function run(ext, cwd, wf, agentId = null, inputs = null) {
    try {
      const res = await ext.call('run', cwd, wf.id, agentId, inputs);
      if (res?.error) {
        const text = ext.t(`phone.err.${res.error}`);
        ext.toast(text === `phone.err.${res.error}` ? ext.t('error.start') : text, true);
        return false;
      }
      return true;
    } catch (err) {
      ext.toast(ext.errorText(err), true);
      return false;
    }
  }

  async function stop(ext, cwd, id) {
    try {
      await ext.call('cancel', cwd, id);
    } catch (err) {
      ext.toast(ext.errorText(err), true);
    }
  }

  // ---------- Texts ----------

  const stepCount = (ext, wf) => ext.t(wf.steps.length === 1 ? 'phone.oneStep' : 'phone.steps', { n: wf.steps.length });
  const stepOf = (ext, r) => ext.t('phone.stepOf', { n: (r.current || 0) + 1, total: r.steps.length });

  function runText(ext, r) {
    if (isRunning(r)) return stepOf(ext, r);
    return ext.t(`phone.last.${r.state}`, { when: ext.timeAgo(new Date(r.endedAt || r.startedAt).toISOString()) });
  }

  function whenText(ext, ms) {
    const at = new Date(ms);
    const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((midnight(at) - midnight(new Date())) / 86400000);
    if (days === 0) return time;
    if (days === 1) return ext.t('schedule.tomorrow', { time });
    return `${at.toLocaleDateString(ext.lang, { weekday: 'short' })} ${time}`;
  }

  function duration(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  // Under the name: the steps, who runs it, the form and the schedule.
  function metaText(ext, wf, nextAt) {
    const runAs = !usesCurrent(wf) && wf.agent && wf.agent !== CURRENT ? ext.agent(wf.agent) : null;
    return [stepCount(ext, wf), runAs?.name, hasForm(wf) ? ext.t('phone.asksForm') : '', wf.schedule ? `⏰ ${nextAt ? whenText(ext, nextAt) : ''}`.trim() : ''].filter(Boolean).join(' · ');
  }

  // currentId: who was picked to run it.
  function stepText(ext, wf, step, i, currentId) {
    const saved = wf.steps[i];
    if (saved.type === 'shell') return saved.command;
    let id = step?.agentId || saved.agentId;
    if (id === WORKFLOW) id = wf.agent || CURRENT;
    const who = ext.agent(id === CURRENT ? currentId : id)?.name || ext.t('step.claude');
    return `${who}: ${saved.prompt}`;
  }

  // One piece per step, filled as they go.
  const progress = (ext, r) => ext.el('div', { class: 'workflows-progress', 'aria-hidden': 'true' }, r.steps.map((s) => ext.el('i', { class: s.state })));

  // Keeps the list and the runs of the open screen up to date. paint() runs on every change.
  async function follow(ext, data, paint) {
    const load = async () => {
      try {
        const [list, runs, next] = await Promise.all([ext.call('list', ext.office), ext.call('runs', ext.office), ext.call('next', ext.office)]);
        Object.assign(data, { list, runs, next: next || {}, error: null });
      } catch (err) {
        data.error = ext.errorText(err);
      }
      if (ext.live()) paint();
    };
    ext.on('state', (state) => {
      if (state?.cwd !== ext.office || !data.list) return;
      data.runs = [...data.runs.filter((r) => r.id !== state.id), state];
      paint();
    });
    ext.on('next', (msg) => {
      if (msg?.cwd !== ext.office || !data.list) return;
      data.next = msg.next || {};
      paint();
    });
    ext.on('agents', () => data.list && paint());
    ext.on('connected', load);
    ext.fill(ext.root, ext.spinner());
    await load();
  }

  // ---------- Screen: the workflows ----------

  function renderList(ext) {
    const { el, fill, root } = ext;
    const data = { list: null, runs: [], next: {}, error: null };

    const card = (wf) => {
      const r = data.runs.find((x) => x.id === wf.id);
      const running = isRunning(r);
      const open = () => ext.go('workflow', { id: wf.id });
      const go = async (ev) => {
        if (running) return stop(ext, ext.office, wf.id);
        // It needs an answer first: who runs it, or the form.
        if (usesCurrent(wf) || hasForm(wf)) return open();
        const button = ev.currentTarget;
        button.disabled = true;
        if (await run(ext, ext.office, wf)) ext.toast(ext.t('phone.started', { name: wf.name }));
        button.disabled = false;
      };
      const label = `${ext.t(running ? 'stop' : 'run')}: ${wf.name}`;
      return el(
        'div',
        { class: `card workflows-card${running ? ' running' : ''}` },
        el(
          'button',
          { type: 'button', class: 'workflows-open', onclick: open },
          el('span', { class: 'workflows-name', text: wf.name }),
          el('span', { class: 'workflows-meta', text: metaText(ext, wf, data.next[wf.id]) }),
          r ? el('span', { class: `workflows-state ${r.state}`, text: runText(ext, r) }) : null,
        ),
        el('button', { type: 'button', class: `workflows-go${running ? ' stop' : ''}`, 'aria-label': label, title: label, onclick: go }, icon(running ? STOP : PLAY)),
        running ? progress(ext, r) : null,
      );
    };

    return follow(ext, data, () => {
      if (data.error) return fill(root, ext.empty(data.error));
      if (!data.list.length) return fill(root, ext.empty(ext.t('phone.empty')));
      const on = (wf) => data.runs.some((r) => r.id === wf.id && isRunning(r));
      const running = data.list.filter(on);
      const rest = data.list.filter((wf) => !on(wf));
      fill(
        root,
        running.length ? el('section', { class: 'group' }, el('h2', { text: ext.t('phone.running') }), running.map(card)) : null,
        rest.length ? el('section', { class: 'group' }, running.length ? el('h2', { text: ext.t('phone.workflows') }) : null, rest.map(card)) : null,
      );
    });
  }

  // ---------- Screen: one workflow ----------
  // params: { id, agentId: who runs it when it was opened from a chat }.

  function renderWorkflow(ext) {
    const { el, fill, root } = ext;
    const { id, agentId } = ext.params;
    const data = { list: null, runs: [], next: {}, error: null };
    const toggled = new Map(); // `${startedAt}:${step}` -> open or closed by hand
    let dom = null; // the form is made once: painting again would erase what is typed
    let picked = agentId || savedAgents()[ext.office] || null;
    let starting = false;

    const formOf = (wf, last) =>
      (wf.inputs || []).map((f) => {
        const attrs = { placeholder: f.default || '' };
        const control = f.type === 'long' ? el('textarea', { ...attrs, rows: 5 }) : el('input', { ...attrs, type: 'text', autocomplete: 'off', autocapitalize: 'off' });
        // Starts with what the last run used, like on the computer.
        control.value = last?.inputs?.[f.name] || '';
        const hint = f.default ? ext.t('form.defaultIs', { value: f.default.split('\n')[0] }) : '';
        return { f, control, node: ext.field(f.required ? `${f.label} *` : f.label, control, hint) };
      });

    // The values typed, or null when a required one is missing.
    const formValues = () => {
      const values = {};
      for (const { f, control } of dom.form) {
        const v = control.value.trim();
        if (f.required && !v && !f.default) {
          control.focus();
          ext.toast(ext.t('form.required', { label: f.label }), true);
          return null;
        }
        values[f.name] = v;
      }
      return values;
    };

    const start = async (wf) => {
      if (starting) return;
      const who = usesCurrent(wf) ? picked : agentId || null;
      if (usesCurrent(wf) && !who) return ext.toast(ext.t('phone.pickAgent'), true);
      const values = formValues();
      if (!values) return;
      starting = true;
      paint();
      document.activeElement?.blur();
      const ok = await run(ext, ext.office, wf, who, hasForm(wf) ? values : null);
      starting = false;
      if (!ext.live()) return;
      paint();
      if (ok) dom.steps.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    // One face per employee, for a workflow that runs as whoever starts it.
    const picker = () =>
      el(
        'div',
        { class: 'workflows-people', role: 'radiogroup', 'aria-label': ext.t('phone.whoRuns') },
        ext.agents().map((a) =>
          el(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(a.id === picked),
              class: `workflows-person${a.id === picked ? ' on' : ''}${a.running ? '' : ' away'}`,
              onclick: () => {
                picked = a.id;
                savedAgents({ [ext.office]: a.id });
                paint();
              },
            },
            ext.avatar(a.appearance),
            el('span', { class: 'workflows-person-name', text: a.name }),
            a.running ? null : el('span', { class: 'workflows-person-away', text: ext.t('phone.away') }),
          ),
        ),
      );

    const steps = (wf, r, running) =>
      el(
        'ol',
        { class: 'workflows-steps' },
        wf.steps.map((saved, i) => {
          const st = r?.steps[i] || null;
          const state = st?.state || 'pending';
          const key = `${r?.startedAt}:${i}`;
          // The one that failed starts open: it is what you came to see.
          const open = toggled.has(key) ? toggled.get(key) : state === 'failed';
          const ended = state === 'done' || state === 'failed' || state === 'cancelled';
          return el(
            'li',
            { class: `workflows-step ${state}` },
            el(
              'button',
              { type: 'button', class: 'workflows-step-head', 'aria-expanded': String(open), onclick: () => (toggled.set(key, !open), paint()) },
              el('span', { class: 'workflows-step-icon', text: ICON[state] || String(i + 1) }),
              el('span', { class: `workflows-step-text${saved.type === 'shell' ? ' shell' : ''}${open ? ' open' : ''}`, text: stepText(ext, wf, running ? st : null, i, picked) }),
              ended && st.endedAt && st.startedAt ? el('span', { class: 'workflows-step-time', text: duration(st.endedAt - st.startedAt) }) : null,
            ),
            open && ended ? el('pre', { class: 'workflows-output', text: st.output || ext.t('phone.noOutput') }) : null,
          );
        }),
      );

    const paint = () => {
      if (data.error) return fill(root, ext.empty(data.error));
      const wf = data.list.find((w) => w.id === id);
      if (!wf) return fill(root, ext.empty(ext.t('phone.err.notFound')));
      const r = data.runs.find((x) => x.id === id);
      const running = isRunning(r);
      const people = ext.agents();
      if (!people.some((a) => a.id === picked)) picked = people.length === 1 ? people[0].id : null;
      const shape = JSON.stringify(wf);
      if (dom?.shape !== shape || !dom.box.isConnected) {
        ext.setTitle(wf.name);
        dom = { shape, form: formOf(wf, r), who: el('div'), status: el('div'), steps: el('section', { class: 'group' }), foot: el('div', { class: 'workflows-foot' }) };
        dom.fields = el('form', { class: 'agent-form workflows-form', onsubmit: (ev) => (ev.preventDefault(), start(wf)) }, dom.form.map((x) => x.node));
        dom.box = el('div', { class: 'workflows-one' }, dom.status, dom.who, dom.form.length ? dom.fields : null, dom.steps, dom.foot);
        fill(root, dom.box);
      }
      // While it runs, only the run matters.
      dom.fields.hidden = running;
      dom.who.hidden = running;
      const scroll = dom.who.querySelector('.workflows-people')?.scrollLeft || 0;
      fill(dom.who, usesCurrent(wf) ? el('section', { class: 'group' }, el('h2', { text: ext.t('phone.whoRuns') }), picker()) : null);
      const row = dom.who.querySelector('.workflows-people');
      if (row) row.scrollLeft = scroll;
      const runAs = r?.runAs ? ext.agent(r.runAs) : null;
      fill(
        dom.status,
        r
          ? el(
              'div',
              { class: `workflows-status ${r.state}` },
              el('div', { class: 'workflows-status-text' }, el('strong', { text: ext.t(`state.${r.state}`) }), el('span', { class: 'muted', text: running ? stepOf(ext, r) : `${ext.timeAgo(new Date(r.endedAt).toISOString())} · ${ext.t('result.took', { time: duration(r.endedAt - r.startedAt) })}` })),
              runAs ? el('button', { type: 'button', class: 'small', onclick: () => ext.openAgent(runAs.id), text: ext.t('phone.seeAgent', { name: runAs.name }) }) : null,
              progress(ext, r),
            )
          : el('p', { class: 'muted workflows-about', text: metaText(ext, wf, data.next[id]) }),
      );
      fill(dom.steps, el('h2', { text: stepCount(ext, wf) }), steps(wf, r, running));
      fill(
        dom.foot,
        running
          ? el('button', { type: 'button', class: 'workflows-stop', onclick: () => stop(ext, ext.office, id) }, icon(STOP), el('span', { text: ext.t('stop') }))
          : el('button', { type: 'button', class: 'primary', disabled: starting || undefined, onclick: () => start(wf) }, icon(PLAY), el('span', { text: ext.t(r ? 'phone.runAgain' : 'run') })),
      );
    };

    return follow(ext, data, paint);
  }

  MiniOfficePhone.extension({
    // ('form' is the screen's name in the history of an older version)
    render: (ext) => (ext.view === 'workflow' || ext.view === 'form' ? renderWorkflow(ext) : renderList(ext)),

    async summary(ext) {
      const [list, runs] = await Promise.all([ext.call('list', ext.office), ext.call('runs', ext.office)]);
      const running = runs.filter(isRunning).length;
      if (running) return { text: ext.t('agentBar.running', { n: running }), hot: true };
      return list.length ? ext.t(list.length === 1 ? 'phone.sumOne' : 'phone.sumMany', { n: list.length }) : '';
    },

    // The workflows of the agent's office, run as that agent. A Remote from before 1.6.0 shows
    // only the label, as a button above the message box.
    async agentActions(ext, agent) {
      const [list, runs] = await Promise.all([ext.call('list', agent.cwd), ext.call('runs', agent.cwd)]);
      return list.map((wf) => {
        const r = runs.find((x) => x.id === wf.id);
        const open = () => ext.go('workflow', { id: wf.id, agentId: agent.id });
        return {
          id: wf.id,
          label: `▶ ${wf.name}`,
          tone: 'ok',
          detail: metaText(ext, wf, null),
          status: r ? { state: r.state, text: runText(ext, r), here: r.runAs === agent.id || r.steps.some((s) => s.agentId === agent.id) } : null,
          open,
          stop: () => stop(ext, agent.cwd, wf.id),
          onclick: () => (hasForm(wf) ? open() : run(ext, agent.cwd, wf, agent.id)),
        };
      });
    },
  });
})();
