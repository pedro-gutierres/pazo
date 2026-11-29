import type { AttendanceObjective } from '../../rules/contract';
import { type Parts, fields, objective } from '../rules-page';
import { renderHtml, emptyHtml, html } from '../html';

export const selectedCatalogOrderRef: { value: string[] } = { value: [] };

export function catalogObjective(key?: AttendanceObjective) {
  return key === 'schedule_service' || key === 'sell_link';
}

export function readCatalogChoice(): Parts {
  const checked = new Map(
    Array.from(fields.querySelectorAll('[data-catalog-choice]:checked')).map((item) => [
      item.value,
      item,
    ]),
  );
  const ordered = selectedCatalogOrderRef.value.filter((id) => checked.has(id));
  for (const id of checked.keys()) if (!ordered.includes(id)) ordered.push(id);
  if (objective === 'schedule_service') return { service_ids: ordered };
  return {
    products: ordered.map((id) => ({
      id,
      guidance:
        checked.get(id).closest('li').querySelector('[data-catalog-guidance]').value.trim() ||
        undefined,
    })),
  };
}

export function renderCatalogOrder(picker: Element, nameById: Map<string, string>) {
  const container = picker.querySelector('[data-catalog-order]');
  if (!container) return;
  if (selectedCatalogOrderRef.value.length < 2) {
    renderHtml(container, emptyHtml());
    container.hidden = true;
    return;
  }
  container.hidden = false;
  renderHtml(
    container,
    html`<p class="pazo-field-hint font-semibold">Ordem de preferência para a IA oferecer</p>${selectedCatalogOrderRef.value.map(
      (id, index) => {
        const label = nameById.get(id) ?? id;
        return html`<div
          class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[var(--pazo-line)] text-xs"
        >
          <span><strong>${index + 1}º</strong> ${label}</span>
          <span class="flex items-center gap-1">
            ${
              index === 0
                ? html`<button
                  type="button"
                  class="pazo-secondary px-2 py-0.5 text-xs"
                  data-order-move="-1"
                  data-order-id="${id}"
                  aria-label="Subir ${label}"
                  disabled
                >
                  ↑
                </button>`
                : html`<button
                  type="button"
                  class="pazo-secondary px-2 py-0.5 text-xs"
                  data-order-move="-1"
                  data-order-id="${id}"
                  aria-label="Subir ${label}"
                >
                  ↑
                </button>`
            }
            ${
              index === selectedCatalogOrderRef.value.length - 1
                ? html`<button
                  type="button"
                  class="pazo-secondary px-2 py-0.5 text-xs"
                  data-order-move="1"
                  data-order-id="${id}"
                  aria-label="Descer ${label}"
                  disabled
                >
                  ↓
                </button>`
                : html`<button
                  type="button"
                  class="pazo-secondary px-2 py-0.5 text-xs"
                  data-order-move="1"
                  data-order-id="${id}"
                  aria-label="Descer ${label}"
                >
                  ↓
                </button>`
            }
          </span>
        </div>`;
      },
    )}`,
  );
}
