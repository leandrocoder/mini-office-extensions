// When to nudge: only while it is on and nobody touched the computer for a while, so it never moves
// the mouse under your hand. Everything about the system comes from outside (see main.js).
const TICK_MS = 30000;
const IDLE_SECONDS = 60;
const FAILURES = 2; // nudges failing in a row before saying so: a single one can be a hiccup of the system
const WORKED_SECONDS = 15; // after a nudge the system has to say someone was here just now

// system: { idle() seconds, locked(), trusted(), nudge(), hold(on) keeps the screen on }.
// onFailure(reason): each nudge that failed, also the ones not shown.
// status: 'off' | 'ok' | 'permission' (macOS Accessibility) | 'locked' | 'failed' (the nudge had no effect).
function createPresence({ system, onChange = () => {}, onFailure = () => {} }) {
  let on = false;
  let status = 'off';
  let timer = null;
  let busy = false;
  let failures = 0;

  const setStatus = (next) => {
    if (status === next) return;
    status = next;
    onChange(state());
  };
  const state = () => ({ on, status });

  async function look() {
    if (!system.trusted()) return 'permission';
    if (system.locked()) return 'locked';
    if (system.idle() < IDLE_SECONDS) return status === 'failed' ? 'failed' : 'ok';
    const problem = await tryNudge();
    failures = problem ? failures + 1 : 0;
    if (!problem) return 'ok';
    onFailure(problem);
    return failures >= FAILURES || status === 'failed' ? 'failed' : 'ok';
  }

  // Resolves to what went wrong, or null.
  async function tryNudge() {
    const before = system.idle();
    try {
      await system.nudge();
    } catch (err) {
      return err.message;
    }
    const after = system.idle();
    return after <= WORKED_SECONDS ? null : `no effect: idle for ${before}s before and ${after}s after`;
  }

  async function tick() {
    if (!on || busy) return;
    busy = true;
    try {
      const next = await look();
      if (on) setStatus(next);
    } finally {
      busy = false;
    }
  }

  function set(next) {
    if (on === !!next) return state();
    on = !!next;
    failures = 0;
    system.hold(on);
    clearInterval(timer);
    timer = on ? setInterval(tick, TICK_MS) : null;
    status = !on ? 'off' : system.trusted() ? 'ok' : 'permission';
    onChange(state());
    return state();
  }

  return { set, state, tick };
}

module.exports = { createPresence, IDLE_SECONDS };
