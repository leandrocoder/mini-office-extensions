// Workflows on the phone: what is running (step by step, with the output), and the office's
// workflows with a Run button. The agent's chat gets a shortcut per workflow, which runs it as
// that agent. Uses the same handlers as the window (list, runs, run, cancel).
/* global MiniOfficePhone */
(() => {
  const CURRENT = '@current';
  const WORKFLOW = '@workflow';
  const ICON = { pending: '○', running: '●', done: '✓', failed: '✕', cancelled: '–', skipped: '–' };

  // Needs the agent it is started from (the same rule as resolveAgents in runner.js).
  const usesCurrent = (wf) => {
    const runsAsCurrent = (wf.agent || CURRENT) === CURRENT;
    return wf.steps.some((s) => s.type === 'claude' && (s.agentId === CURRENT || (s.agentId === WORKFLOW && runsAsCurrent)));
  };

  async function run(ext, cwd, wf, agentId = null) {
    try {
      const res = await ext.call('run', cwd, wf.id, agentId);
      if (res?.error) return ext.toast(ext.t(`phone.err.${res.error}`) === `phone.err.${res.error}` ? ext.t('error.start') : ext.t(`phone.err.${res.error}`), true);
      ext.toast(ext.t('phone.started', { name: wf.name }));
    } catch (err) {
      ext.toast(ext.errorText(err), true);
    }
  }

  function stepText(ext, wf, step, i) {
    const saved = wf?.steps[i];
    if (step.type === 'shell' || saved?.type === 'shell') return saved?.command || ext.t('step.shell');
    const agent = ext.agent(step.agentId || saved?.agentId);
    const who = agent?.name || ext.t('step.claude');
    return saved?.prompt ? `${who}: ${saved.prompt}` : who;
  }

  function runCard(ext, state, wf, open) {
    const { el } = ext;
    const runAs = state.runAs ? ext.agent(state.runAs) : null;
    return el(
      'section',
      { class: `card wf-run ${state.state}` },
      el(
        'div',
        { class: 'wf-run-head' },
        el('span', { class: `wf-dot ${state.state}` }),
        el('span', { class: 'wf-name', text: state.name }),
        el('span', { class: 'wf-state', text: state.state === 'running' ? ext.t('phone.stepOf', { n: (state.current || 0) + 1, total: state.steps.length }) : ext.t(`state.${state.state}`) }),
      ),
      el(
        'ol',
        { class: 'wf-steps' },
        state.steps.map((st, i) =>
          el(
            'li',
            { class: `wf-step ${st.state}` },
            el(
              'button',
              { type: 'button', class: 'wf-step-head', onclick: () => open.toggle(`${state.id}:${i}`) },
              el('span', { class: 'wf-step-icon', text: ICON[st.state] || '○' }),
              el('span', { class: 'wf-step-text', text: stepText(ext, wf, st, i) }),
            ),
            open.has(`${state.id}:${i}`) && st.output ? el('pre', { class: 'wf-output', text: st.output }) : null,
          ),
        ),
      ),
      el(
        'div',
        { class: 'form-actions wf-actions' },
        runAs ? el('button', { type: 'button', onclick: () => ext.openAgent(runAs.id), text: ext.t('phone.seeAgent', { name: runAs.name }) }) : null,
        state.state === 'running'
          ? el('button', {
              type: 'button',
              class: 'link danger',
              onclick: async () => {
                try {
                  await ext.call('cancel', state.cwd, state.id);
                } catch (err) {
                  ext.toast(ext.errorText(err), true);
                }
              },
              text: ext.t('stop'),
            })
          : null,
      ),
    );
  }

  async function renderMain(ext) {
    const { el, fill, root } = ext;
    let list = [];
    let runs = [];
    const expanded = new Set();
    const open = {
      has: (k) => expanded.has(k),
      toggle: (k) => {
        if (expanded.has(k)) expanded.delete(k);
        else expanded.add(k);
        paint();
      },
    };

    const paint = () => {
      if (!ext.live()) return;
      const byId = Object.fromEntries(list.map((w) => [w.id, w]));
      const shownRuns = runs.filter((r) => byId[r.id]).sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || b.startedAt - a.startedAt);
      fill(
        root,
        shownRuns.length ? el('section', { class: 'group' }, el('h2', { text: ext.t('phone.runs') }), shownRuns.map((r) => runCard(ext, r, byId[r.id], open))) : null,
        el(
          'section',
          { class: 'group' },
          el('h2', { text: ext.t('phone.workflows') }),
          list.length
            ? list.map((wf) => {
                const running = runs.some((r) => r.id === wf.id && r.state === 'running');
                const current = usesCurrent(wf);
                const runAs = !current && wf.agent ? ext.agent(wf.agent) : null;
                return el(
                  'div',
                  { class: 'card wf-row' },
                  el(
                    'div',
                    { class: 'wf-row-text' },
                    el('div', { class: 'card-title', text: wf.name }),
                    el('div', { class: 'card-meta', text: [ext.t(wf.steps.length === 1 ? 'phone.oneStep' : 'phone.steps', { n: wf.steps.length }), current ? ext.t('phone.fromChat') : runAs?.name, wf.schedule ? `⏰ ${ext.t('phone.scheduled')}` : ''].filter(Boolean).join(' · ') }),
                  ),
                  el('button', {
                    type: 'button',
                    class: running ? 'small' : 'primary small',
                    disabled: running || current || undefined,
                    onclick: () => run(ext, ext.office, wf),
                    text: running ? ext.t('state.running') : ext.t('run'),
                  }),
                );
              })
            : ext.empty(ext.t('phone.empty')),
        ),
        list.some(usesCurrent) ? el('p', { class: 'muted', text: ext.t('phone.currentHint') }) : null,
      );
    };

    const load = async () => {
      try {
        [list, runs] = await Promise.all([ext.call('list', ext.office), ext.call('runs', ext.office)]);
      } catch (err) {
        return ext.live() && fill(root, ext.empty(ext.errorText(err)));
      }
      paint();
    };
    // A run changed: update it in place (the window gets the same event).
    ext.on('state', (state) => {
      if (state?.cwd !== ext.office) return;
      runs = [...runs.filter((r) => r.id !== state.id), state];
      paint();
    });
    ext.on('agents', paint);
    ext.on('connected', load);
    fill(root, ext.spinner());
    await load();
  }

  MiniOfficePhone.extension({
    render: renderMain,

    async summary(ext) {
      const [list, runs] = await Promise.all([ext.call('list', ext.office), ext.call('runs', ext.office)]);
      const running = runs.filter((r) => r.state === 'running').length;
      if (running) return { text: ext.t('agentBar.running', { n: running }), hot: true };
      return list.length ? ext.t(list.length === 1 ? 'phone.sumOne' : 'phone.sumMany', { n: list.length }) : '';
    },

    // One shortcut per workflow of the agent's office, run as that agent.
    async agentActions(ext, agent) {
      const list = await ext.call('list', agent.cwd);
      return list.slice(0, 4).map((wf) => ({ label: `▶ ${wf.name}`, tone: 'ok', onclick: () => run(ext, agent.cwd, wf, agent.id) }));
    },
  });
})();
