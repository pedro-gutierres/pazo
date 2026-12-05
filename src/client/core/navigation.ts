import { sidebarCollapsed, sidebarMobileOpen } from './state';
import { closeWorkspaceDropdown, closeCreateWorkspaceModal } from './workspaces';
import { closeAccountMenu } from './header-state';

let sidebar: HTMLElement | undefined;
let mobileTrigger: HTMLButtonElement | undefined;
const desktopSidebar = window.matchMedia('(min-width:861px)');
const sidebarModeStorageKey = 'pazo_sidebar_mode';
function setSidebarMode(collapsed: boolean) {
  document.body.classList.toggle('pz-sidebar-collapsed', collapsed);
  sidebar?.classList.remove('pz-sidebar-peek');
  sidebarCollapsed.value = collapsed;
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

window.addEventListener('pageshow', (event) => {
  if (event.persisted) restoreSidebarMode();
});

function isDynamicSidebarEnabled() {
  return desktopSidebar.matches && document.body.classList.contains('pz-sidebar-collapsed');
}
// Um só destaque desliza até o item sob o mouse, movido por uma mola: acelera e freia
// suavemente e, se o alvo mudar no meio do caminho, segue sem tranco.
const NAV_HOVER_STIFFNESS = 170;
const NAV_HOVER_DAMPING = 26;
const NAV_HOVER_HIDE_DELAY_MS = 180;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function setupNavHoverIndicator(root: HTMLElement, indicator: HTMLSpanElement, nav: HTMLElement) {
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
  nav.addEventListener('scroll', hide, { passive: true });
}
export function bindSidebarNavigation(
  root: HTMLElement,
  indicator: HTMLSpanElement,
  nav: HTMLElement,
  trigger: HTMLButtonElement,
) {
  sidebar = root;
  mobileTrigger = trigger;
  restoreSidebarMode();
  root.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse' || !isDynamicSidebarEnabled()) return;
    const expanded = !(
      event.target instanceof Element && event.target.closest('#sidebarCollapseTrigger')
    );
    if (!expanded) closeWorkspaceDropdown();
    root.classList.toggle('pz-sidebar-peek', expanded);
  });
  root.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'mouse') return;
    if (isDynamicSidebarEnabled()) closeWorkspaceDropdown();
    root.classList.remove('pz-sidebar-peek');
  });
  setupNavHoverIndicator(root, indicator, nav);
}

export function toggleVerticalMenu(event: Event) {
  event.stopPropagation();
  const open = document.body.classList.toggle('pz-nav-open');
  sidebarMobileOpen.value = open;
}
export function closeVerticalMenu() {
  document.body.classList.remove('pz-nav-open');
  sidebarMobileOpen.value = false;
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (document.body.classList.contains('pz-nav-open')) {
      closeVerticalMenu();
      mobileTrigger?.focus();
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
