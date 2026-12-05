import { button, node } from './ui-elements';
import { fromDay, openCalendar, openTime, today } from './ui-pickers';
import { initFormEvents, refreshForms } from './form-ui';
import { appendHtml, raw } from './html';

/* Shared controls. Native fields retain form values, validation and existing change handlers. */

type ManagedControlInput = HTMLSelectElement | HTMLInputElement;

interface CustomControl {
  input: ManagedControlInput;
  wrapper: HTMLSpanElement;
  trigger: HTMLButtonElement;
  text: HTMLSpanElement;
  kind: string;
  label: string;
}

interface ActivePopup {
  trigger: HTMLElement;
  popup: HTMLDivElement;
  hoverHelp?: boolean;
}

const controls = new Map<ManagedControlInput, CustomControl>();
let active: ActivePopup | null = null,
  refreshQueued = false,
  started = false,
  serial = 0;
let helpCloseTimer: number | undefined;
const chevron =
  '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 8 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const calendarIcon =
  '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="13" height="12" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M6.5 3v3m7-3v3m-10 3h13" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const clockIcon =
  '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M10 6v4l2.5 1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

const normalize = (text: string) =>
  String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

function labelFor(input: ManagedControlInput): string {
  if (controls.has(input)) return controls.get(input)!.label;
  if (input.getAttribute('aria-label')) return input.getAttribute('aria-label')!;
  const label = input.labels?.[0] || input.parentElement?.querySelector('label');
  if (label) {
    const copy = label.cloneNode(true) as HTMLElement;
    copy
      .querySelectorAll('input,select,textarea,button,.pz-control,.pz-field-error,small')
      .forEach((element) => {
        element.remove();
      });
    const text = copy.textContent?.replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return input.getAttribute('data-label') || input.title || 'Selecionar opção';
}

function close(restoreFocus = false) {
  if (!active) return;
  window.clearTimeout(helpCloseTimer);
  const current = active;
  active = null;
  current.popup.remove();
  current.trigger.setAttribute('aria-expanded', 'false');
  current.trigger.removeAttribute('aria-controls');
  if (current.trigger.getAttribute('aria-describedby') === current.popup.id)
    current.trigger.removeAttribute('aria-describedby');
  if (restoreFocus && current.trigger.isConnected) current.trigger.focus();
}

function position() {
  if (!active) return;
  const { trigger, popup } = active;
  if (
    !trigger.isConnected ||
    (trigger instanceof HTMLButtonElement && trigger.disabled) ||
    !trigger.getClientRects().length
  ) {
    close();
    return;
  }
  const rect = trigger.getBoundingClientRect();
  let preferredWidth = Math.max(rect.width, 200);
  if (popup.classList.contains('pz-picker')) preferredWidth = 306;
  if (trigger.hasAttribute('data-pazo-help-hover')) preferredWidth = 310;
  const width = Math.min(preferredWidth, window.innerWidth - 24);
  popup.style.width = width + 'px';
  const height = popup.offsetHeight;
  const below = rect.bottom + 7;
  const top =
    below + height <= window.innerHeight - 12 ? below : Math.max(12, rect.top - height - 7);
  popup.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) + 'px';
  popup.style.top = top + 'px';
  popup.style.maxHeight = Math.max(140, window.innerHeight - 24) + 'px';
}

function mount(trigger: HTMLElement, popup: HTMLDivElement, role: string, label?: string) {
  close();
  popup.id = 'pazo-popup-' + ++serial;
  popup.setAttribute('role', role);
  if (label) popup.setAttribute('aria-label', label);
  trigger.setAttribute('aria-expanded', 'true');
  trigger.setAttribute('aria-controls', popup.id);
  if (role === 'tooltip') trigger.setAttribute('aria-describedby', popup.id);
  // Dentro de um modal aberto, a janela fica no próprio modal (o resto da página fica inerte)
  // e sobe para a camada do topo, acima do modal e de qualquer cartão com `overflow`.
  (trigger.closest('dialog[open]') ?? document.body).append(popup);
  if (typeof popup.showPopover === 'function') {
    popup.popover = 'manual';
    popup.showPopover();
  }
  active = { trigger, popup };
  refreshForms(popup);
  position();
  return popup;
}

