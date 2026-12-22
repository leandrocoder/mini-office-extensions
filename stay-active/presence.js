// When to nudge: only while it is on and nobody touched the computer for a while, so it never moves
// the mouse under your hand. Everything about the system comes from outside (see main.js).
const TICK_MS = 30000;
const IDLE_SECONDS = 60;
const WORKED_SECONDS = 15; // after a nudge the system has to say someone was here just now

// system: { idle() seconds, locked(), trusted(), nudge(), hold(on) keeps the screen on }.
// status: 'off' | 'ok' | 'permission' (macOS Accessibility) | 'locked' | 'failed' (the nudge had no effect).
function createPresence({ system, onChange = () => {}, log = () => {} }) {
  let on = false;
  let status = 'off';
  let timer = null;
  let busy = false;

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
    try {
      await system.nudge();
    } catch (err) {
      log('nudge failed:', err.message);
      return 'failed';
    }
    return system.idle() <= WORKED_SECONDS ? 'ok' : 'failed';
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
