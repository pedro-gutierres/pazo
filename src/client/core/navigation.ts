import { icon } from '../../shared/icons';
import { raw, renderHtml } from '../html';
import { closeWorkspaceDropdown, closeCreateWorkspaceModal } from './workspaces';
import { updateAccountThemeLabel } from './theme';
import { selectNavigationTab } from './router';

const sidebar = document.getElementById('verticalMenuContainer');
const desktopSidebar = window.matchMedia('(min-width:861px)');
const sidebarModeStorageKey = 'pazo_sidebar_mode';
function setSidebarMode(collapsed: boolean) {
  document.body.classList.toggle('pazo-sidebar-collapsed', collapsed);
  sidebar?.classList.remove('pazo-sidebar-peek');
  const trigger = document.getElementById('sidebarCollapseTrigger');
  const label = collapsed ? 'Expandir menu' : 'Recolher menu';
  if (trigger) {
    trigger.setAttribute('aria-expanded', String(!collapsed));
    trigger.setAttribute('aria-label', label);
    trigger.title = label;
  }
  closeWorkspaceDropdown();
  closeAccountMenu();
}

function restoreSidebarMode() {
  let collapsed = document.body.classList.contains('pazo-sidebar-collapsed');
  try {
    collapsed = localStorage.getItem(sidebarModeStorageKey) === 'dynamic';
  } catch {}
  setSidebarMode(collapsed);
}

export function toggleSidebarCollapse() {
  const collapsed = !document.body.classList.contains('pazo-sidebar-collapsed');
  setSidebarMode(collapsed);
  try {
    localStorage.setItem(sidebarModeStorageKey, collapsed ? 'dynamic' : 'fixed');
  } catch {}
}

restoreSidebarMode();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) restoreSidebarMode();
});

function isDynamicSidebarEnabled() {
  return desktopSidebar.matches && document.body.classList.contains('pazo-sidebar-collapsed');
}
sidebar?.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'mouse' && isDynamicSidebarEnabled()) {
    const expanded = !event.target.closest('#sidebarCollapseTrigger');
    if (!expanded) closeWorkspaceDropdown();
    sidebar.classList.toggle('pazo-sidebar-peek', expanded);
  }
});
sidebar?.addEventListener('pointerleave', (event) => {
  if (event.pointerType !== 'mouse') return;
  if (isDynamicSidebarEnabled()) closeWorkspaceDropdown();
  sidebar.classList.remove('pazo-sidebar-peek');
});
export function toggleVerticalMenu(event) {
  event.stopPropagation();
  const open = document.body.classList.toggle('pazo-nav-open');
  document.getElementById('verticalMenuTrigger').setAttribute('aria-expanded', String(open));
}
export function closeVerticalMenu() {
  document.body.classList.remove('pazo-nav-open');
  document.getElementById('verticalMenuTrigger')?.setAttribute('aria-expanded', 'false');
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (document.body.classList.contains('pazo-nav-open')) {
      closeVerticalMenu();
      document.getElementById('verticalMenuTrigger')?.focus();
    }
    closeWorkspaceDropdown();
    closeCreateWorkspaceModal();
    window.closeTeamEditMemberModal?.();
  }
});

export function revealAccountEntry() {
  const root = document.documentElement;
  const finish = () => {
    root.classList.remove('pazo-entry-pending', 'pazo-entry-revealing');
    try {
      sessionStorage.removeItem('pazo_entry_reveal');
    } catch {}
  };
  if (
    !root.classList.contains('pazo-entry-pending') ||
    (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    finish();
    return;
  }
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      root.classList.remove('pazo-entry-pending');
      root.classList.add('pazo-entry-revealing');
      setTimeout(finish, 550);
    }),
  );
}

