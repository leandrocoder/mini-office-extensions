// Stay active extension, window part: one button (and a palette command) that turns it on and off.
// The dot says how it is: green working, yellow needs you, hollow off.
MiniOffice.extension((ext) => {
  let state = { on: false, status: 'off' };
  let removeButton = null;

  const dot = () => (!state.on ? 'fill="none"' : `fill="${state.status === 'ok' ? '#2bac76' : '#e0a33a'}" stroke="none"`);
  const icon = () =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h1v3.5L11 17h6a3 3 0 0 0 3-3v-2"/><circle cx="18.5" cy="5.5" r="3" ${dot()}/></svg>`;
  const title = () => ext.t(`title.${state.status}`);

  function toast() {
    const needsPermission = state.status === 'permission';
    ext.ui.toast({
      text: title(),
      detail: state.on ? ext.t(`detail.${state.status}`) : '',
      tone: !state.on ? 'info' : state.status === 'ok' ? 'ok' : 'error',
      ...(needsPermission ? { duration: 0, actions: [{ label: ext.t('openPermission'), run: () => ext.invoke('permission') }] } : {}),
    });
  }

  // The icon changes with the state, and a button's icon is set when it is added.
  function paint() {
    removeButton?.();
    removeButton = ext.buttons.add({ icon: icon(), title, run: toggle });
  }

  async function toggle() {
    state = await ext.invoke('set', !state.on);
    paint();
    toast();
  }

  ext.on('state', (next) => {
    const same = next.status === state.status;
    const problem = state.on && next.on && ['permission', 'failed'].includes(next.status);
    state = next;
    if (same) return;
    paint();
    if (problem) toast();
  });

  ext.palette.add(() => [{ icon: '🟢', label: ext.t(state.on ? 'turnOff' : 'turnOn'), run: toggle }]);

  paint();
  ext.invoke('state').then((now) => {
    state = now;
    paint();
  });
});
