/* Registra o service worker (app instalável e offline) quando servido por https ou localhost.
   No arquivo local (file://) e dentro de páginas incorporadas, não faz nada. */
(function () {
  'use strict';
  try {
    const ok = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') && window.self === window.top;
    if (ok) window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  } catch (e) { /* ignore */ }
})();
