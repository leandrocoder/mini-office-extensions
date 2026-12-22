const test = require('node:test');
const assert = require('node:assert');
const { createPresence } = require('../stay-active/presence');
const { nudge, nudgeCommand } = require('../stay-active/nudge');

function fixture(over = {}) {
  const s = { idle: 0, locked: false, trusted: true, works: true, nudges: 0, held: false, ...over };
  const changes = [];
  const presence = createPresence({
    onChange: (x) => changes.push(x.status),
    system: {
      idle: () => s.idle,
      locked: () => s.locked,
      trusted: () => s.trusted,
      hold: (on) => (s.held = on),
      nudge: async () => {
        s.nudges++;
        if (s.works === 'throws') throw new Error('no xdotool');
        if (s.works) s.idle = 0;
      },
    },
  });
  return { s, presence, changes };
}

test('nudges only when it is on and nobody is using the computer', async (t) => {
  const { s, presence } = fixture({ idle: 500 });
  t.after(() => presence.set(false));
  await presence.tick();
  assert.equal(s.nudges, 0);
  presence.set(true);
  assert.equal(s.held, true);
  s.idle = 20;
  await presence.tick();
  assert.equal(s.nudges, 0);
  s.idle = 60;
  await presence.tick();
  assert.equal(s.nudges, 1);
  assert.deepEqual(presence.state(), { on: true, status: 'ok' });
});

test('turning it off lets the screen turn off again and stops the nudges', async () => {
  const { s, presence } = fixture({ idle: 500 });
  presence.set(true);
  assert.deepEqual(presence.set(false), { on: false, status: 'off' });
  await presence.tick();
  assert.equal(s.held, false);
  assert.equal(s.nudges, 0);
});

test('asks for the permission, and works once it is given', async (t) => {
  const { s, presence, changes } = fixture({ idle: 500, trusted: false });
  t.after(() => presence.set(false));
  assert.equal(presence.set(true).status, 'permission');
  await presence.tick();
  assert.equal(s.nudges, 0);
  s.trusted = true;
  await presence.tick();
  assert.equal(s.nudges, 1);
  assert.deepEqual(changes, ['permission', 'ok']);
});

test('tells when the nudge has no effect or fails, and when the computer is locked', async (t) => {
  for (const works of [false, 'throws']) {
    const { s, presence } = fixture({ idle: 500, works });
    t.after(() => presence.set(false));
    presence.set(true);
    await presence.tick();
    assert.equal(presence.state().status, 'failed');
    s.locked = true;
    await presence.tick();
    assert.equal(presence.state().status, 'locked');
    assert.equal(s.nudges, 1);
  }
});

test('each system has its command, and a failed one rejects', async () => {
  assert.equal(nudgeCommand('darwin')[0], '/usr/bin/osascript');
  assert.equal(nudgeCommand('win32')[0], 'powershell.exe');
  assert.equal(nudgeCommand('linux')[0], 'xdotool');
  await assert.rejects(nudge('linux', (_f, _a, _o, cb) => cb(new Error('ENOENT'))), /ENOENT/);
});
