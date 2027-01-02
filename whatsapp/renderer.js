// WhatsApp extension, window part: its screen links the phone with a QR code, shows whether it is
// connected, and lists the last messages the employees sent.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  let state = null;
  let body = null;
  let busy = false;

  async function act(channel, ...args) {
    busy = true;
    paint();
    try {
      state = await ext.invoke(channel, ...args);
    } catch (err) {
      ext.ui.toast?.({ text: t('failed'), detail: String(err?.message || err), tone: 'error' });
    }
    busy = false;
    paint();
  }

  const action = (className, key, run) => {
    const b = button(className, t(key), run);
    b.disabled = busy;
    return b;
  };

  function linkSection() {
    const box = el('section', 'wa-section');
    const { status, qr, me, notice } = state;
    const line = el('p', `wa-state ${status === 'on' ? 'on' : ''}`, status === 'on' ? t('status.on', { name: me.name || t('you'), phone: me.phone ? `+${me.phone}` : '' }) : t(`status.${status}`));
    line.setAttribute('role', 'status');
    box.append(line);
    if (notice) box.append(el('p', 'wa-notice', t(`notice.${notice}`)));
    if (status === 'off') box.append(action('primary', 'link', () => act('link')));
    if (status === 'qr') {
      const img = el('img', 'wa-qr');
      img.src = qr;
      img.alt = t('qrAlt');
      box.append(img, el('p', 'hint', t('qrHow')));
    }
    if (status === 'qr' || (status === 'connecting' && !me)) box.append(action('', 'cancel', () => act('cancel')));
    if (['on', 'offline', 'replaced'].includes(status)) box.append(action('wa-unlink', 'unlink', async () => (await ext.ui.confirm(t('unlinkConfirm'))) && act('unlink')));
    return box;
  }

  // The groups named after an employee: what you write there goes to them.
  function bridgeSection() {
    const box = el('section', 'wa-section');
    const { on, groups } = state.bridge;
    const label = el('label', 'check');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = on;
    input.disabled = busy;
    input.addEventListener('change', () => act('bridge', input.checked));
    label.append(input, el('span', '', t('groups.on')));
    box.append(el('h3', '', t('groups')), label, el('p', 'hint', t('groups.how')));
    if (!on) return box;
    if (!groups.length) box.append(el('p', 'hint', t('groups.none')));
    const list = el('ul', 'wa-sent');
    for (const g of groups) {
      const row = el('li');
      row.append(el('span', '', g.name), el('span', 'wa-when', `${g.to} (${g.office})`));
      list.append(row);
    }
    box.append(list);
    return box;
  }

  function sentSection() {
    const box = el('section', 'wa-section');
    box.append(el('h3', '', t('sent')));
    if (!state.sent.length) box.append(el('p', 'hint', t('sentNone')));
    const list = el('ul', 'wa-sent');
    for (const s of state.sent) {
      const row = el('li');
      row.append(el('span', '', t('sentRow', { by: s.by, to: s.to })), el('span', 'wa-when', ext.ui.when(s.at)));
      list.append(row);
    }
    box.append(list);
    return box;
  }

  function paint() {
    ext.view.setBadge(state && ['offline', 'replaced'].includes(state.status) ? '!' : '');
    if (!body?.isConnected || !state) return;
    const page = el('div', 'wa-page');
    page.append(el('p', 'wa-intro', t('intro')), linkSection(), el('p', 'hint', t('warning')), bridgeSection(), sentSection());
    body.replaceChildren(page);
  }

  ext.view.set({
    title: () => 'WhatsApp',
    render(node) {
      body = node;
      paint();
    },
  });
  ext.on('state', (next) => {
    state = next;
    paint();
  });
  ext.invoke('state').then((now) => {
    state = now;
    paint();
  });
});
