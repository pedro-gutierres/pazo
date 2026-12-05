import { button, node } from './ui-elements';

type PickerOverlay = {
  mount: (trigger: HTMLElement, popup: HTMLDivElement, role: string, label: string) => void;
  position: () => void;
  commit: (input: HTMLInputElement, value: string) => void;
  optionKeys: (event: KeyboardEvent, popup: HTMLElement) => void;
};

const two = (value: number | string) => String(value).padStart(2, '0');
export const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const dayValue = (date: Date) =>
  date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());
export const fromDay = (value: string) => {
  const [year = 1970, month = 1, day = 1] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
};
export function openCalendar(
  input: HTMLInputElement,
  trigger: HTMLButtonElement,
  overlay: PickerOverlay,
) {
  if (input.disabled) return;
  const selected = input.value || today();
  let focusDay = selected;
  let month = fromDay(selected);
  month.setDate(1);
  const popup = node('div', 'pz-popover pz-picker');
  function allowed(value: string) {
    return (!input.min || value >= input.min) && (!input.max || value <= input.max);
  }

  function render(focus = false) {
    popup.replaceChildren();
    const head = node('div', 'pz-picker-head');
    head.append(
      node(
        'span',
        'pz-picker-title',
        month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }),
      ),
    );
    const nav = node('div', 'pz-picker-nav');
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
    const grid = node('div', 'pz-calendar-grid');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Dias do mês');
    for (const day of ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'])
      grid.append(node('span', 'pz-weekday', day));
    for (let index = 0; index < month.getDay(); index++) grid.append(node('span'));
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= last; day++) {
      const date = new Date(month.getFullYear(), month.getMonth(), day, 12);
      const value = dayValue(date);
      const control = button(day, 'pz-day', () => overlay.commit(input, value));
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
    const footer = node('div', 'pz-picker-footer');
    const todayButton = button('Hoje', 'pz-text-button', () => overlay.commit(input, today()));
    todayButton.disabled = !allowed(today());
    footer.append(todayButton);
    if (!input.required)
      footer.append(button('Limpar', 'pz-text-button', () => overlay.commit(input, '')));
    popup.append(footer);
    overlay.position();
    if (focus)
      (
        grid.querySelector<HTMLElement>('[data-date="' + focusDay + '"]:not(:disabled)') ||
        grid.querySelector<HTMLElement>('button:not(:disabled)')
      )?.focus();
  }
  overlay.mount(trigger, popup, 'dialog', 'Escolher data');
  render(true);
}

export function openTime(
  input: HTMLInputElement,
  trigger: HTMLButtonElement,
  overlay: PickerOverlay,
) {
  if (input.disabled) return;
  const [initialHour = 9, initialMinute = 0] = (input.value || '09:00').split(':').map(Number);
  let hour = initialHour,
    minute = initialMinute;
  const popup = node('div', 'pz-popover pz-picker');
  const head = node('div', 'pz-picker-head');
  const exact = node('input', 'pz-time-exact');
  exact.type = 'text';
  exact.inputMode = 'numeric';
  exact.maxLength = 5;
  exact.setAttribute('aria-label', 'Horário no formato horas e minutos');
  head.append(node('span', 'pz-picker-title', 'Escolher horário'), exact);
  popup.append(head);
  const columns = node('div', 'pz-time-columns');
  const lists: HTMLDivElement[] = [];

  function sync() {
    exact.value = two(hour) + ':' + two(minute);
    for (const [column, list] of lists.entries()) {
      for (const item of Array.from(list.querySelectorAll<HTMLButtonElement>('button'))) {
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
    column.append(node('p', 'pz-time-column-title', title));
    const list = node('div', 'pz-time-list');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', title);
    for (let value = 0; value < limit; value++) {
      const item = button(two(value), 'pz-time-option', () => {
        if (limit === 24) hour = value;
        else minute = value;
        sync();
      });
      item.dataset.value = String(value);
      item.setAttribute('aria-label', value + (limit === 24 ? ' horas' : ' minutos'));
      list.append(item);
    }
    list.addEventListener('keydown', (event) => overlay.optionKeys(event, list));
    lists.push(list);
    column.append(list);
    columns.append(column);
  }
  popup.append(columns);
  const error = node('p', 'pz-error');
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
    overlay.commit(input, exact.value);
  }

  exact.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      apply();
    }
  });
  const footer = node('div', 'pz-picker-footer');
  footer.append(
    !input.required
      ? button('Limpar', 'pz-text-button', () => overlay.commit(input, ''))
      : node('span'),
  );
  footer.append(button('Usar horário', 'pz-primary', apply));
  popup.append(footer);
  overlay.mount(trigger, popup, 'dialog', 'Escolher horário');
  sync();
  for (const list of lists)
    list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
  exact.focus();
  exact.select();
}
