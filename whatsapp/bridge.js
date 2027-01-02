// Talking to an employee from WhatsApp. A group whose name has the office's and the employee's name
// ("Studio - Bernardo") is that employee's: what the user writes there goes to them as a request, and
// their answer comes back to the group. main.js gives the parts of the app it uses, so the tests can
// use fake ones.
//
// Only what the user wrote is a request: other people in the group are never obeyed. What the
// employees sent has the user's number too, and the store knows it by the message's id.

const CHECK_MS = 5 * 60 * 1000; // messages come right away; this finds what was left behind
const RETRY_MS = 15 * 1000; // while something waits for a busy employee or for the connection
const GATHER_MS = 3000; // messages (or an album) sent one after the other go as one request
const MENU_TRIES = 8;
const PAGE = 100;
const MAX_TEXT = 4000;
const MEDIA = new Set(['image', 'video', 'audio', 'document', 'sticker']);
const YES = new Set(['sim', 's', 'yes', 'y', 'si', 'ok', '👍']);
const NO = new Set(['nao', 'n', 'no', '👎']);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Words only, with no case, accents, emoji or punctuation: "🤖 Mini-Office: João" -> " mini office joao ".
const words = (text) => ` ${String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

// The employee a group belongs to, or null. Whole words, so "Ana" is not in "Mariana"; the longest
// names win, and two that fit equally mean nobody.
function employeeOf(groupName, people) {
  const group = words(groupName);
  let best = null;
  let tie = false;
  for (const person of people) {
    const office = words(person.office);
    const name = words(person.name);
    if (!office.trim() || !name.trim() || !group.includes(office)) continue;
    if (!group.replace(office, ' | ').includes(name)) continue; // the office's name doesn't count as theirs
    const size = office.length * 1000 + name.length;
    if (best && size === best.size) tie = true;
    if (!best || size > best.size) {
      best = { person, size };
      tie = false;
    }
  }
  return best && !tie ? best.person : null;
}

// The employees write Markdown; WhatsApp has its own marks. Code is left alone.
function toWhatsApp(markdown) {
  return String(markdown || '')
    .split(/(```[\s\S]*?```|`[^`\n]+`)/)
    .map((part, i) => {
      if (i % 2) return part.replace(/^```[\w-]*\n/, '```\n');
      return part
        .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, (_m, title) => `*${title.replace(/\*\*/g, '')}*`)
        .replace(/\*\*(.+?)\*\*/g, '*$1*')
        .replace(/~~(.+?)~~/g, '~$1~')
        .replace(/!?\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => (label === url ? url : `${label} (${url})`));
    })
    .join('')
    .trim();
}

// Long answers go in pieces, cut at a line or a space.
function pieces(text, max = MAX_TEXT) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

