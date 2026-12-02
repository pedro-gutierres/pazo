import { type TrustedHtml, html, renderHtml } from '../html';
import { queryAll } from '../dom';
import { updateTrainingValidationHighlights } from './readiness';

const TRAINING_DAYS = [
  [1, 'Segunda-feira'],
  [2, 'Terça-feira'],
  [3, 'Quarta-feira'],
  [4, 'Quinta-feira'],
  [5, 'Sexta-feira'],
  [6, 'Sábado'],
  [0, 'Domingo'],
];
export let unstructuredHours = null;
export function trainingOptions(
  values: string[],
  current: string,
  empty = 'Não especificar',
): TrustedHtml {
  const unique = [
    ...new Set([...values, ...(current && !values.includes(current) ? [current] : [])]),
  ];
  return html`<option value="">${empty}</option>${unique.map((v) =>
    v === current
      ? html`<option value="${v}" selected>${v}</option>`
      : html`<option value="${v}">${v}</option>`,
  )}`;
}
interface TrainingScheduleDay {
  day: number;
  enabled: boolean;
  startHour: string;
  startMinute: string;
  endHour: string;
  endMinute: string;
}

export function trainingScheduleDays(): TrainingScheduleDay[] {
  return queryAll<HTMLElement>('[data-training-day]').map((row) => {
    const parts: Record<string, string> = {};
    for (const el of queryAll<HTMLSelectElement>('select', row)) {
      if (el.dataset.part) parts[el.dataset.part] = el.value;
    }
    return {
      day: Number(row.dataset.trainingDay),
      enabled: row.querySelector<HTMLInputElement>('input')?.checked === true,
      startHour: parts.startHour || '08',
      startMinute: parts.startMinute || '00',
      endHour: parts.endHour || '18',
      endMinute: parts.endMinute || '00',
    };
  });
}
export function syncTrainingSchedule() {
  unstructuredHours = null;
  const days = trainingScheduleDays();
  let invalid = false;
  const text = [];
  for (const day of days) {
    const row = document.querySelector<HTMLElement>('[data-training-day="' + day.day + '"]');
    if (!row) continue;
    row.classList.toggle('is-disabled', !day.enabled);
    const dt = row.querySelector<HTMLElement>('[data-day-times]');
    if (dt) dt.hidden = !day.enabled;
    for (const select of queryAll<HTMLSelectElement>('select', row)) select.disabled = !day.enabled;
    if (day.enabled) {
      const start = day.startHour + ':' + day.startMinute,
        end = day.endHour + ':' + day.endMinute;
      if (start >= end) invalid = true;
      text.push(TRAINING_DAYS.find((d) => d[0] === day.day)[1] + ': ' + start + ' às ' + end);
    }
  }
  const cfgHours = document.getElementById('cfgHours') as HTMLInputElement | null;
  if (cfgHours) cfgHours.value = invalid ? '' : text.join(' | ');
  const schedErr = document.getElementById('trainingScheduleError');
  if (schedErr)
    schedErr.textContent = invalid
      ? 'O horário final deve ser maior que o inicial em todos os dias marcados.'
      : !text.length
        ? 'Marque pelo menos um dia de atendimento.'
        : '';
  updateTrainingValidationHighlights();
  window.pazoUI?.refresh();
}
export function renderTrainingSchedule(config) {
  const schedEl = document.getElementById('trainingSchedule');
  if (!schedEl) return;
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
    minutes = ['00', '10', '20', '30', '40', '50'];
  const stored = Array.isArray(config.schedule_days) ? config.schedule_days : null;
  const hasStandardHours = /^Segunda a Sexta, das 08:00 às 18:00$/i.test(config.hours || '');
  renderHtml(
    schedEl,
    html`${TRAINING_DAYS.map(([day, label]) => {
      const value = stored?.find((d) => d.day === day) || {
        enabled: hasStandardHours && Number(day) > 0 && Number(day) < 6,
        startHour: '08',
        startMinute: '00',
        endHour: '18',
        endMinute: '00',
      };
      const fields = ['startHour', 'startMinute', 'endHour', 'endMinute'].map((part) => {
        const list = part.endsWith('Hour') ? hours : minutes;
        return html`<label
          ><span class="sr-only">${label} ${part}</span
          ><select data-part="${part}" aria-label="${label} ${part}">
            ${list.map((v) =>
              v === value[part]
                ? html`<option value="${v}" selected>${v}</option>`
                : html`<option value="${v}">${v}</option>`,
            )}
          </select></label
        >`;
      });
      return html`<div
        class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 [&.is-disabled_label]:text-pz-muted"
        data-training-day="${day}"
      >
        <label class="flex min-w-[9rem] cursor-pointer items-center gap-2 text-sm font-medium text-pz-ink">
          ${
            value.enabled
              ? html`<input type="checkbox" class="h-4 w-4 shrink-0 accent-pz-primary" checked />`
              : html`<input type="checkbox" class="h-4 w-4 shrink-0 accent-pz-primary" />`
          }
          ${label}
        </label>
        <div
          data-day-times
          class="flex flex-wrap items-center gap-1.5 text-[13px] text-pz-muted [&_.pazo-control]:w-[4.5rem] [&_.pazo-control-trigger]:px-2.5"
        >
          <span>Das</span>${fields[0]}:${fields[1]}<span>às</span>${fields[2]}:${fields[3]}
        </div>
      </div>`;
    })}`,
  );
  schedEl.onchange = () => syncTrainingSchedule();
  for (const row of document.querySelectorAll('[data-training-day]')) {
    const d = stored?.find((d) => d.day === Number(row.dataset.trainingDay));
    for (const select of row.querySelectorAll('select'))
      select.value =
        d?.[select.dataset.part] ||
        (select.dataset.part === 'startHour'
          ? '08'
          : select.dataset.part === 'endHour'
            ? '18'
            : '00');
  }
  syncTrainingSchedule();
  if (!stored && config.hours && !hasStandardHours) {
    unstructuredHours = config.hours;
    const cfgH = document.getElementById('cfgHours') as HTMLInputElement | null;
    if (cfgH) cfgH.value = config.hours;
    const errEl = document.getElementById('trainingScheduleError');
    if (errEl)
      errEl.textContent =
        'Texto anterior preservado: ' +
        config.hours +
        '. Revise os dias abaixo para substituir pelos horários estruturados.';
  }
}
export function renderTrainingChecks(container, options, current, target) {
  const box = document.getElementById(container);
  if (!box) return;
  const saved = (current || '').split(' | ');
  const known = options.filter((v) => saved.includes(v));
  const extra = saved.filter((v) => v && !options.includes(v));
  renderHtml(
    box,
    html`${[...options, ...extra].map((v) => {
      const checked = known.includes(v) || extra.includes(v);
      return html`<label
        class="inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-pz-control bg-pz-panel px-3.5 py-2 text-sm text-pz-ink hover:bg-pz-soft has-[:checked]:border-pz-primary has-[:checked]:ring-1 has-[:checked]:ring-pz-primary"
        >${
          checked
            ? html`<input type="checkbox" class="h-4 w-4 shrink-0 accent-pz-primary" value="${v}" checked />`
            : html`<input type="checkbox" class="h-4 w-4 shrink-0 accent-pz-primary" value="${v}" />`
        }
        ${v}</label
      >`;
    })}`,
  );
  box.onchange = () => {
    const targetEl = document.getElementById(target) as HTMLInputElement | null;
    if (targetEl)
      targetEl.value = [...box.querySelectorAll('input')]
        .filter((e) => e.checked)
        .map((e) => e.value)
        .join(' | ');
  };
}
