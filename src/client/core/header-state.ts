import { signal } from '@preact/signals';

export const headerOverlay = signal<'account' | 'notifications' | 'connections' | null>(null);
export const connectionCheckFailed = signal(false);

export function closeAccountMenu() {
  if (headerOverlay.value === 'account') headerOverlay.value = null;
}

export function closeHeaderMenus() {
  headerOverlay.value = null;
}
