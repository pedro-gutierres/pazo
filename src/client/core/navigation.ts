import { connectionTab } from '../../shared/dashboard-navigation';
import { currentAccess } from './state';
import { icon } from '../../shared/icons';
import { raw, renderHtml } from '../html';
import { closeWorkspaceDropdown, closeCreateWorkspaceModal } from './workspaces';
import { updateAccountThemeLabel } from './theme';
import { selectNavigationTab } from './router';

const sidebar = document.getElementById('verticalMenuContainer');
const desktopSidebar = window.matchMedia('(min-width:861px)');
const sidebarModeStorageKey = 'pazo_sidebar_mode';
function setSidebarMode(collapsed: boolean) {
  document.body.classList.toggle('pz-sidebar-collapsed', collapsed);
  sidebar?.classList.remove('pz-sidebar-peek');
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
  let collapsed = document.body.classList.contains('pz-sidebar-collapsed');
  try {
    collapsed = localStorage.getItem(sidebarModeStorageKey) === 'dynamic';
  } catch {}
  setSidebarMode(collapsed);
}

export function toggleSidebarCollapse() {
  const collapsed = !document.body.classList.contains('pz-sidebar-collapsed');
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
  return desktopSidebar.matches && document.body.classList.contains('pz-sidebar-collapsed');
}
sidebar?.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'mouse' && isDynamicSidebarEnabled()) {
    const expanded = !(
      event.target instanceof Element && event.target.closest('#sidebarCollapseTrigger')
    );
    if (!expanded) closeWorkspaceDropdown();
    sidebar.classList.toggle('pz-sidebar-peek', expanded);
  }
});
sidebar?.addEventListener('pointerleave', (event) => {
  if (event.pointerType !== 'mouse') return;
  if (isDynamicSidebarEnabled()) closeWorkspaceDropdown();
  sidebar.classList.remove('pz-sidebar-peek');
});
// Um só destaque desliza até o item sob o mouse, movido por uma mola: acelera e freia
// suavemente e, se o alvo mudar no meio do caminho, segue sem tranco.
const NAV_HOVER_STIFFNESS = 170;
const NAV_HOVER_DAMPING = 26;
const NAV_HOVER_HIDE_DELAY_MS = 180;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function setupNavHoverIndicator(root: HTMLElement) {
  const indicator = document.createElement('span');
  indicator.className = 'pz-nav-hover';
  indicator.setAttribute('aria-hidden', 'true');
  root.prepend(indicator);

  // A largura acompanha o menu pelo CSS; a mola move só o eixo vertical, via transform,
  // para não forçar layout a cada quadro.
  let y = 0;
  let velocity = 0;
  let targetY = 0;
  let height = 0;
  let current: HTMLElement | null = null;
  let frame = 0;
  let lastTime = 0;
  let hideTimer = 0;

  const render = () => {
    indicator.style.transform = `translateY(${y}px)`;
  };
  const measure = (item: HTMLElement) => {
    const box = root.getBoundingClientRect();
    const rect = item.getBoundingClientRect();
    targetY = rect.top - box.top + root.scrollTop;
    if (rect.height !== height) {
      height = rect.height;
      indicator.style.height = `${height}px`;
    }
  };
  const snap = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    y = targetY;
    velocity = 0;
    render();
  };
  const step = (time: number) => {
    // Passos curtos e limitados mantêm a mola estável mesmo após uma aba em segundo plano.
    const dt = Math.min((time - lastTime) / 1000, 1 / 30);
    lastTime = time;
    velocity += (NAV_HOVER_STIFFNESS * (targetY - y) - NAV_HOVER_DAMPING * velocity) * dt;
    y += velocity * dt;
    if (Math.abs(targetY - y) < 0.1 && Math.abs(velocity) < 0.1) {
      snap();
      return;
    }
    render();
    frame = requestAnimationFrame(step);
  };
  const animate = () => {
    if (reducedMotion.matches) {
      snap();
      return;
    }
    if (!frame) {
      lastTime = performance.now();
      frame = requestAnimationFrame(step);
    }
  };

  const show = (item: HTMLElement) => {
    clearTimeout(hideTimer);
    measure(item);
    if (indicator.hasAttribute('data-visible')) {
      animate();
    } else {
      // Surge no lugar certo, sem deslizar a partir do último item visitado.
      snap();
      indicator.setAttribute('data-visible', '');
    }
    current = item;
  };
  const hide = () => {
    clearTimeout(hideTimer);
    indicator.removeAttribute('data-visible');
    current = null;
  };

  root.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse') return;
    const item = (event.target as Element).closest<HTMLElement>('.pz-nav-item');
    if (item && root.contains(item)) {
      if (item !== current) show(item);
      else clearTimeout(hideTimer);
    } else if (current) {
      // O vão entre dois itens não apaga o destaque; só some se o mouse ficar fora deles.
      clearTimeout(hideTimer);
      hideTimer = window.setTimeout(hide, NAV_HOVER_HIDE_DELAY_MS);
    }
  });
  root.addEventListener('pointerleave', hide);
  document
    .getElementById('verticalMenuDropdown')
    ?.addEventListener('scroll', hide, { passive: true });
}
if (sidebar) setupNavHoverIndicator(sidebar);

export function toggleVerticalMenu(event: Event) {
  event.stopPropagation();
  const open = document.body.classList.toggle('pz-nav-open');
  document.getElementById('verticalMenuTrigger')?.setAttribute('aria-expanded', String(open));
}
export function closeVerticalMenu() {
  document.body.classList.remove('pz-nav-open');
  document.getElementById('verticalMenuTrigger')?.setAttribute('aria-expanded', 'false');
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (document.body.classList.contains('pz-nav-open')) {
      closeVerticalMenu();
      document.getElementById('verticalMenuTrigger')?.focus();
    }
    closeWorkspaceDropdown();
    closeCreateWorkspaceModal();
  }
});

