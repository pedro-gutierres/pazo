import {
  type ServiceCondition,
  type Parts,
  fields,
  objective,
  workspace,
  detailsForm,
  dirtyRef,
} from '../rules-page';
import { catalogApi } from '../catalog-api';
import { ruleWorkspace } from '../rules-api';
import { formatServicePrice, formatCatalogPrice } from '../../catalog/price';
import { selectedCatalogOrderRef, renderCatalogOrder } from './catalog-selection';
import { renderHtml, html, type TrustedHtml } from '../html';
import { ruleTextLimits as limits } from '../../rules/contract';
import { syncBehaviorVisibility } from './behavior-form';
import { refreshKnowledgePanel } from './knowledge-panel';
import { setPlaybookTargets } from '../studio-fields';
import { block } from './objective-fields';

export const catalogFieldsState = {
  serviceCondition: 'paid' as ServiceCondition,
  inferServiceCondition: false,
  hasOnlyFreeServices: false,
};

export async function renderCatalogChoices(saved: Parts) {
  const picker = fields.querySelector('[data-catalog-picker]');
  if (!picker) return;
  const service = objective === 'schedule_service';
  const selected = new Map<string, string>(
    service
      ? ((saved.service_ids as string[]) ?? []).map((id) => [id, ''])
      : ((saved.products as { id: string; guidance?: string }[]) ?? []).map((item) => [
          item.id,
          item.guidance ?? '',
        ]),
  );
  const activeWorkspace = workspace;
  picker.textContent = 'Carregando catálogo…';
  const createItem = () =>
    selectNavigationTab(service ? 'catalogo/servicos' : 'catalogo/produtos', {
      createCatalogItem: true,
      returnToRule: true,
      servicePricing:
        service && catalogFieldsState.serviceCondition !== 'both'
          ? catalogFieldsState.serviceCondition
          : undefined,
    });
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (!picker.isConnected || activeWorkspace !== ruleWorkspace()) return;
    if (service && catalogFieldsState.inferServiceCondition) {
      catalogFieldsState.inferServiceCondition = false;
      const savedPricings = new Set(
        Array.from(selected.keys())
          .map((id) => data.items.find((item) => item.id === id)?.pricing)
          .filter(
            (pricing): pricing is 'paid' | 'free' => pricing === 'paid' || pricing === 'free',
          ),
      );
      catalogFieldsState.serviceCondition =
        savedPricings.size > 1 ? 'both' : savedPricings.has('free') ? 'free' : 'paid';
      const pricingSelect = fields.querySelector(
        '#ruleServicePricing',
      ) as unknown as HTMLSelectElement | null;
      if (pricingSelect) pricingSelect.value = catalogFieldsState.serviceCondition;
    }
    const both = service && catalogFieldsState.serviceCondition === 'both';
    const matches = data.items.filter(
      (item) =>
        item.eligible &&
        (service
          ? item.kind === 'service' &&
            (both || item.pricing === catalogFieldsState.serviceCondition)
          : item.kind === 'physical' || item.kind === 'digital'),
    );
    const choices = matches.map((item) => ({
      id: item.id,
      name: item.name,
      details: [
        service ? item.duration : item.kind === 'physical' ? 'Físico' : 'Digital',
        both ? (item.pricing === 'free' ? 'Gratuito' : 'Pago') : '',
        service ? formatServicePrice(item) : formatCatalogPrice(item),
      ]
        .filter(Boolean)
        .join(' · '),
    }));
    for (const id of selected.keys()) {
      if (!choices.some((item) => item.id === id)) {
        const entry = data.items.find((item) => item.id === id);
        if (!service || !entry || !entry.eligible) {
          choices.push({
            id,
            name: entry?.name ?? 'Item removido',
            details: 'Indisponível. Desmarque para salvar.',
          });
        }
      }
    }
    const visibleIds = new Set(choices.map((item) => item.id));
    const nameById = new Map(choices.map((item) => [item.id, item.name]));
    selectedCatalogOrderRef.value = Array.from(selected.keys()).filter((id) => visibleIds.has(id));
    renderHtml(
      picker,
      html`${
        choices.length
          ? html`<ul class="pazo-catalog-choice-list">
              ${choices.map((item) => {
                const isSelected = selected.has(item.id);
                return html`<li>
                  <label class="pazo-checkbox-line">
                    ${
                      isSelected
                        ? html`<input
                          type="checkbox"
                          data-catalog-choice
                          value="${item.id}"
                          checked
                        />`
                        : html`<input type="checkbox" data-catalog-choice value="${item.id}" />`
                    }
                    <span
                      ><strong>${item.name}</strong
                      >${item.details ? html`<small>${item.details}</small>` : ''}</span
                    >
                  </label>
                  ${
                    service
                      ? ''
                      : isSelected
                        ? html`<label class="pazo-field" data-catalog-item-instructions
                          >Quando oferecer (opcional)
                          <textarea data-catalog-guidance maxlength="${limits.guidance}" rows="2">
${selected.get(item.id) ?? ''}</textarea
                          ></label
                        >`
                        : html`<label class="pazo-field" data-catalog-item-instructions hidden
                          >Quando oferecer (opcional)
                          <textarea data-catalog-guidance maxlength="${limits.guidance}" rows="2">
${selected.get(item.id) ?? ''}</textarea
                          ></label
                        >`
                  }
                </li>`;
              })}
            </ul>
            <div data-catalog-order class="space-y-1.5 mt-3" hidden></div>`
          : html`<p class="pazo-description">
            ${
              service
                ? 'Nenhum serviço disponível para esta condição.'
                : 'Nenhum produto pronto para uso em regras.'
            }
          </p>`
      }${
        !matches.length
          ? html`<button type="button" class="pazo-text-button" data-catalog-new>
            Cadastrar ${service ? 'serviço' : 'produto'}
          </button>`
          : ''
      }`,
    );
    const pricingById = new Map(matches.map((item) => [item.id, item.pricing]));
    const syncTargets = () => {
      const checked = Array.from(
        picker.querySelectorAll('[data-catalog-choice]:checked'),
      ) as unknown as HTMLInputElement[];
      catalogFieldsState.hasOnlyFreeServices =
        service &&
        ((checked.length > 0 && checked.every((el) => pricingById.get(el.value) === 'free')) ||
          (checked.length === 0 && catalogFieldsState.serviceCondition === 'free'));
      syncBehaviorVisibility();
      setPlaybookTargets(
        detailsForm,
        checked.map((el) => ({ id: el.value, name: nameById.get(el.value) ?? el.value })),
      );
      refreshKnowledgePanel();
    };
    renderCatalogOrder(picker, nameById);
    syncTargets();
    picker.querySelector('[data-catalog-new]')?.addEventListener('click', createItem);
    picker.addEventListener('change', (event) => {
      const field = event.target as unknown as HTMLInputElement;
      if (field.matches('[data-catalog-choice]')) {
        if (field.checked) {
          if (!selectedCatalogOrderRef.value.includes(field.value))
            selectedCatalogOrderRef.value.push(field.value);
        } else {
          selectedCatalogOrderRef.value = selectedCatalogOrderRef.value.filter(
            (id) => id !== field.value,
          );
        }
        renderCatalogOrder(picker, nameById);
        syncTargets();
        const instructions = field.closest('li')?.querySelector('[data-catalog-item-instructions]');
        if (instructions) instructions.hidden = !field.checked;
      }
    });
    picker.addEventListener('click', (event) => {
      const btn = (event.target as Element).closest(
        '[data-order-move]',
      ) as unknown as HTMLElement | null;
      if (!btn) return;
      const id = btn.dataset.orderId!;
      const delta = Number(btn.dataset.orderMove);
      const index = selectedCatalogOrderRef.value.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= selectedCatalogOrderRef.value.length) return;
      [selectedCatalogOrderRef.value[index], selectedCatalogOrderRef.value[target]] = [
        selectedCatalogOrderRef.value[target],
        selectedCatalogOrderRef.value[index],
      ];
      dirtyRef.value = true;
      renderCatalogOrder(picker, nameById);
    });
  } catch (error) {
    if (picker.isConnected && activeWorkspace === ruleWorkspace())
      picker.textContent = error.message;
  }
}

export function catalogFields(): TrustedHtml {
  const service = objective === 'schedule_service';
  return block(
    service ? 'Quais serviços serão oferecidos nesta regra?' : 'Quais produtos serão oferecidos?',
    html`${
      service
        ? html`<label class="pazo-field"
          >Condição
          <select id="ruleServicePricing">
            <option value="paid">Pago</option>
            <option value="free">Gratuito</option>
            <option value="both">Os dois</option>
          </select>
        </label>`
        : ''
    }<div
      data-catalog-picker
      class="space-y-2"
      tabindex="-1"
      role="group"
      aria-label="Itens do catálogo"
    ></div>`,
  );
}
