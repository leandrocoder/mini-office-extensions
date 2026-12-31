// Stay active extension, window part: the on/off in its settings, on its page in Extensions.
// Older apps have no ext.settings: there it is a button on the bar, as before.
MiniOffice.extension((ext) => {
  let state = { on: false, status: 'off' };
  let removeButton = null;

  const title = () => ext.t(`title.${state.status}`);
  const detail = () => ext.t(state.status === 'failed' ? `detail.failed.${state.system}` : `detail.${state.status}`);
  // On a Mac, a failure is solved in the same place as the permission.
  const needsPermission = () => state.status === 'permission' || (state.status === 'failed' && state.system === 'mac');
  const openPermission = () => ext.invoke('permission');

  function warn() {
    ext.ui.toast({
      text: title(),
      detail: detail(),
      tone: 'error',
      ...(needsPermission() ? { duration: 0, actions: [{ label: ext.t('openPermission'), run: openPermission }] } : {}),
    });
  }

  async function set(on) {
    try {
      state = await ext.invoke('set', on);
    } finally {
      paint(); // on an error the checkbox goes back to how it really is
    }
  }

  function renderSettings(body) {
    const { el, button } = ext.ui;
    const label = el('label', 'check');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = state.on;
    input.addEventListener('change', () => set(input.checked));
    label.append(input, el('span', '', ext.t('enable')));
    body.append(label, el('p', 'hint', state.on ? `${title()}. ${detail()}` : ext.t('enableHint')));
    if (needsPermission()) body.append(button('store-btn', ext.t('openPermission'), openPermission));
  }

  // Older apps. The dot: green working, yellow needs you, hollow off.
  function paintButton() {
    const dot = !state.on ? 'fill="none"' : `fill="${state.status === 'ok' ? '#2bac76' : '#e0a33a'}" stroke="none"`;
    const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h1v3.5L11 17h6a3 3 0 0 0 3-3v-2"/><circle cx="18.5" cy="5.5" r="3" ${dot}/></svg>`;
    // A button's icon is set when it is added.
    removeButton?.();
    removeButton = ext.buttons.add({ icon, title, run: () => set(!state.on) });
  }

  const paint = () => (ext.settings ? ext.settings.rerender() : paintButton());

  ext.on('state', (next) => {
    const same = next.on === state.on && next.status === state.status;
    state = next;
    if (same) return;
    paint();
    if (next.on && ['permission', 'failed'].includes(next.status)) warn();
  });

  ext.settings?.set({ render: renderSettings });
  paint();
  ext.invoke('state').then((now) => {
    state = now;
    paint();
  });
});
