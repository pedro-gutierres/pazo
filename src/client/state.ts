import type { ClientDashboardState } from './types';

// Dynamic state bridge connecting modular client pages with shared window state.
export const dashboardState: ClientDashboardState = new Proxy({} as ClientDashboardState, {
  get(_target: ClientDashboardState, prop: string | symbol) {
    if (typeof window !== 'undefined') {
      const key = String(prop);
      if (window.pazoState && key in window.pazoState) {
        const val = (window.pazoState as Record<string, unknown>)[key];
        if (val !== undefined && val !== null) return val;
      }
      return (window as unknown as Record<string, unknown>)[key];
    }
    return undefined;
  },
  set(_target: ClientDashboardState, prop: string | symbol, value: unknown) {
    if (typeof window !== 'undefined') {
      const key = String(prop);
      if (window.pazoState && key in window.pazoState) {
        try {
          (window.pazoState as Record<string, unknown>)[key] = value;
        } catch {}
      }
      (window as unknown as Record<string, unknown>)[key] = value;
    }
    return true;
  },
});
