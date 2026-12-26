// Service worker (offline) and the browser's "install app" prompt, shared by every page.
const manifest = document.querySelector('link[rel=manifest]');
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:' && manifest) {
  navigator.serviceWorker.register(new URL('sw.js', manifest.href)).catch(() => {});
}

let deferred = null;
const button = document.getElementById('install');
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e;
  if (button) button.hidden = false;
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  if (button) button.hidden = true;
});
button?.addEventListener('click', async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice;
  deferred = null;
  button.hidden = true;
});
