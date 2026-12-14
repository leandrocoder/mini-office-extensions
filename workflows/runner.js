// Workflows extension: validation of the saved workflows and the step runner.
// A workflow is a list of steps saved in an office that run one after the other with one click.
// Each step is a terminal command (runs in the office folder) or a request to one of the
// office's agents (waits until the agent finishes). A step that fails stops the workflow.
//
// storage 'workflows' = { [cwd]: [{ id, name, agent, schedule?, inputs?, steps: [
//   { type: 'shell', command }
//   { type: 'claude', agentId, prompt }   {{output}} in the prompt becomes the previous step's output
// ] }] }
//
// agent: who runs the workflow. CURRENT ('@current') is the agent it was started from (the
// agent page, or the open conversation); otherwise an agent id of the office.
// A step's agentId is WORKFLOW ('@workflow', that same agent) or a specific agent id.
// inputs: a form filled in when the workflow runs: [{ name, label, type: 'text' | 'long',
// required, default }]. {{name}} in a step becomes the value: as it is in an agent request, and
// as a quoted variable in a terminal command (MINI_OFFICE_INPUT_<NAME>), so the value is never
// read as shell code.
// schedule: when it runs by itself (see schedule.js). Nobody starts a scheduled run, so a
// workflow that needs the current agent can't have one.
//
// No app objects here, so it can be tested. main.js gives the runner the functions that
// actually run a command or talk to an agent (ctx.shell.run and ctx.agents.ask).
const crypto = require('crypto');
const { cleanSchedule } = require('./schedule');

const MAX_WORKFLOWS = 50;
const MAX_STEPS = 30;
const NAME_MAX = 80;
const COMMAND_MAX = 4000;
const PROMPT_MAX = 8000;
const OUTPUT_MAX = 20000; // what the panel keeps of each step
const PASS_MAX = 4000; // what goes on to the next step
const MAX_INPUTS = 10;
const LABEL_MAX = 80;
const VALUE_MAX = 8000;
const INPUT_TYPES = ['text', 'long'];
const RESERVED = ['output'];

const CURRENT = '@current';
const WORKFLOW = '@workflow';

const newId = () => crypto.randomBytes(6).toString('hex');
const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

// "PR link or Slack message" -> "pr_link_or_slack_message"
const slugName = (v) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'n$1')
    .slice(0, 30);

// The form of a workflow. Fields without a label or a name are dropped, and so are repeated names.
function cleanInputs(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(RESERVED);
  const out = [];
  for (const f of raw.slice(0, MAX_INPUTS)) {
    if (!f || typeof f !== 'object') continue;
    const label = text(f.label, LABEL_MAX);
    const name = slugName(f.name) || slugName(label);
    if (!label || !name || seen.has(name)) continue;
    seen.add(name);
    const input = { name, label, type: INPUT_TYPES.includes(f.type) ? f.type : 'text', required: !!f.required };
    const def = text(f.default, VALUE_MAX);
    if (def) input.default = def;
    out.push(input);
  }
  return out;
}

// The values of a run: what was typed, else the default. Returns { values } or
// { error: 'missingInput', input: name } when a required field is empty.
function readInputs(wf, raw) {
  const given = raw && typeof raw === 'object' ? raw : {};
  const values = {};
  for (const f of wf.inputs || []) {
    const v = text(given[f.name], VALUE_MAX) || f.default || '';
    if (!v && f.required) return { error: 'missingInput', input: f.name };
    values[f.name] = v;
  }
  return { values };
}

// The scheduled run has nobody to fill the form: it works only when every required field has
// a default.
const formNeedsSomeone = (inputs) => (inputs || []).some((f) => f.required && !f.default);

const envName = (name) => `MINI_OFFICE_INPUT_${name.toUpperCase()}`;

// {{name}} in a request: the value as it is.
function fillValues(textIn, values) {
  let out = textIn;
  for (const [name, v] of Object.entries(values || {})) out = out.split(`{{${name}}}`).join(v);
  return out;
}

