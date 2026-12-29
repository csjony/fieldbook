import { installBrowserApi, type Recordings } from './hook';

// The schedule shows at once from a recording made in CI the same day, while PostgreSQL starts behind it.
const status = document.getElementById('boot');
const recording = await fetch(`${import.meta.env.BASE_URL}demo-recorded.json`).then((r) => (r.ok ? (r.json() as Promise<Recordings>) : null)).catch(() => null);
installBrowserApi(globalThis, recording, (err) => {
  const bar = document.createElement('p');
  bar.className = 'demo-failed';
  bar.setAttribute('role', 'alert');
  bar.textContent = `The in-browser database could not start in this browser: ${err.message}`;
  document.body.prepend(bar);
});
status?.remove();
await import('../../web/src/main');
