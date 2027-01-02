// WhatsApp extension, main part: keeps the worker with the connection running (worker.js), gives the
// tools to every employee of every office (tools.js) and answers the screen (renderer.js).
const fs = require('fs');
const path = require('path');
const { utilityProcess } = require('electron');
const { createTools } = require('./tools');
const { createBridge } = require('./bridge');
const { createTranscriber } = require('./transcribe');

const RESTART_MS = 5000;
const CALL_TIMEOUT_MS = 120000;
const SENT_KEPT = 100;

function activate(ctx) {
  const dir = ctx.dataDir;
  let worker = null;
  let closing = false;
  let state = { status: 'connecting', qr: null, me: null, notice: null };
  let lastId = 0;
  const calls = new Map(); // id -> { resolve, reject, timer }

  const show = () => ({ ...state, sent: ctx.storage.get('sent', []).slice(0, 20), bridge: bridge.view() });
  const changed = () => ctx.send('state', show());

  function finish(id, fn) {
    const call = calls.get(id);
    if (!call) return;
    calls.delete(id);
    clearTimeout(call.timer);
    fn(call);
  }

  function open() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const current = utilityProcess.fork(path.join(__dirname, 'worker.js'), [dir], { serviceName: 'Mini Office WhatsApp', stdio: 'pipe' });
    worker = current;
    for (const out of [current.stdout, current.stderr]) out?.on('data', (d) => ctx.log(String(d).trim().slice(0, 500)));
    current.on('message', (m) => {
      if (m.state) {
        const back = m.state.status === 'on' && state.status !== 'on';
        state = m.state;
        if (back) bridge.check();
        return changed();
      }
      if (m.order) return void bridge.check();
      finish(m.id, (call) => (m.error ? call.reject(Object.assign(new Error(m.error), { code: m.code })) : call.resolve(m.result)));
    });
    current.on('exit', () => {
      for (const id of [...calls.keys()]) finish(id, (call) => call.reject(Object.assign(new Error('worker stopped'), { code: call.method === 'send' ? 'unconfirmed' : 'notConnected' })));
      if (worker === current) worker = null;
      if (closing) return;
      state = { ...state, status: 'offline', qr: null };
      changed();
      setTimeout(() => !closing && !worker && open(), RESTART_MS);
    });
    client('resume')
      .then((s) => {
        state = s;
        changed();
      })
      .catch((err) => ctx.log('resume:', err.message));
  }

  function client(method, args) {
    return new Promise((resolve, reject) => {
      if (!worker) return reject(Object.assign(new Error('worker stopped'), { code: 'notConnected' }));
      const id = ++lastId;
      // A send has its own limit in the worker, longer for a large video.
      const timer = method === 'send' ? null : setTimeout(() => finish(id, (call) => call.reject(Object.assign(new Error('timeout'), { code: 'failed' }))), CALL_TIMEOUT_MS);
      calls.set(id, { resolve, reject, timer, method });
      worker.postMessage({ id, method, args });
    });
  }

  const record = (entry) => {
    ctx.storage.set('sent', [entry, ...ctx.storage.get('sent', [])].slice(0, SENT_KEPT));
    changed();
  };
  // The groups named after an employee, like "Studio - Bernardo" (bridge.js).
  const bridge = createBridge({
    client,
    agents: ctx.agents,
    transcribe: createTranscriber({ models: path.join(dir, 'models') }),
    people: () => ctx.agents.list().map((a) => ({ id: a.id, name: a.name, office: ctx.offices.get(a.cwd).name })),
    storage: ctx.storage,
    t: ctx.t,
    owner: ctx.id,
    record,
    changed,
    log: ctx.log,
  });
  ctx.on('run', (run) => bridge.onRun(run).catch((err) => ctx.log('run:', err.message)));
  for (const tool of createTools({ client, record, uploadsDir: (id) => ctx.agents.uploadsDir(id) })) ctx.mcp.tool(tool);

  ctx.handle('state', show);
  ctx.handle('link', () => client('start').then(show));
  ctx.handle('cancel', () => client('cancel').then(show));
  ctx.handle('unlink', async () => {
    await client('unlink');
    ctx.storage.set('sent', []);
    bridge.reset();
    return show();
  });

  ctx.handle('bridge', (on) => bridge.set(!!on).then(show));

  ctx.onDispose(async () => {
    closing = true;
    bridge.close();
    const old = worker;
    await Promise.race([client('close').catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    old?.kill();
  });
  open();
  bridge.check();
}

module.exports = { activate };