// {{name}} in a command: a quoted reference to the variable, never the value itself.
function fillCommand(command, values, platform = process.platform) {
  let out = command;
  for (const name of Object.keys(values || {})) {
    const ref = platform === 'win32' ? `"%${envName(name)}%"` : `"$${envName(name)}"`;
    out = out.split(`{{${name}}}`).join(ref);
  }
  return out;
}

function inputEnv(values, platform = process.platform) {
  const env = {};
  for (const [name, v] of Object.entries(values || {})) {
    // cmd.exe has no safe quoting for these: they go away.
    env[envName(name)] = platform === 'win32' ? v.replace(/["%\r\n]/g, ' ') : v;
  }
  return env;
}

function cleanStep(raw, agentIds) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.type === 'shell') {
    const command = text(raw.command, COMMAND_MAX);
    return command ? { type: 'shell', command } : null;
  }
  if (raw.type === 'claude') {
    const prompt = text(raw.prompt, PROMPT_MAX);
    const agentId = String(raw.agentId || WORKFLOW);
    if (!prompt || (agentId !== WORKFLOW && !agentIds.includes(agentId))) return null;
    return { type: 'claude', agentId, prompt };
  }
  return null;
}

// Normalizes what came from the form. Steps without content or with an agent that is not in
// the office are dropped; a workflow left without steps is dropped too.
// previous: the saved list, so an interval schedule that didn't change keeps its grid.
function cleanWorkflows(raw, agentIds = [], previous = [], now = Date.now()) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const wf of raw.slice(0, MAX_WORKFLOWS)) {
    if (!wf || typeof wf !== 'object') continue;
    const steps = (Array.isArray(wf.steps) ? wf.steps : [])
      .slice(0, MAX_STEPS)
      .map((s) => cleanStep(s, agentIds))
      .filter(Boolean);
    if (!steps.length) continue;
    let id = typeof wf.id === 'string' && /^[\w-]{1,40}$/.test(wf.id) ? wf.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const agent = agentIds.includes(wf.agent) ? wf.agent : CURRENT;
    const clean = { id, name: text(wf.name, NAME_MAX) || `Workflow ${out.length + 1}`, agent, steps };
    const inputs = cleanInputs(wf.inputs);
    if (inputs.length) clean.inputs = inputs;
    const before = (Array.isArray(previous) ? previous : []).find((w) => w?.id === id);
    const schedule = cleanSchedule(wf.schedule, before?.schedule, now);
    if (schedule && !workflowAgents(clean).includes(CURRENT) && !formNeedsSomeone(inputs)) clean.schedule = schedule;
    out.push(clean);
  }
  return out;
}

// Agents the workflow talks to, in order, without repeats: CURRENT stays as it is.
function workflowAgents(wf) {
  const ids = wf.steps.filter((s) => s.type === 'claude').map((s) => (s.agentId === WORKFLOW ? wf.agent || CURRENT : s.agentId));
  return [...new Set(ids)];
}

// Replaces CURRENT and WORKFLOW by real agent ids before a run. currentId is the agent it was
// started from (null if none). Returns { wf } or { error: 'noCurrent' }.
function resolveAgents(wf, currentId) {
  const runAs = (wf.agent || CURRENT) === CURRENT ? currentId || null : wf.agent;
  const pick = (agentId) => (agentId === WORKFLOW ? runAs : agentId === CURRENT ? currentId || null : agentId);
  const steps = wf.steps.map((s) => (s.type === 'claude' ? { ...s, agentId: pick(s.agentId) } : s));
  if (steps.some((s) => s.type === 'claude' && !s.agentId)) return { error: 'noCurrent' };
  return { wf: { ...wf, runAs, steps } };
}

const tail = (s, max) => {
  const v = String(s || '');
  return v.length > max ? `…${v.slice(v.length - max + 1)}` : v;
};

const fillPrompt = (prompt, output) => prompt.split('{{output}}').join(tail(output, PASS_MAX).trim());

