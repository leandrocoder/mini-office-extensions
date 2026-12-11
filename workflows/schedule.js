// Workflows extension: when a scheduled workflow runs. Only math, no app objects, so it can be
// tested.
//
// workflow.schedule = one of
//   { kind: 'daily', time: 'HH:MM' }                    every day at that local time
//   { kind: 'weekly', days: [0..6], time: 'HH:MM' }     on those weekdays (0 = Sunday) at that time
//   { kind: 'interval', every, unit, since }            every N minutes or hours, counted from since
//
// Runs missed while the app was closed are skipped: the next one is the first after now.

const MINUTE = 60 * 1000;
const UNIT_MS = { minutes: MINUTE, hours: 60 * MINUTE };
const EVERY_MAX = 999;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const time = (iso) => {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
};

// Normalizes what came from the form. null = not scheduled (off or invalid).
// previous keeps the interval's grid when only something else in the workflow changed.
function cleanSchedule(raw, previous, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'daily' || raw.kind === 'weekly') {
    const at = String(raw.time || '');
    if (!TIME_RE.test(at)) return null;
    if (raw.kind === 'daily') return { kind: 'daily', time: at };
    const days = [...new Set((Array.isArray(raw.days) ? raw.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    return days.length ? { kind: 'weekly', days, time: at } : null;
  }
  if (raw.kind === 'interval') {
    const every = Math.floor(Number(raw.every));
    if (!UNIT_MS[raw.unit] || !(every >= 1 && every <= EVERY_MAX)) return null;
    const same = previous?.kind === 'interval' && previous.every === every && previous.unit === raw.unit && time(previous.since) !== null;
    return { kind: 'interval', every, unit: raw.unit, since: same ? previous.since : new Date(now).toISOString() };
  }
  return null;
}

// The first run after now (ms), or null when there is no schedule.
function nextRun(schedule, now = Date.now()) {
  if (!schedule) return null;
  if (schedule.kind === 'interval') {
    const period = schedule.every * UNIT_MS[schedule.unit];
    const since = time(schedule.since) ?? now;
    if (since > now) return since;
    return since + (Math.floor((now - since) / period) + 1) * period;
  }
  const [h, m] = schedule.time.split(':').map(Number);
  // Local calendar, so 09:00 stays 09:00 across daylight saving changes.
  for (let d = 0; d <= 7; d++) {
    const at = new Date(now);
    at.setDate(at.getDate() + d);
    at.setHours(h, m, 0, 0);
    if (at.getTime() <= now) continue;
    if (schedule.kind === 'daily' || schedule.days.includes(at.getDay())) return at.getTime();
  }
  return null;
}

module.exports = { cleanSchedule, nextRun, EVERY_MAX };