export function closeAccountMenu() {
  document.getElementById('accountQuickMenu')?.classList.add('hidden');
  document.getElementById('accountMenuTrigger')?.setAttribute('aria-expanded', 'false');
}
export function toggleAccountMenu() {
  const menu = document.getElementById('accountQuickMenu'),
    trigger = document.getElementById('accountMenuTrigger');
  if (!menu.classList.contains('hidden')) {
    closeAccountMenu();
    return;
  }
  closeHeaderPopover();
  updateAccountThemeLabel();
  const rect = trigger.getBoundingClientRect();
  menu.classList.remove('hidden');
  const top = rect.bottom + 8;
  menu.style.maxHeight = Math.max(0, innerHeight - top - 8) + 'px';
  menu.style.right = Math.max(8, innerWidth - rect.right) + 'px';
  menu.style.top = top + 'px';
  trigger.setAttribute('aria-expanded', 'true');
  menu.querySelector('button').focus({ preventScroll: true });
}
export function accountMenuNavigate(tab, plan = false) {
  selectNavigationTab(tab);
  if (plan) document.getElementById('plano').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
document.addEventListener('click', (event) => {
  if (!event.target.closest('#accountQuickMenu,#accountMenuTrigger')) closeAccountMenu();
});
document.addEventListener('keydown', (event) => {
  const menu = document.getElementById('accountQuickMenu');
  if (!menu || menu.classList.contains('hidden')) return;
  if (event.key === 'Escape') {
    closeAccountMenu();
    document.getElementById('accountMenuTrigger').focus();
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'));
    if (!items.length) return;
    let i =
      document.activeElement instanceof HTMLButtonElement
        ? items.indexOf(document.activeElement)
        : -1;
    i =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[i].focus();
  }
});
window.addEventListener('resize', closeAccountMenu);

document.addEventListener(
  'click',
  (event: MouseEvent) => {
    const summary = event.target?.closest?.('details:not([data-collapsible]) > summary');
    if (summary?.closest('.pazo-dashboard, .pazo-view-content, main')) {
      event.preventDefault();
    }
  },
  true,
);

document.addEventListener(
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key === ' ' || event.key === 'Enter') {
      const summary = event.target?.closest?.('details:not([data-collapsible]) > summary');
      if (summary?.closest('.pazo-dashboard, .pazo-view-content, main')) {
        event.preventDefault();
      }
    }
  },
  true,
);

document.addEventListener(
  'toggle',
  (event: Event) => {
    const details = event.target instanceof HTMLDetailsElement ? event.target : null;
    if (
      details?.matches('details:not([data-collapsible])') &&
      details.closest('.pazo-dashboard, .pazo-view-content, main')
    ) {
      if (!details.open) details.open = true;
    }
  },
  true,
);

let openHeaderPopover: Element | null = null;

export function closeHeaderPopover(restoreFocus = false) {
  if (!openHeaderPopover) return;
  const trigger = openHeaderPopover;
  openHeaderPopover = null;
  document.getElementById(trigger.getAttribute('aria-controls')).hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) trigger.focus();
}

for (const trigger of document.querySelectorAll('[data-header-popover]')) {
  trigger.addEventListener('click', () => {
    const wasOpen = openHeaderPopover === trigger;
    closeHeaderPopover();
    if (wasOpen) return;
    closeAccountMenu();
    closeVerticalMenu();
    document.getElementById(trigger.getAttribute('aria-controls')).hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    openHeaderPopover = trigger;
  });
}

document.addEventListener('click', (event) => {
  if (!openHeaderPopover || !(event.target instanceof Node)) return;
  const panel = document.getElementById(openHeaderPopover.getAttribute('aria-controls'));
  if (!openHeaderPopover.contains(event.target) && !panel.contains(event.target))
    closeHeaderPopover();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeHeaderPopover(true);
});

const connectionRows = document.querySelectorAll('[data-connection-channel]');
for (const row of connectionRows) {
  row.addEventListener('click', () => {
    closeHeaderPopover(true);
    const ch = row.dataset.connectionChannel;
    if (ch === 'whatsapp' || ch === 'instagram') {
      selectNavigationTab(window.pazoData.navigation.connectionTab(ch));
    }
  });
}

export function syncConnectionStatus(hasWorkspace: boolean, canManage: boolean, failed = false) {
  const neutral = document.getElementById('connectionStatusNeutral');
  const message = document.getElementById('connectionStatusMessage');
  const channels = document.getElementById('connectionStatusChannels');
  if (!neutral || !message || !channels) return;

  const status = hasWorkspace ? window.currentAccess?.channels : null;
  neutral.hidden = hasWorkspace;
  channels.hidden = !status;
  message.hidden = Boolean(status);
  message.textContent = !hasWorkspace
    ? 'Selecione um workspace para ver as conexões.'
    : failed
      ? 'Não foi possível verificar as conexões.'
      : 'Verificando conexões…';
  for (const row of connectionRows) {
    row.disabled = !canManage;
    const connected = status?.[row.dataset.connectionChannel]?.connected;
    const state = row.querySelector<HTMLElement>('.pazo-connection-state');
    const next =
      connected === true ? 'connected' : connected === false ? 'disconnected' : 'unknown';
    if (state && state.dataset.state !== next) {
      state.dataset.state = next;
      const name = next === 'connected' ? 'check' : next === 'disconnected' ? 'close' : 'minus';
      renderHtml(state, raw(icon(name)));
    }
    row.querySelector('[data-connection-label]').textContent =
      connected === true
        ? 'Conectado'
        : connected === false
          ? 'Desconectado'
          : 'Status indisponível';
  }
}
