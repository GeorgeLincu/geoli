// /vault/invest/ only. Runs before first paint (render-blocking on purpose) so amounts never flash when
// "mod discret" is on for this device. The toggle lives in src/scripts/invest/common.ts.
// Also sets the display currency (EUR/RON, src/scripts/invest/currency.ts) so EUR/RON tile pairs are in order at once.
try {
  if (localStorage.getItem('geoli-invest-discreet') === '1') document.documentElement.classList.add('inv-discreet');
  document.documentElement.setAttribute('data-inv-cur', localStorage.getItem('geoli-invest-currency') === 'RON' ? 'RON' : 'EUR');
} catch (e) {}
