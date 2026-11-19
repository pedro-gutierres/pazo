// Dynamic state bridge connecting modular client pages with shared window state.
export const dashboardState = new Proxy({}, {
  get(_target, prop) {
    if (typeof window !== 'undefined') {
      if (window.pazoState && prop in window.pazoState) {
        const val = window.pazoState[prop];
        if (val !== undefined && val !== null) return val;
      }
      return window[prop];
    }
    return undefined;
  },
  set(_target, prop, value) {
    if (typeof window !== 'undefined') {
      if (window.pazoState && prop in window.pazoState) {
        try { window.pazoState[prop] = value; } catch {}
      }
      window[prop] = value;
    }
    return true;
  }
});