// client: the calls to the worker. agents: ctx.agents. people(): [{ id, name, office }].
// transcribe(file): what an audio says, or null (transcribe.js).
// storage: ctx.storage ('bridge': { on, seq, since, inbox, outbox, asks, denied }). record(entry): the list on screen.
function createBridge({ client, agents, transcribe = async () => null, people, storage, t, owner, record = () => {}, changed = () => {}, log = () => {}, gatherMs = GATHER_MS, menuMs = 1000, now = Date.now }) {
  let data = { on: true, seq: null, since: 0, inbox: [], outbox: [], asks: {}, denied: {}, ...storage.get('bridge', {}) };
  let groups = [];
  let closed = false;
  let timer = null;
  let running = null;
  let again = false;
  let flushing = null;

  const save = () => storage.set('bridge', data);
  const person = (id) => people().find((p) => p.id === id) || null;

  // ---------- To WhatsApp ----------

  function say(chat, agentId, text) {
    const name = person(agentId)?.name || '';
    for (const piece of pieces(`*${name}:*\n${toWhatsApp(text)}`)) data.outbox.push({ chat, by: name, text: piece });
    save();
    return flush();
  }

  // In order. Without connection they stay for later; one that may have gone out is not sent again.
  function flush() {
    flushing ||= (async () => {
      while (data.outbox.length && !closed) {
        const next = data.outbox[0];
        try {
          const done = await client('send', { to: next.chat, text: next.text });
          record({ at: new Date(now()).toISOString(), by: next.by, to: done.name });
        } catch (err) {
          if (['notConnected', 'notLinked'].includes(err.code)) break;
          log('answer not sent:', err.message);
        }
        data.outbox = data.outbox.filter((x) => x !== next);
        save();
      }
    })().finally(() => (flushing = null));
    return flushing;
  }

  // ---------- Approvals and questions ----------

  const signature = (menu) => JSON.stringify([menu.question, menu.options.map((o) => o.label)]);

  // Shows in the group what the employee's screen asks. It may still be drawing when this starts.
  async function ask(agentId, chat, tries = MENU_TRIES) {
    for (let i = 0; i < tries && !closed; i++) {
      const screen = await agents.screen(agentId);
      if (!screen?.running) return false;
      if (screen.menu) {
        const sign = signature(screen.menu);
        if (data.asks[agentId]?.sign === sign) return true; // already there
        data.asks[agentId] = { chat, sign };
        const mark = (o) => (o.checked === undefined ? '' : o.checked ? '[x] ' : '[ ] ');
        const list = screen.menu.options.map((o) => `${o.n}. ${mark(o)}${o.label}`).join('\n');
        const tool = screen.tool?.tool ? [screen.tool.tool, screen.tool.detail].filter(Boolean).join(': ').slice(0, 1500) : '';
        await say(chat, agentId, [t('bridge.asks'), tool, screen.menu.question, list, t('bridge.asksHow')].filter(Boolean).join('\n\n'));
        return true;
      }
      await wait(menuMs);
    }
    return false;
  }

  function answered(agentId) {
    if (!data.asks[agentId] && !data.denied[agentId]) return;
    delete data.asks[agentId];
    delete data.denied[agentId];
    save();
  }

  // The user's message is the answer to what is on the employee's screen. The menu is read again
  // first: a number never picks an option of another question.
  async function answer(item) {
    const open = data.asks[item.agentId];
    const { menu } = (await agents.screen(item.agentId)) || {};
    if (!menu || signature(menu) !== open.sign) {
      answered(item.agentId);
      if (!menu) return false; // settled on the computer: it is a request like any other
      await ask(item.agentId, item.chat, 1);
      return true;
    }
    const said = words(item.text).trim() || item.text.trim();
    const option = /^\d{1,2}$/.test(said) && menu.options.find((o) => o.n === Number(said));
    let result;
    let refused = false;
    if (option && !option.other) result = await agents.choose(item.agentId, option.n);
    else if (YES.has(said)) result = await agents.answer(item.agentId, true);
    else if (NO.has(said)) {
      result = await agents.answer(item.agentId, false);
      refused = !result?.error;
    } else {
      await say(item.chat, item.agentId, t('bridge.asksHow'));
      return true;
    }
    if (result?.error) {
      await say(item.chat, item.agentId, t('bridge.answerFailed'));
      return true;
    }
    answered(item.agentId);
    await wait(menuMs);
    if (await ask(item.agentId, item.chat, 1)) return true; // the next question, when there are more
    // Refused, the employee stops in the middle of the request and waits to hear what to do.
    if (refused || (option && /^no\b/i.test(option.label))) {
      data.denied[item.agentId] = item.chat;
      save();
      await say(item.chat, item.agentId, t('bridge.denied'));
    }
    return true;
  }

  // ---------- From WhatsApp ----------

  // What the user wrote since the last look, each to the employee of its group.
  async function collect() {
    if (data.seq === null) {
      // The first time: what was said before this existed is not a request.
      data = { ...data, seq: await client('head'), since: Math.floor(now() / 1000) };
      return save();
    }
    const team = people();
    for (let more = true; more; ) {
      const page = await client('orders', { after: data.seq, limit: PAGE });
      for (const m of page.messages) {
        const target = m.at >= data.since && employeeOf(m.name, team);
        if (target && (m.text.trim() || MEDIA.has(m.type))) data.inbox.push({ agentId: target.id, chat: m.chat, group: m.name, id: m.id, type: m.type, text: m.text, at: now() });
      }
      data.seq = page.next;
      more = page.more;
      save();
    }
  }

  // Kept in the item: a request that has to wait is not transcribed again.
  async function heard(item, file) {
    if (item.said === undefined) {
      item.said = await transcribe(file).catch((err) => (log('transcribe:', err.message), null));
      save();
    }
    return item.said ? t('bridge.heard', { text: item.said }) : t('bridge.notHeard');
  }

  async function request(agentId, items) {
    const parts = [];
    for (const item of items) {
      if (item.text.trim()) parts.push(item.text.trim());
      if (!MEDIA.has(item.type)) continue;
      try {
        const { file } = await client('download', { chat: item.chat, id: item.id, folder: agents.uploadsDir(agentId) });
        parts.push(t('bridge.file', { type: item.type, file }));
        if (item.type === 'audio') parts.push(await heard(item, file));
      } catch (err) {
        if (err.code === 'notConnected') throw err;
        log('file:', err.message);
        parts.push(t('bridge.fileFailed', { type: item.type }));
      }
    }
    const { chat, group } = items[0];
    return t('bridge.request', { group, chat, text: parts.join('\n') });
  }

  const drop = (items) => {
    data.inbox = data.inbox.filter((x) => !items.includes(x));
    save();
  };

  async function deliver(agentId) {
    const mine = data.inbox.filter((x) => x.agentId === agentId);
    if (!agents.get(agentId)) return drop(mine);
    const first = mine[0];
    if (data.asks[agentId]?.chat === first.chat) {
      if (await answer(first)) return drop([first]);
    }
    if (now() - mine[mine.length - 1].at < gatherMs) return; // more may be coming
    const state = agents.state(agentId);
    if (data.denied[agentId] === first.chat && state?.running) {
      // Typed in its terminal, as on the computer: the app hands over no request while one is open. The
      // answer comes at the end of that request.
      const text = (await request(agentId, mine)).replace(/\s*\n\s*/g, ' ');
      const typed = await agents.keys(agentId, { text });
      if (!typed?.error) {
        await wait(menuMs);
        await agents.keys(agentId, { key: 'enter' });
      }
      answered(agentId);
      return drop(mine);
    }
    if (state?.running && !state.free) {
      if (!first.told) {
        first.told = true;
        save();
        await say(first.chat, agentId, t('bridge.busy'));
      }
      return;
    }
    const items = mine.filter((x) => x.chat === first.chat);
    const message = await request(agentId, items);
    const { error } = await agents.deliver(agentId, message, { meta: { chat: first.chat } });
    if (error === 'waiting') return; // it opened a question meanwhile
    drop(items);
    if (error) await say(first.chat, agentId, t('bridge.notDelivered'));
  }

  async function round() {
    groups = await client('groups');
    await collect();
    // One busy or starting employee doesn't hold the others.
    await Promise.all([...new Set(data.inbox.map((x) => x.agentId))].map((id) => deliver(id).catch((err) => log('deliver:', err.message))));
    await flush();
  }

  // Looks now; a call during a look makes one more after it.
  function check() {
    if (closed || !data.on) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    clearTimeout(timer);
    running = (async () => {
      do {
        again = false;
        await round().catch((err) => log('check:', err.message));
      } while (again && !closed && data.on);
    })().finally(() => {
      running = null;
      changed();
      if (closed || !data.on) return;
      const gathering = data.inbox.some((x) => now() - x.at < gatherMs);
      timer = setTimeout(check, gathering ? gatherMs : data.inbox.length || data.outbox.length ? RETRY_MS : CHECK_MS);
      timer.unref?.();
    });
    return running;
  }

  // The app's 'run' event: how a request delivered here is going.
  async function onRun({ owner: from, agentId, meta, state, lastMessage }) {
    if (from !== owner || !meta?.chat || closed) return;
    if (state === 'waiting') {
      if (!(await ask(agentId, meta.chat))) await say(meta.chat, agentId, t('bridge.asksOnComputer'));
      return;
    }
    answered(agentId);
    if (state === 'review') {
      if (!lastMessage?.trim()) await wait(menuMs * 1.5); // the history gets the answer a little later
      await say(meta.chat, agentId, lastMessage?.trim() || agents.lastReply(agentId) || t('bridge.done'));
    } else if (state === 'stopped') await say(meta.chat, agentId, t('bridge.stopped'));
    if (state !== 'running') check(); // the next one in line
  }

  return {
    check,
    onRun,
    view: () => ({ on: data.on, groups: groups.map((g) => ({ name: g.name, person: employeeOf(g.name, people()) })).filter((g) => g.person).map((g) => ({ name: g.name, to: g.person.name, office: g.person.office })) }),
    // Off, nothing is kept for later: turned on again, it starts from that moment.
    async set(on) {
      data = { on: !!on, seq: null, since: 0, inbox: [], outbox: [], asks: {}, denied: {} };
      save();
      clearTimeout(timer);
      if (data.on) await check();
    },
    // Another link: the messages start over.
    reset() {
      data = { on: data.on, seq: null, since: 0, inbox: [], outbox: [], asks: {}, denied: {} };
      groups = [];
      save();
    },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}

module.exports = { createBridge, employeeOf, toWhatsApp, pieces };