export function revealAccountEntry() {
  const root = document.documentElement;
  const finish = () => {
    root.classList.remove('pz-entry-pending', 'pz-entry-revealing');
    try {
      sessionStorage.removeItem('pazo_entry_reveal');
    } catch {}
  };
  if (
    !root.classList.contains('pz-entry-pending') ||
    (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    finish();
    return;
  }
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      root.classList.remove('pz-entry-pending');
      root.classList.add('pz-entry-revealing');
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
  if (!menu || !trigger) return;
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
  const firstButton = menu.querySelector('button');
  if (firstButton instanceof HTMLElement) firstButton.focus({ preventScroll: true });
}
export function accountMenuNavigate(tab: string, plan = false) {
  selectNavigationTab(tab);
  if (plan)
    document.getElementById('plano')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
document.addEventListener('click', (event) => {
  if (
    !(event.target instanceof Element) ||
    !event.target.closest('#accountQuickMenu,#accountMenuTrigger')
  )
    closeAccountMenu();
});
document.addEventListener('keydown', (event) => {
  const menu = document.getElementById('accountQuickMenu');
  if (!menu || menu.classList.contains('hidden')) return;
  if (event.key === 'Escape') {
    closeAccountMenu();
    document.getElementById('accountMenuTrigger')?.focus();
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
    items[i]?.focus();
  }
});
window.addEventListener('resize', closeAccountMenu);

document.addEventListener(
  'click',
  (event: MouseEvent) => {
    const summary =
      event.target instanceof Element
        ? event.target.closest('details:not([data-collapsible]) > summary')
        : null;
    if (summary?.closest('.pz-dashboard, .pz-view-content, main')) {
      event.preventDefault();
    }
  },
  true,
);

document.addEventListener(
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key === ' ' || event.key === 'Enter') {
      const summary =
        event.target instanceof Element
          ? event.target.closest('details:not([data-collapsible]) > summary')
          : null;
      if (summary?.closest('.pz-dashboard, .pz-view-content, main')) {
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
      details.closest('.pz-dashboard, .pz-view-content, main')
    ) {
      if (!details.open) details.open = true;
    }
  },
  true,
);

let openHeaderPopover: HTMLElement | null = null;

export function closeHeaderPopover(restoreFocus = false) {
  if (!openHeaderPopover) return;
  const trigger = openHeaderPopover;
  openHeaderPopover = null;
  const panelId = trigger.getAttribute('aria-controls');
  const panel = panelId ? document.getElementById(panelId) : null;
  if (panel) panel.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) trigger.focus();
}

for (const trigger of document.querySelectorAll('[data-header-popover]')) {
  if (!(trigger instanceof HTMLElement)) continue;
  trigger.addEventListener('click', () => {
    const wasOpen = openHeaderPopover === trigger;
    closeHeaderPopover();
    if (wasOpen) return;
    closeAccountMenu();
    closeVerticalMenu();
    const panelId = trigger.getAttribute('aria-controls');
    const panel = panelId ? document.getElementById(panelId) : null;
    if (panel) panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    openHeaderPopover = trigger;
  });
}

document.addEventListener('click', (event) => {
  if (!openHeaderPopover || !(event.target instanceof Node)) return;
  const panelId = openHeaderPopover.getAttribute('aria-controls');
  const panel = panelId ? document.getElementById(panelId) : null;
  if (!openHeaderPopover.contains(event.target) && !panel?.contains(event.target))
    closeHeaderPopover();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeHeaderPopover(true);
});

const connectionRows = Array.from(document.querySelectorAll('[data-connection-channel]')).filter(
  (row): row is HTMLButtonElement => row instanceof HTMLButtonElement,
);
for (const row of connectionRows) {
  row.addEventListener('click', () => {
    closeHeaderPopover(true);
    const ch = row.dataset.connectionChannel;
    if (ch === 'whatsapp' || ch === 'instagram') {
      selectNavigationTab(connectionTab(ch));
    }
  });
}

export function syncConnectionStatus(hasWorkspace: boolean, canManage: boolean, failed = false) {
  const neutral = document.getElementById('connectionStatusNeutral');
  const message = document.getElementById('connectionStatusMessage');
  const channels = document.getElementById('connectionStatusChannels');
  if (!neutral || !message || !channels) return;

  const status = hasWorkspace ? currentAccess.value?.channels : null;
  neutral.hidden = hasWorkspace;
  channels.hidden = !status;
  message.hidden = Boolean(status);
  message.textContent = !hasWorkspace
    ? 'Selecione um negócio para ver as conexões.'
    : failed
      ? 'Não foi possível verificar as conexões.'
      : 'Verificando conexões…';
  for (const row of connectionRows) {
    row.disabled = !canManage;
    const channel = row.dataset.connectionChannel;
    const connected =
      channel === 'whatsapp' || channel === 'instagram' ? status?.[channel]?.connected : undefined;
    const state = row.querySelector<HTMLElement>('.pz-connection-state');
    const next =
      connected === true ? 'connected' : connected === false ? 'disconnected' : 'unknown';
    if (state && state.dataset.state !== next) {
      state.dataset.state = next;
      const name = next === 'connected' ? 'check' : next === 'disconnected' ? 'close' : 'minus';
      renderHtml(state, raw(icon(name)));
    }
    const label = row.querySelector('[data-connection-label]');
    if (label)
      label.textContent =
        connected === true
          ? 'Conectado'
          : connected === false
            ? 'Desconectado'
            : 'Status indisponível';
  }
}
