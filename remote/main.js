// Remote extension, main process part: access to the app from a phone or another computer.
//
// The phone page lives on GitHub Pages (the loader, in the app's repo) and talks to this computer
// over WebRTC, paired by a QR code (this computer's id on the signaling server + a token). A
// hidden window (host/) carries the WebRTC; hub.js authenticates the phones and answers their
// requests. The answers come from the app (ctx.remote.request: the agents, their screens, the
// extensions' phone screens...), except the ones this extension owns: the page's UI (ui.js, the
// files in ui/), the notifications (push.js) and the texts of the page.
//
// The app tells the phones what changed through ctx.remote.serve, and asks for a notification
// with the 'alert' event. The window part (renderer.js) is the screen with the switches, the QR
// code and the approvals.
//
// Desktop mode: the same hidden window also takes browsers, each one a whole window of the app
// (ctx.remote.desktop). desktop.js decides who gets in.

const fs = require('fs');
const path = require('path');
const { BrowserWindow, clipboard, ipcMain } = require('electron');
const { createHub, newToken, newId } = require('./hub');
const { createDesktopHub } = require('./desktop');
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

    // Desktop mode: its own token, switch and list of approved browsers ([{ id, name, hash, at,
    // lastAt }], see desktop.js). Older apps have no windows for it.
    const canDesktop = typeof ctx.remote.desktop?.open === 'function';
    let desktopToken = ctx.storage.get('desktopToken', null);
    if (typeof desktopToken !== 'string' || desktopToken.length < 20) ctx.storage.set('desktopToken', (desktopToken = newToken()));
    let desktopEnabled = canDesktop && ctx.storage.get('desktopEnabled', false) === true;
    let officeTitle = ctx.storage.get('officeTitle', false) === true; // the office's name on the browser's tab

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
    hub.setToken(enabled ? creds.token : null);

    const desktop = createDesktopHub({
      open: (link, browser) => ctx.remote.desktop.open(link, { browser, allow: ['view', 'setOfficeTitle'] }),
      send: (key, text, bulk) => hostSend('remote-ext:send', key, text, !!bulk),
      drop: (key) => hostSend('remote-ext:drop', key),
      browsers: () => ctx.storage.get('browsers', []),
      save: (list) => ctx.storage.set('browsers', list),
      changed: () => sendStatus(),
      asked: ({ name, code }) => {
        ctx.send('asked', { name, code });
        ctx.notify(ctx.t('desktop.askTitle'), ctx.t('desktop.askBody', { name, code }));
      },
      log: (...args) => ctx.log(...args),
    });
    desktop.setToken(desktopEnabled ? desktopToken : null);
    const kinds = new Map(); // key -> the hub of that connection
    const disconnectAll = () => {
      hub.disconnectAll();
      desktop.disconnectAll();
      kinds.clear();
    };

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
        disconnectAll();
      });
    }

    function closeWindow() {
      const w = win;
      win = null;
      disconnectAll();
      signal = 'off';
      if (w && !w.isDestroyed()) w.destroy();
    }

    function apply() {
      if (disposed) return;
      const on = enabled || desktopEnabled;
      if (on && !win) openWindow();
      else if (!on && win) closeWindow();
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
      'remote-ext:open': (e, key, fps, kind) => {
        if (!fromHost(e)) return;
        const to = kind === 'desktop' ? desktop : hub;
        kinds.set(String(key), to);
        to.connect(String(key), fps || {});
      },
      'remote-ext:pressure': (e, key, high) => fromHost(e) && desktop.pressure(String(key), !!high),
      'remote-ext:message': (e, key, text) => {
        if (!fromHost(e)) return;
        const to = kinds.get(String(key));
        if (!to) return;
        const had = to.clients();
        to.message(String(key), text);
        if (to.clients() !== had) sendStatus(); // someone came in
      },
      'remote-ext:close': (e, key) => {
        if (!fromHost(e)) return;
        const to = kinds.get(String(key));
        kinds.delete(String(key));
        if (!to) return;
        const had = to.clients();
        to.disconnect(String(key));
        if (to.clients() !== had) sendStatus();
      },
    };
    for (const [channel, fn] of Object.entries(listeners)) ipcMain.on(channel, fn);

    // ---------- Status, for the screen ----------

    const pageUrl = () => `${PAGE_URL}#h=${creds.hostId}&k=${creds.token}`;

    const desktopPage = () => new URL('../desktop/', PAGE_URL).href;
    const desktopUrl = () => `${desktopPage()}#h=${creds.hostId}&k=${desktopToken}`;

    // What a window in a browser may know: no access codes.
    function view() {
      const on = !!win;
      return {
        enabled,
        signal: on ? signal : 'off',
        clients: hub.clients(),
        page: PAGE_URL,
        desktop: { available: canDesktop, enabled: desktopEnabled, officeTitle, clients: desktop.clients(), page: desktopPage(), browsers: desktop.list() },
      };
    }

    async function status() {
      const s = view();
      s.qr = enabled && win ? await QRCode.toDataURL(pageUrl(), { margin: 1, width: 240 }) : null;
      s.desktop.pending = desktop.pending();
      return s;
    }

    // The screens ask for the status again: the event reaches the phones and the browsers too.
    let statusTimer = null;
    function sendStatus() {
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => !disposed && ctx.send('changed'), 50);
    }

    ctx.handle('view', () => view());
    ctx.handle('status', () => status());
    ctx.handle('setDesktop', (on) => {
      desktopEnabled = canDesktop && !!on;
      ctx.storage.set('desktopEnabled', desktopEnabled);
      desktop.setToken(desktopEnabled ? desktopToken : null);
      apply();
      return status();
    });
    ctx.handle('setOfficeTitle', (on) => {
      officeTitle = !!on;
      ctx.storage.set('officeTitle', officeTitle);
      sendStatus(); // every screen and tab asks again
      return { ok: true }; // a browser can call this: no status(), it has the access codes
    });
    ctx.handle('copyDesktopLink', () => {
      if (!desktopEnabled || !win) return { error: 'off' };
      clipboard.writeText(desktopUrl());
      return { ok: true };
    });
    ctx.handle('answerBrowser', (id, allow) => {
      desktop.answer(String(id), allow === true);
      return status();
    });
    ctx.handle('revokeBrowser', (id) => {
      desktop.revoke(String(id));
      return status();
    });
    // A new link: every browser is dropped and has to be approved again.
    ctx.handle('rotateDesktop', () => {
      desktopToken = newToken();
      ctx.storage.set('desktopToken', desktopToken);
      desktop.forgetAll();
      desktop.setToken(desktopEnabled ? desktopToken : null);
      sendStatus();
      return status();
    });
    ctx.handle('setEnabled', (on) => {
      enabled = !!on;
      ctx.storage.set('enabled', enabled);
      hub.setToken(enabled ? creds.token : null);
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
      hub.setToken(enabled ? creds.token : null);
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
