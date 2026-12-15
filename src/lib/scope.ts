// Plug utilities only match inside this class (see scopeUtilities in
// vite.config.mjs), so they can't restyle care_fe's own UI.
export const SCOPE_CLASS = "care-imports-scope";

let portalRoot: HTMLElement | null = null;

/** Portal container for popups, so they sit inside the scope too. */
export function scopedPortalContainer() {
  if (!portalRoot) {
    portalRoot = document.createElement("div");
    portalRoot.className = SCOPE_CLASS;
    document.body.appendChild(portalRoot);
  }
  return portalRoot;
}