// runShell(cwd, command, { env, signal }) -> Promise<{ code, output }>
// askAgent(agentId, prompt, { signal }) -> Promise<{ output } | { error }>
// onChange(runState) is called on every change, to update the screen.
// platform: how {{name}} goes into a command (tests pass one; the app uses its own).
function createRunner({ runShell, askAgent, onChange = () => {}, platform = process.platform }) {
  const runs = new Map(); // `${cwd}\n${id}` -> state
  const controllers = new Map(); // same key -> AbortController
  const key = (cwd, id) => `${cwd}\n${id}`;
  const publicState = (s) => ({ ...s, steps: s.steps.map((st) => ({ ...st })) });

  function changed(state) {
    onChange(publicState(state));
  }

  // by: 'schedule' when the schedule started it (the screen says so).
  // inputs: the values of the form (see readInputs).
  async function run(cwd, wf, { by, inputs } = {}) {
    const values = inputs || {};
    const k = key(cwd, wf.id);
    if (runs.get(k)?.state === 'running') return { error: 'running' };
    const controller = new AbortController();
    controllers.set(k, controller);
    const state = {
      cwd,
      id: wf.id,
      name: wf.name,
      runAs: wf.runAs || null,
      ...(by ? { by } : {}),
      ...(Object.keys(values).length ? { inputs: values } : {}),
      state: 'running',
      current: 0,
      startedAt: Date.now(),
      steps: wf.steps.map((s) => ({ type: s.type, agentId: s.agentId, state: 'pending', output: '' })),
    };
    runs.set(k, state);
    changed(state);
    let previous = '';
    for (let i = 0; i < wf.steps.length; i++) {
      const step = wf.steps[i];
      const st = state.steps[i];
      state.current = i;
      st.state = 'running';
      st.startedAt = Date.now();
      changed(state);
      let ok = false;
      try {
        if (step.type === 'shell') {
          const env = { ...inputEnv(values, platform), MINI_OFFICE_OUTPUT: tail(previous, PASS_MAX) };
          const res = await runShell(cwd, fillCommand(step.command, values, platform), { env, signal: controller.signal });
          st.code = res.code;
          st.output = tail(res.output, OUTPUT_MAX);
          ok = res.code === 0;
        } else {
          const res = await askAgent(step.agentId, fillPrompt(fillValues(step.prompt, values), previous), { signal: controller.signal });
          if (res.error) st.error = res.error;
          st.output = tail(res.output || '', OUTPUT_MAX);
          ok = !res.error;
        }
      } catch (err) {
        st.error = 'failed';
        st.output = tail(String(err?.message || err), OUTPUT_MAX);
      }
      st.endedAt = Date.now();
      if (controller.signal.aborted) {
        st.state = 'cancelled';
        for (const rest of state.steps.slice(i + 1)) rest.state = 'skipped';
        state.state = 'cancelled';
        break;
      }
      st.state = ok ? 'done' : 'failed';
      if (!ok) {
        for (const rest of state.steps.slice(i + 1)) rest.state = 'skipped';
        state.state = 'failed';
        break;
      }
      previous = st.output;
    }
    if (state.state === 'running') state.state = 'done';
    state.endedAt = Date.now();
    controllers.delete(k);
    changed(state);
    return { state: state.state };
  }

  function cancel(cwd, id) {
    const controller = controllers.get(key(cwd, id));
    if (!controller) return false;
    controller.abort();
    return true;
  }

  // Runs of one office (or all), for the panel to paint when it opens.
  function list(cwd) {
    return [...runs.values()].filter((s) => !cwd || s.cwd === cwd).map(publicState);
  }

  // The workflow was deleted: forget its last run.
  function forget(cwd, keepIds) {
    for (const [k, s] of runs) if (s.cwd === cwd && !keepIds.includes(s.id) && s.state !== 'running') runs.delete(k);
  }

  const cancelAll = () => controllers.forEach((c) => c.abort());

  return { run, cancel, cancelAll, list, forget, isRunning: (cwd, id) => runs.get(key(cwd, id))?.state === 'running' };
}

module.exports = {
  cleanWorkflows,
  cleanInputs,
  readInputs,
  formNeedsSomeone,
  fillCommand,
  createRunner,
  fillPrompt,
  resolveAgents,
  workflowAgents,
  CURRENT,
  WORKFLOW,
  MAX_STEPS,
};
