// Workflows extension, main process part: keeps the workflows of each office in the
// extension storage and runs them with ctx.shell.run and ctx.agents.ask. Scheduled workflows run
// by themselves while the app is open (schedule.js).
const { cleanWorkflows, createRunner, readInputs, resolveAgents } = require('./runner');
const { nextRun } = require('./schedule');

const KEY = 'workflows'; // storage: { [cwd]: [workflow] }
const TICK_MS = 15 * 1000;

function activate(ctx) {
  const all = () => ctx.storage.get(KEY, {});
  const forOffice = (cwd) => all()[cwd] || [];

  const runner = createRunner({
    runShell: (cwd, command, opts) => ctx.shell.run(cwd, command, opts),
    askAgent: (agentId, prompt, opts) => ctx.agents.ask(agentId, prompt, opts),
    onChange: (state) => {
      ctx.send('state', state);
      if (state.state === 'running') return;
      const office = ctx.offices.get(state.cwd).name;
      ctx.notify(`${office}: ${state.name}`, ctx.t(`state.${state.state}`));
    },
  });

  // ---------- Schedule ----------

  // `${cwd}\n${id}` -> { at, plan }: the next run, and the schedule it came from (JSON), so an
  // edit to the schedule plans it again.
  const next = new Map();
  const key = (cwd, id) => `${cwd}\n${id}`;

  // The next runs of an office, for the screen: { [id]: ms }.
  function nextOf(cwd) {
    const out = {};
    for (const wf of forOffice(cwd)) {
      const n = next.get(key(cwd, wf.id));
      if (n) out[wf.id] = n.at;
    }
    return out;
  }

  // Keeps `next` in step with the saved schedules. Returns the offices whose plan changed.
  function plan(now = Date.now()) {
    const changed = new Set();
    const keep = new Set();
    for (const [cwd, list] of Object.entries(all())) {
      for (const wf of list) {
        if (!wf.schedule) continue;
        const k = key(cwd, wf.id);
        const json = JSON.stringify(wf.schedule);
        keep.add(k);
        if (next.get(k)?.plan === json) continue;
        next.set(k, { at: nextRun(wf.schedule, now), plan: json });
        changed.add(cwd);
      }
    }
    for (const k of next.keys()) {
      if (keep.has(k)) continue;
      next.delete(k);
      changed.add(k.split('\n')[0]);
    }
    if (ctx.power?.keepAwake) ctx.power.keepAwake(next.size > 0);
    return changed;
  }

  const sendNext = (cwd) => ctx.send('next', { cwd, next: nextOf(cwd) });

  // Runs what is due. A run still going when the next one comes skips that one.
  function tick() {
    const now = Date.now();
    const changed = plan(now);
    for (const [cwd, list] of Object.entries(all())) {
      for (const wf of list) {
        const n = next.get(key(cwd, wf.id));
        if (!n || n.at === null || n.at > now) continue;
        n.at = nextRun(wf.schedule, now);
        changed.add(cwd);
        if (runner.isRunning(cwd, wf.id)) continue;
        const { wf: ready, error } = resolveAgents(wf, null);
        const form = readInputs(wf, {});
        if (form.error) {
          ctx.log('scheduled run skipped', wf.name, form.error);
          continue;
        }
        if (error) {
          ctx.log('scheduled run skipped', wf.name, error);
          ctx.notify(`${ctx.offices.get(cwd)?.name || ''}: ${wf.name}`, ctx.t('error.scheduleAgent'));
          continue;
        }
        runner.run(cwd, ready, { by: 'schedule', inputs: form.values }).catch((err) => ctx.log('scheduled run failed', err));
      }
    }
    for (const cwd of changed) sendNext(cwd);
  }

  // ---------- Window ----------

  ctx.handle('list', (cwd) => forOffice(cwd));
  ctx.handle('next', (cwd) => nextOf(cwd));

  ctx.handle('save', (cwd, list) => {
    const clean = cleanWorkflows(list, ctx.agents.list(cwd).map((a) => a.id), forOffice(cwd));
    const data = all();
    if (clean.length) data[cwd] = clean;
    else delete data[cwd];
    ctx.storage.set(KEY, data);
    runner.forget(cwd, clean.map((w) => w.id));
    for (const c of plan()) sendNext(c);
    return clean;
  });

  // currentId: the agent it was started from (its page, or the open conversation). Only an
  // agent of this office counts. inputs: the values of the workflow's form ({ name: value }).
  ctx.handle('run', (cwd, id, currentId, inputs) => {
    const saved = forOffice(cwd).find((w) => w.id === id);
    if (!saved) return { error: 'notFound' };
    if (runner.isRunning(cwd, id)) return { error: 'running' };
    const current = ctx.agents.list(cwd).some((a) => a.id === currentId) ? currentId : null;
    const form = readInputs(saved, inputs);
    if (form.error) return form;
    const { wf, error } = resolveAgents(saved, current);
    if (error) return { error };
    runner.run(cwd, wf, { inputs: form.values }).catch((err) => ctx.log('run failed', err));
    return { ok: true };
  });

  ctx.handle('cancel', (cwd, id) => runner.cancel(cwd, id));
  ctx.handle('runs', (cwd) => runner.list(cwd));

  // The office folder moved: its workflows go with it.
  ctx.on('officeRelinked', (from, to) => {
    const data = all();
    if (!data[from]) return;
    data[to] = [...(data[to] || []), ...data[from]];
    delete data[from];
    ctx.storage.set(KEY, data);
    for (const c of plan()) sendNext(c);
  });

  plan();
  const timer = setInterval(tick, TICK_MS);

  ctx.onDispose(() => {
    clearInterval(timer);
    if (ctx.power?.keepAwake) ctx.power.keepAwake(false);
    runner.cancelAll();
  });
}

module.exports = { activate };