function commit(input: ManagedControlInput, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  refresh();
  close(true);
}

function optionKeys(event: KeyboardEvent, container: HTMLElement) {
  const options = Array.from(
    container.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
  );
  if (!options.length) return;
  let index =
    document.activeElement instanceof HTMLButtonElement
      ? options.indexOf(document.activeElement)
      : -1;
  if (event.key === 'ArrowDown') index = Math.min(index + 1, options.length - 1);
  else if (event.key === 'ArrowUp') index = Math.max(index - 1, 0);
  else if (event.key === 'Home') index = 0;
  else if (event.key === 'End') index = options.length - 1;
  else return;
  event.preventDefault();
  options[index]?.focus();
}

function openSelect(input: HTMLSelectElement, trigger: HTMLButtonElement, query = '') {
  if (input.disabled) return;
  const popup = node('div', 'pz-popover');
  const list = node('div', 'pz-option-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', labelFor(input));
  const searchable = input.options.length > 7;
  let search: HTMLInputElement | undefined;

  function render() {
    list.replaceChildren();
    let count = 0;
    for (const option of Array.from(input.options)) {
      if (
        option.hidden ||
        !normalize(option.textContent || '').includes(normalize(search ? search.value : query))
      )
        continue;
      if (option.hasAttribute('data-divider-before') && list.children.length) {
        const divider = node('hr', 'pz-option-divider');
        divider.setAttribute('role', 'presentation');
        list.append(divider);
      }
      const item = button('', 'pz-option', () => commit(input, option.value));
      item.append(
        node('span', '', option.textContent || ''),
        node('span', '', option.selected ? '✓' : ''),
      );
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      const parentOptGroup =
        option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null;
      item.disabled = option.disabled || parentOptGroup?.disabled === true;
      list.append(item);
      count++;
    }
    if (!count) list.append(node('p', 'pz-empty-options', 'Nenhuma opção encontrada.'));
    position();
  }

  if (searchable) {
    search = node('input', 'pz-popover-search');
    search.type = 'search';
    search.placeholder = 'Buscar opção';
    search.setAttribute('aria-label', 'Buscar opção');
    search.value = query;
    search.addEventListener('input', render);
    search.addEventListener('keydown', (event) => optionKeys(event, list));
    popup.append(search);
  }
  popup.append(list);
  list.addEventListener('keydown', (event) => optionKeys(event, list));
  mount(trigger, popup, 'dialog', labelFor(input));
  render();
  if (search) search.focus();
  else
    (
      list.querySelector<HTMLElement>('[aria-selected=true]') ||
      list.querySelector<HTMLElement>('button:not(:disabled)')
    )?.focus();
  list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
}

const pickerOverlay = { mount, position, commit, optionKeys };

function upgrade(input: ManagedControlInput) {
  if (controls.has(input) || input.multiple || input.hasAttribute('data-native')) return;
  const kind = input instanceof HTMLSelectElement ? 'select' : input.type;
  const label = labelFor(input),
    wrapper = node('span', 'pz-control');
  wrapper.dataset.for = input.id || '';
  const trigger = button('', 'pz-control-trigger');
  const text = node('span');
  trigger.append(text);
  appendHtml(trigger, raw(kind === 'date' ? calendarIcon : kind === 'time' ? clockIcon : chevron));
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  input.parentNode?.insertBefore(wrapper, input);
  wrapper.append(input, trigger);
  input.classList.add('pz-native-control');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  const control: CustomControl = { input, wrapper, trigger, text, kind, label };
  controls.set(input, control);

  trigger.addEventListener('click', () => {
    if (active?.trigger === trigger) {
      close(true);
      return;
    }
    if (input instanceof HTMLSelectElement) openSelect(input, trigger);
    else if (kind === 'date') openCalendar(input, trigger, pickerOverlay);
    else openTime(input, trigger, pickerOverlay);
  });
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      trigger.click();
    }
  });
  input.addEventListener('change', () => sync(control));
  sync(control);
}

