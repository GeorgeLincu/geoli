// /vault/invest/ only. Runs before first paint (render-blocking on purpose) so amounts never flash when
// "mod discret" is on for this device. The toggle lives in src/scripts/invest/common.ts.
try {
  if (localStorage.getItem('geoli-invest-discreet') === '1') document.documentElement.classList.add('inv-discreet');
} catch (e) {}
