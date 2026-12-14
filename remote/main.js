// Remote extension, main process part: phone access to the app.
//
// The phone page lives on GitHub Pages (the loader, in the app's repo) and talks to this computer
// over WebRTC, paired by a QR code (this computer's id on the signaling server + a token). A
// hidden window (host/) carries the WebRTC; hub.js authenticates the phones and answers their
// requests. The answers come from the app (ctx.remote.request: the agents, their screens, the
// extensions' phone screens...), except the ones this extension owns: the page's UI (ui.js, the
// files in ui/), the notifications (push.js) and the texts of the page.
//
// The app tells the phones what changed through ctx.remote.serve, and asks for a notification
// with the 'alert' event. The window part (renderer.js) is the screen with the switch, the QR
// code and "Generate new code".

const fs = require('fs');
const path = require('path');
const { BrowserWindow, clipboard, ipcMain } = require('electron');
const { createHub, newToken, newId } = require('./hub');
const { createPush } = require('./push');
const { createRemoteUi } = require('./ui');
const { QRCode } = require('./vendor/node-deps');

const PAGE_URL = process.env.MINI_OFFICE_REMOTE_URL || 'https://leandrocoder.github.io/mini-office/app/';
const REOPEN_MS = 2000;

const validCreds = (c) =>
  c && typeof c.token === 'string' && c.token.length >= 16 && /^[a-z0-9]{16,64}$/.test(c.hostId || '') && typeof c.signalToken === 'string' && c.signalToken.length >= 8;

