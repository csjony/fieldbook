import { installBrowserApi } from './browser-api';

const status = document.getElementById('boot');
try {
  await installBrowserApi();
  status?.remove();
  await import('../../web/src/main');
} catch (err) {
  if (status) status.textContent = `The demo could not start in this browser: ${(err as Error).message}`;
  throw err;
}
