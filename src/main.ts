export function showFatal(msg: string): void {
  if (typeof document === 'undefined') return;
  const app = document.getElementById('app');
  if (!app) return;
  app.replaceChildren();
  const el = document.createElement('div');
  el.dataset.testid = 'fatal';
  el.style.cssText = 'padding:2em;font:16px sans-serif;color:#ff8080;white-space:pre-wrap';
  el.textContent = `Error: ${msg}`;
  app.appendChild(el);
}

if (typeof document !== 'undefined') {
  const app = document.getElementById('app');
  if (app) {
    const dev = new URLSearchParams(location.search).get('dev');
    const fail = (e: unknown) => showFatal(e instanceof Error ? e.message : String(e));
    if (dev === 'builder') {
      import('./devBuilder').then((m) => m.startDevBuilder(app)).catch(fail);
    } else if (dev === 'tank') {
      import('./devTank').then((m) => m.startDevTank(app)).catch(fail);
    } else if (dev === 'drive') {
      import('./devDrive').then((m) => m.startDevDrive(app)).catch(fail);
    } else {
      import('./app').then((m) => m.startApp(app)).catch(fail);
    }
  }
}
