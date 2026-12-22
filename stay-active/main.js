// Stay active extension, main part: while it is on, keeps the screen from turning off and nudges the
// mouse when the computer is idle, so Slack and other chat apps don't show you as away.
const { powerMonitor, powerSaveBlocker, shell, systemPreferences } = require('electron');
const { nudge } = require('./nudge');
const { createPresence } = require('./presence');

const isMac = process.platform === 'darwin';
const ACCESSIBILITY = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

function activate(ctx) {
  let blocker = null;
  const system = {
    idle: () => powerMonitor.getSystemIdleTime(),
    locked: () => powerMonitor.getSystemIdleState(60) === 'locked',
    trusted: () => !isMac || systemPreferences.isTrustedAccessibilityClient(false),
    nudge: () => nudge(),
    // The screen turning off locks the computer, and a locked computer is away.
    hold(on) {
      if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
      if (!on && blocker !== null) {
        powerSaveBlocker.stop(blocker);
        blocker = null;
      }
    },
  };
  const presence = createPresence({ system, onChange: (state) => ctx.send('state', state), log: ctx.log });

  ctx.handle('state', () => presence.state());
  ctx.handle('set', (on) => {
    ctx.storage.set('on', !!on);
    // The first time, macOS shows its own window asking for the permission.
    if (on && isMac) systemPreferences.isTrustedAccessibilityClient(true);
    return presence.set(on);
  });
  ctx.handle('permission', () => {
    if (isMac) shell.openExternal(ACCESSIBILITY);
  });

  ctx.onDispose(() => presence.set(false));
  if (ctx.storage.get('on', false)) presence.set(true);
}

module.exports = { activate };