module.exports = {
  activate(ctx) {
    // Older apps carry the phone access themselves and have no ctx.remote.serve.
    if (typeof ctx.remote?.serve !== 'function') {
      ctx.log('this app is too old for the Remote extension: it has its own phone access');
      return;
    }

    // ---------- Credentials (and what the app kept before this extension) ----------

    let creds = ctx.storage.get('credentials', null);
    let enabled = ctx.storage.get('enabled', false) === true;
    const pushFile = path.join(ctx.dataDir, 'push.json');
    if (!validCreds(creds) && ctx.legacy) {
      // The app had the phone access built in: keep the same pairing, so the phones already
      // paired keep working, and the same notifications.
      const old = ctx.legacy.credentials();
      if (validCreds(old)) creds = { token: old.token, hostId: old.hostId, signalToken: old.signalToken };
      enabled = ctx.legacy.enabled();
      const oldPush = ctx.legacy.pushFile();
      if (oldPush && fs.existsSync(oldPush) && !fs.existsSync(pushFile)) {
        fs.mkdirSync(ctx.dataDir, { recursive: true });
        fs.copyFileSync(oldPush, pushFile);
        fs.chmodSync(pushFile, 0o600);
      }
      ctx.storage.set('enabled', enabled);
    }
    if (!validCreds(creds)) creds = { token: newToken(), hostId: `mo${newId()}`, signalToken: newId(16) };
    ctx.storage.set('credentials', creds);
    if (ctx.legacy) ctx.legacy.finish();

    const version = (() => {
      try {
        return JSON.parse(fs.readFileSync(path.join(ctx.dir, 'extension.json'), 'utf8')).version || '';
      } catch {
        return '';
      }
    })();

    let pushHub = null;
    const push = () => (pushHub ||= createPush({ file: pushFile, subject: new URL(PAGE_URL).origin }));
    const ui = createRemoteUi({ avatar: () => ctx.remote.avatarScript(), version });

    // The page's texts: the app's, with this extension's on top (the page's own texts are here).
    const ownKeys = (() => {
      try {
        return Object.keys(JSON.parse(fs.readFileSync(path.join(ctx.dir, 'locales', 'en.json'), 'utf8')));
      } catch {
        return [];
      }
    })();
    const ownStrings = () => Object.fromEntries(ownKeys.map((k) => [k, ctx.t(k)]));

    // ---------- Requests from the phone ----------

    const OWN = [
      ['GET', '/api/hello', async () => {
        const res = await ctx.remote.request('GET', '/api/hello', {});
        if (res.status !== 200) return res.data;
        return { ...res.data, i18n: { ...res.data.i18n, strings: { ...res.data.i18n?.strings, ...ownStrings() } } };
      }],
      ['POST', '/api/ui', (b) => ui.get(b)],
      ['POST', '/api/push', (b) => ({ publicKey: push().publicKey(), subscribed: !!b.endpoint && push().has(String(b.endpoint)) })],
      ['POST', '/api/push/subscribe', (b) => (push().subscribe(b.subscription) ? { ok: true } : { error: 'failed' })],
      ['POST', '/api/push/unsubscribe', (b) => (push().unsubscribe(String(b.endpoint || '')), { ok: true })],
      ['POST', '/api/push/test', async (b) => {
        const endpoint = String(b.endpoint || '');
        if (!push().has(endpoint)) return { error: 'notFound' };
        const sent = await push().notify({ title: 'Mini Office', body: ctx.t('remote.pushTestBody'), tag: 'test' }, { only: endpoint });
        return sent ? { ok: true } : { error: 'failed' };
      }],
    ];

    async function dispatch(method, pathname, body) {
      const own = OWN.filter(([, p]) => p === pathname);
      if (own.length) {
        const route = own.find(([m]) => m === method);
        if (!route) return { status: 405, data: { error: 'failed' } };
        const result = await route[2](body);
        if (result == null) return { status: 404, data: { error: 'notFound' } };
        return { status: result.error ? 400 : 200, data: result };
      }
      return ctx.remote.request(method, pathname, body);
    }

    // ---------- The hidden window (WebRTC) ----------

    let win = null;
    let signal = 'off'; // 'off' | 'connecting' | 'online' | 'offline' | 'idTaken'
    let reopenTimer = null;
    let disposed = false;

    const hostSend = (channel, ...args) => {
      if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
    };
    const hub = createHub({
      dispatch,
      send: (key, text) => hostSend('remote-ext:send', key, text),
      drop: (key) => hostSend('remote-ext:drop', key),
      log: (...args) => ctx.log(...args),
    });
    hub.setToken(creds.token);

    function openWindow() {
      signal = 'connecting';
      const w = new BrowserWindow({
        show: false,
        width: 320,
        height: 240,
        webPreferences: {
          preload: path.join(__dirname, 'host', 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      win = w;
      w.loadFile(path.join(__dirname, 'host', 'index.html'));
      // When the window crashes, open it again (the phones reconnect by themselves).
      w.webContents.on('render-process-gone', () => {
        if (win !== w) return;
        closeWindow();
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(apply, REOPEN_MS);
      });
      w.on('closed', () => {
        if (win !== w) return;
        // The app closed it (its main window closed): the phones are gone.
        win = null;
        signal = 'off';
        hub.disconnectAll();
      });
    }

    function closeWindow() {
      const w = win;
      win = null;
      hub.disconnectAll();
      signal = 'off';
      if (w && !w.isDestroyed()) w.destroy();
    }

    function apply() {
      if (disposed) return;
      if (enabled && !win) openWindow();
      else if (!enabled && win) closeWindow();
      sendStatus();
    }

    const fromHost = (e) => win && !win.isDestroyed() && e.sender === win.webContents;
    const listeners = {
      'remote-ext:ready': (e) => fromHost(e) && hostSend('remote-ext:config', { hostId: creds.hostId, signalToken: creds.signalToken }),
      'remote-ext:status': (e, status) => {
        if (!fromHost(e)) return;
        signal = String(status);
        sendStatus();
      },
      'remote-ext:open': (e, key, fps) => fromHost(e) && hub.connect(String(key), fps || {}),
      'remote-ext:message': (e, key, text) => {
        if (!fromHost(e)) return;
        const had = hub.clients();
        hub.message(String(key), text);
        if (hub.clients() !== had) sendStatus(); // a phone came in
      },
      'remote-ext:close': (e, key) => {
        if (!fromHost(e)) return;
        const had = hub.clients();
        hub.disconnect(String(key));
        if (hub.clients() !== had) sendStatus();
      },
    };
    for (const [channel, fn] of Object.entries(listeners)) ipcMain.on(channel, fn);

    // ---------- Status, for the screen ----------

    const pageUrl = () => `${PAGE_URL}#h=${creds.hostId}&k=${creds.token}`;

    async function status() {
      const on = enabled && !!win;
      return {
        enabled,
        signal: on ? signal : 'off',
        clients: hub.clients(),
        page: PAGE_URL,
        qr: on ? await QRCode.toDataURL(pageUrl(), { margin: 1, width: 240 }) : null,
      };
    }

    let statusTimer = null;
    function sendStatus() {
      clearTimeout(statusTimer);
      statusTimer = setTimeout(async () => {
        if (!disposed) ctx.send('status', await status());
      }, 50);
    }

    ctx.handle('status', () => status());
    ctx.handle('setEnabled', (on) => {
      enabled = !!on;
      ctx.storage.set('enabled', enabled);
      apply();
      return status();
    });
    // The link in the QR code, for a phone that cant scan it. It goes to the clipboard from here,
    // so the token doesnt pass through the window.
    ctx.handle('copyLink', () => {
      if (!enabled || !win) return { error: 'off' };
      clipboard.writeText(pageUrl());
      return { ok: true };
    });
    // A new code: the phones paired with the old one lose the access, and their notifications.
    ctx.handle('rotate', () => {
      creds = { ...creds, token: newToken() };
      ctx.storage.set('credentials', creds);
      push().clear();
      hub.setToken(creds.token);
      sendStatus();
      return status();
    });

    // ---------- What the app tells the phones ----------

    ctx.remote.serve({ clients: () => hub.clients(), broadcast: (event, data) => hub.broadcast(event, data) });

    // The app would warn about an agent (a question, an approval, a reply) and the window is not
    // in front: the phones that turned on notifications get a push.
    ctx.on('alert', (alert) => {
      if (!enabled || !alert || !push().count()) return;
      push()
        .notify({ title: alert.title, body: alert.body, agentId: alert.agentId, tag: alert.agentId })
        .catch((err) => ctx.log('push', err.message));
    });

    apply();

    ctx.onDispose(() => {
      disposed = true;
      clearTimeout(reopenTimer);
      clearTimeout(statusTimer);
      for (const [channel, fn] of Object.entries(listeners)) ipcMain.removeListener(channel, fn);
      closeWindow();
    });
  },
};
