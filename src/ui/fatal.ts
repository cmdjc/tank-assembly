/** Replaces the contents of `root` with a readable error message (instead of a blank page). */
export function showError(root: HTMLElement, msg: string): void {
  root.replaceChildren();
  const el = document.createElement('div');
  el.style.cssText = 'padding:2em;font:16px sans-serif;color:#ff8080;white-space:pre-wrap';
  el.dataset.testid = 'fatal';
  el.textContent = `Error: ${msg}`;
  root.appendChild(el);
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
