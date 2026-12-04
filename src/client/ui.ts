import { confirmAction, runConfirmedAction } from './confirmation-ui';
import {
  formError,
  initFormEvents,
  refreshForms,
  showFieldErrors,
  validateField,
  validateForm,
} from './form-ui';
import { appendHtml, raw } from './html';

/* Shared controls. Native fields retain form values, validation and existing change handlers. */
(() => {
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
    serial = 0;
  let helpCloseTimer: number | undefined;
  const chevron =
    '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 8 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const calendarIcon =
    '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="13" height="12" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M6.5 3v3m7-3v3m-10 3h13" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const clockIcon =
    '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M10 6v4l2.5 1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const button = (
    text: string | number,
    className?: string,
    action?: (event: MouseEvent) => void,
  ): HTMLButtonElement => {
    const element = node('button', className, String(text));
    element.type = 'button';
    if (action) element.addEventListener('click', action);
    return element;
  };

  const two = (value: number | string) => String(value).padStart(2, '0');
  const today = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const dayValue = (date: Date) =>
    date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());
  const fromDay = (value: string) => {
    const parts = value.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2], 12);
  };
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
        .querySelectorAll('input,select,textarea,button,.pazo-control,.pazo-field-error,small')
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
    if (!trigger.isConnected || trigger.disabled || !trigger.getClientRects().length) {
      close();
      return;
    }
    const rect = trigger.getBoundingClientRect();
    let preferredWidth = Math.max(rect.width, 200);
    if (popup.classList.contains('pazo-picker')) preferredWidth = 306;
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
    // Aberta a partir de uma tela nova, a janela segue a identidade nova (src/styles/tailwind.css).
    if (trigger.closest('.pz-root')) popup.classList.add('pz-popover');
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
    options[index].focus();
  }

  function openSelect(input: HTMLSelectElement, trigger: HTMLButtonElement, query = '') {
    if (input.disabled) return;
    const popup = node('div', 'pazo-popover');
    const list = node('div', 'pazo-option-list');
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
          const divider = node('hr', 'pazo-option-divider');
          divider.setAttribute('role', 'presentation');
          list.append(divider);
        }
        const item = button('', 'pazo-option', () => commit(input, option.value));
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
      if (!count) list.append(node('p', 'pazo-empty-options', 'Nenhuma opção encontrada.'));
      position();
    }

    if (searchable) {
      search = node('input', 'pazo-popover-search');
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

  function openCalendar(input: HTMLInputElement, trigger: HTMLButtonElement) {
    if (input.disabled) return;
    const selected = input.value || today();
    let focusDay = selected;
    let month = fromDay(selected);
    month.setDate(1);
    const popup = node('div', 'pazo-popover pazo-picker');
    function allowed(value: string) {
      return (!input.min || value >= input.min) && (!input.max || value <= input.max);
    }

    function render(focus = false) {
      popup.replaceChildren();
      const head = node('div', 'pazo-picker-head');
      head.append(
        node(
          'span',
          'pazo-picker-title',
          month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }),
        ),
      );
      const nav = node('div', 'pazo-picker-nav');
      const monthSteps: Array<[number, string, string]> = [
        [-1, '‹', 'Mês anterior'],
        [1, '›', 'Próximo mês'],
      ];
      for (const [step, text, label] of monthSteps) {
        const control = button(text, '', () => {
          month.setMonth(month.getMonth() + step);
          focusDay = dayValue(month);
          render();
        });
        control.setAttribute('aria-label', label);
        nav.append(control);
      }
      head.append(nav);
      popup.append(head);
      const grid = node('div', 'pazo-calendar-grid');
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', 'Dias do mês');
      for (const day of ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'])
        grid.append(node('span', 'pazo-weekday', day));
      for (let index = 0; index < month.getDay(); index++) grid.append(node('span'));
      const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      for (let day = 1; day <= last; day++) {
        const date = new Date(month.getFullYear(), month.getMonth(), day, 12);
        const value = dayValue(date);
        const control = button(day, 'pazo-day', () => commit(input, value));
        control.dataset.date = value;
        control.dataset.today = String(value === today());
        control.tabIndex = value === focusDay ? 0 : -1;
        control.setAttribute(
          'aria-label',
          date.toLocaleDateString('pt-BR', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }),
        );
        control.setAttribute('aria-pressed', String(value === input.value));
        control.disabled = !allowed(value);
        control.addEventListener('keydown', (event) => {
          const offsetMap: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -7,
            ArrowDown: 7,
          };
          const offset = offsetMap[event.key];
          if (event.key === 'PageUp' || event.key === 'PageDown') {
            event.preventDefault();
            month.setMonth(month.getMonth() + (event.key === 'PageUp' ? -1 : 1));
            focusDay = dayValue(month);
            render(true);
            return;
          }
          if (offset === undefined) return;
          event.preventDefault();
          const next = fromDay(value);
          next.setDate(next.getDate() + offset);
          focusDay = dayValue(next);
          month = new Date(next.getFullYear(), next.getMonth(), 1, 12);
          render(true);
        });
        grid.append(control);
      }
      popup.append(grid);
      const footer = node('div', 'pazo-picker-footer');
      const todayButton = button('Hoje', 'pazo-text-button', () => commit(input, today()));
      todayButton.disabled = !allowed(today());
      footer.append(todayButton);
      if (!input.required)
        footer.append(button('Limpar', 'pazo-text-button', () => commit(input, '')));
      popup.append(footer);
      position();
      if (focus)
        (
          grid.querySelector<HTMLElement>('[data-date="' + focusDay + '"]:not(:disabled)') ||
          grid.querySelector<HTMLElement>('button:not(:disabled)')
        )?.focus();
    }
    mount(trigger, popup, 'dialog', 'Escolher data');
    render(true);
  }

  function openTime(input: HTMLInputElement, trigger: HTMLButtonElement) {
    if (input.disabled) return;
    const [initialHour, initialMinute] = (input.value || '09:00').split(':').map(Number);
    let hour = initialHour,
      minute = initialMinute;
    const popup = node('div', 'pazo-popover pazo-picker');
    const head = node('div', 'pazo-picker-head');
    const exact = node('input', 'pazo-time-exact');
    exact.type = 'text';
    exact.inputMode = 'numeric';
    exact.maxLength = 5;
    exact.setAttribute('aria-label', 'Horário no formato horas e minutos');
    head.append(node('span', 'pazo-picker-title', 'Escolher horário'), exact);
    popup.append(head);
    const columns = node('div', 'pazo-time-columns');
    const lists: HTMLDivElement[] = [];

    function sync() {
      exact.value = two(hour) + ':' + two(minute);
      for (let column = 0; column < lists.length; column++) {
        for (const item of Array.from(
          lists[column].querySelectorAll<HTMLButtonElement>('button'),
        )) {
          item.setAttribute(
            'aria-pressed',
            String(Number(item.dataset.value) === (column ? minute : hour)),
          );
        }
      }
    }

    const timeColumns: Array<[string, number]> = [
      ['Hora', 24],
      ['Minuto', 60],
    ];
    for (const [title, limit] of timeColumns) {
      const column = node('div');
      column.append(node('p', 'pazo-time-column-title', title));
      const list = node('div', 'pazo-time-list');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', title);
      for (let value = 0; value < limit; value++) {
        const item = button(two(value), 'pazo-time-option', () => {
          if (limit === 24) hour = value;
          else minute = value;
          sync();
        });
        item.dataset.value = String(value);
        item.setAttribute('aria-label', value + (limit === 24 ? ' horas' : ' minutos'));
        list.append(item);
      }
      list.addEventListener('keydown', (event) => optionKeys(event, list));
      lists.push(list);
      column.append(list);
      columns.append(column);
    }
    popup.append(columns);
    const error = node('p', 'pazo-error');
    error.setAttribute('aria-live', 'polite');
    popup.append(error);

    function apply() {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(exact.value)) {
        error.textContent = 'Use um horário entre 00:00 e 23:59.';
        exact.focus();
        return;
      }
      if ((input.min && exact.value < input.min) || (input.max && exact.value > input.max)) {
        error.textContent = 'Escolha um horário dentro do período disponível.';
        return;
      }
      commit(input, exact.value);
    }

    exact.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        apply();
      }
    });
    const footer = node('div', 'pazo-picker-footer');
    footer.append(
      !input.required
        ? button('Limpar', 'pazo-text-button', () => commit(input, ''))
        : node('span'),
    );
    footer.append(button('Usar horário', 'pazo-primary', apply));
    popup.append(footer);
    mount(trigger, popup, 'dialog', 'Escolher horário');
    sync();
    for (const list of lists)
      list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
    exact.focus();
    exact.select();
  }

  function upgrade(input: ManagedControlInput) {
    if (controls.has(input) || input.multiple || input.hasAttribute('data-native')) return;
    const kind = input instanceof HTMLSelectElement ? 'select' : input.type;
    const label = labelFor(input),
      wrapper = node('span', 'pazo-control');
    wrapper.dataset.for = input.id || '';
    const trigger = button('', 'pazo-control-trigger');
    const text = node('span');
    trigger.append(text);
    appendHtml(
      trigger,
      raw(kind === 'date' ? calendarIcon : kind === 'time' ? clockIcon : chevron),
    );
    trigger.setAttribute('aria-label', label);
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    input.parentNode?.insertBefore(wrapper, input);
    wrapper.append(input, trigger);
    input.classList.add('pazo-native-control');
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
      else if (kind === 'date') openCalendar(input, trigger);
      else openTime(input, trigger);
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
    if (trigger.dataset.empty !== String(!input.value))
      trigger.dataset.empty = String(!input.value);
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
    if (!refreshQueued) {
      refreshQueued = true;
      requestAnimationFrame(refresh);
    }
  }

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
    mount(help, node('div', 'pazo-popover pazo-help-content', help.dataset.pazoHelp), 'tooltip');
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

  function init() {
    refresh();
    new MutationObserver(queueRefresh).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'selected', 'hidden', 'min', 'max'],
    });
  }

  initFormEvents();
  window.pazoUI = {
    refresh: queueRefresh,
    close,
    today,
    confirmAction,
    runConfirmedAction,
    validateField,
    validateForm,
    showFieldErrors,
    formError,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