function sync(control: CustomControl) {
  const { input, trigger, text, kind } = control;
  if (trigger.disabled !== input.disabled) trigger.disabled = input.disabled;
  let value = '';
  if (input instanceof HTMLSelectElement)
    value = input.selectedOptions[0]?.textContent || 'Selecione';
  else if (kind === 'date')
    value = input.value
      ? fromDay(input.value)
          .toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
          .replaceAll('.', '')
      : 'Escolher data';
  else value = input.value || 'Escolher horário';
  if (text.textContent !== value) text.textContent = value;
  if (trigger.dataset.empty !== String(!input.value)) trigger.dataset.empty = String(!input.value);
  const name = labelFor(input);
  const accessible = name + ': ' + value;
  if (trigger.getAttribute('aria-label') !== accessible)
    trigger.setAttribute('aria-label', accessible);
}

function refresh() {
  refreshQueued = false;
  // Seletores das telas novas (components/select.tsx) releem o texto das opções.
  for (const select of Array.from(document.querySelectorAll('[data-pz-select] select')))
    select.dispatchEvent(new Event('pz-select-sync'));
  document
    .querySelectorAll<ManagedControlInput>('select,input[type=date],input[type=time]')
    .forEach((el) => {
      upgrade(el);
    });
  for (const [input, control] of controls) {
    if (!input.isConnected) controls.delete(input);
    else sync(control);
  }
  refreshForms();
  if (active) position();
}

function queueRefresh() {
  // Fora do navegador (componentes em teste) o módulo não é iniciado; o `init` atualiza tudo.
  if (!started) return;
  if (!refreshQueued) {
    refreshQueued = true;
    requestAnimationFrame(refresh);
  }
}

/** Ouvintes globais dos controles e da ajuda; ligados uma vez, só no navegador. */
function bindDocumentEvents() {
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Node | null;
    if (active && !active.popup.contains(target) && !active.trigger.contains(target)) close();
  });
  document.addEventListener('focusin', (event) => {
    const target = event.target as Node | null;
    if (active && !active.popup.contains(target) && !active.trigger.contains(target)) close();
  });
  document.addEventListener('keydown', (event) => {
    const target = event.target as Node | null;
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      close(!active.hoverHelp);
    } else if (event.key === 'Tab' && active && !active.popup.contains(target)) close();
  });

  function openHelp(help: HTMLElement, hoverHelp = false) {
    mount(help, node('div', 'pz-popover pz-help-content', help.dataset.pazoHelp), 'tooltip');
    if (active) active.hoverHelp = hoverHelp;
  }

  document.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse' || (active && !active.hoverHelp)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (active?.popup.contains(target)) {
      window.clearTimeout(helpCloseTimer);
      return;
    }
    const help = target.closest<HTMLElement>('[data-pazo-help][data-pazo-help-hover]');
    if (!help || help.contains(event.relatedTarget as Node | null)) return;
    window.clearTimeout(helpCloseTimer);
    if (active?.trigger !== help) openHelp(help, true);
  });
  document.addEventListener('pointerout', (event) => {
    if (event.pointerType !== 'mouse' || !active?.hoverHelp) return;
    const { trigger, popup } = active;
    const target = event.target as Node | null;
    const related = event.relatedTarget as Node | null;
    if (!trigger.contains(target) && !popup.contains(target)) return;
    if (trigger.contains(related) || popup.contains(related)) return;
    window.clearTimeout(helpCloseTimer);
    helpCloseTimer = window.setTimeout(() => close(), 200);
  });
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const help = target?.closest<HTMLElement>('[data-pazo-help]');
    if (!help) return;
    if (active?.trigger === help) {
      if (active.hoverHelp) {
        window.clearTimeout(helpCloseTimer);
        active.hoverHelp = false;
      } else close(true);
      return;
    }
    openHelp(help);
  });

  window.addEventListener('resize', position);
  document.addEventListener(
    'scroll',
    () => {
      if (active && !active.popup.contains(document.activeElement)) position();
    },
    true,
  );
}

function init() {
  started = true;
  refresh();
  new MutationObserver(queueRefresh).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['disabled', 'selected', 'hidden', 'min', 'max'],
  });
}

if (typeof document !== 'undefined') {
  bindDocumentEvents();
  initFormEvents();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}

export { close, queueRefresh as refresh, today };
