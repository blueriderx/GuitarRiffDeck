// Tauri shell bridge (no-op in a plain browser): files opened natively → window.gpOpen.
const tauri = window.__TAURI__;

if (tauri) {
  const { invoke } = tauri.core;

  // Debug builds register tauri-plugin-log: mirror page errors to the terminal. Release: invoke fails, ignored.
  const forward = (level, args) =>
    invoke('plugin:log|log', { level, message: args.map(String).join(' ') }).catch(() => {});
  for (const [name, level] of [['warn', 4], ['error', 5]]) {
    const orig = console[name];
    console[name] = (...a) => (orig(...a), forward(level, a));
  }
  addEventListener('error', (e) => forward(5, [e.message, `${e.filename}:${e.lineno}`]));
  addEventListener('unhandledrejection', (e) => forward(5, ['unhandled rejection:', e.reason]));

  // Files stay queued in Rust until the viewer exists, so none opened during startup are lost.
  const take = async () => {
    if (typeof window.gpOpen !== 'function') return;
    for (const f of await invoke('take_files')) window.gpOpen(f.name, new Uint8Array(f.bytes), f.path);
  };
  tauri.event.listen('open-file', take);
  if (document.readyState === 'complete') take();
  else addEventListener('load', take, { once: true });
}
