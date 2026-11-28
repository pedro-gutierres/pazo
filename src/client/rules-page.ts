import { catalogApi } from './catalog-api';
import { formatCatalogPrice, formatServicePrice } from '../catalog/price';
import type { SupportedChannel } from '../channels/channels';
import { channelNames } from '../shared/dashboard-navigation';
import {
  ruleDescriptions,
  ruleTextLimits as limits,
  playbookLimits,
  type AttendanceObjective,
  type RuleBehavior,
  type RuleChannel,
  type RuleDetail,
  type ListedRule,
} from '../rules/contract';
import { ruleWebUrl, validateRuleBehavior, validateRuleDefinition } from '../rules/validation';
import type { FormField } from './form-ui';
import { emptyHtml, html, renderHtml, type TrustedHtml } from './html';
import { confirmRuleAction, confirmRuleImpact, ruleWorkspace, rulesApi } from './rules-api';
import { loadPlaybook, readPlaybook, setPlaybookTargets } from './studio-fields';

type Entry = {
  ruleId?: string;
  returnChannel?: SupportedChannel;
  createRule?: boolean;
  resumeCatalog?: boolean;
};
type Parts = Record<string, unknown>;
type ServiceCondition = 'paid' | 'free' | 'both';

function editableFields(root: HTMLElement) {
  return Array.from(root.querySelectorAll('[name]')) as unknown as (
    | HTMLInputElement
    | HTMLSelectElement
    | HTMLTextAreaElement
  )[];
}

const overview = document.getElementById('ruleOverview');
const editor = document.getElementById('ruleEditor');
const objectiveForm = document.getElementById('ruleObjectiveForm') as HTMLFormElement;
const detailsForm = document.getElementById('ruleDetailsForm') as HTMLFormElement;
const heading = document.getElementById('ruleEditorHeading');
const identity = document.getElementById('ruleIdentity');
const fields = document.getElementById('ruleDetailsFields');
const replies = document.getElementById('ruleReplies');
const repliesTab = document.getElementById('ruleRepliesTab');
const tabs = Array.from(
  detailsForm?.querySelectorAll('[role="tab"]') ?? [],
) as unknown as HTMLElement[];
const behaviorFields = document.getElementById('ruleBehavior');
const pricingHandoffCard = behaviorFields?.querySelector(
  '[data-pricing-handoff-card]',
) as unknown as HTMLElement | null;
function digitsOnly(event: Event) {
  const input = event.target as unknown as HTMLInputElement;
  const digits = input.value.replace(/\D+/g, '');
  if (input.value !== digits) input.value = digits;
}
behaviorFields
  ?.querySelector('[name="response_delay_seconds"]')
  ?.addEventListener('input', digitsOnly);
const failure = document.getElementById('ruleEditorError');
const save = document.getElementById('saveRule') as HTMLButtonElement;
const create = document.getElementById('createRule') as HTMLButtonElement;
const remove = document.getElementById('deleteRule') as HTMLButtonElement;
const table = document.getElementById('ruleTable');
const list = document.getElementById('ruleList');
const status = document.getElementById('ruleStatus');
const nameInput = detailsForm?.querySelector('[name="name"]') as unknown as HTMLInputElement;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });

let workspace = '';
let requestVersion = 0;
let editorVersion = 0;
let existing: RuleDetail | undefined;
let origin: SupportedChannel | undefined;
let objective: AttendanceObjective | undefined;
let dirty = false;
let writing = false;
let serviceCondition: ServiceCondition = 'paid';
let inferServiceCondition = false;
let selectedCatalogOrder: string[] = [];
let hasOnlyFreeServices = false;
let isSoloMeeting = false;
let soloMeetingProfessionalIds: number[] = [];

const cardClasses = 'rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4';

function helpButton(title: string, text: string): TrustedHtml {
  return html`<button
    type="button"
    class="pazo-inline-help shrink-0"
    aria-label="Ajuda sobre ${title.toLocaleLowerCase('pt-BR')}"
    data-pazo-help="${text}"
    data-pazo-help-hover
  >?</button>`;
}

function block(
  title: string,
  content: TrustedHtml,
  options: { help?: string; card?: boolean } = {},
): TrustedHtml {
  return html`<section class="pazo-rule-section space-y-3${options.card ? ' ' + cardClasses : ''}">
    <h3 class="flex items-center gap-1.5">${title}${options.help ? helpButton(title, options.help) : ''}</h3>
    ${content}
  </section>`;
}

function group(
  key: keyof typeof playbookLimits,
  title: string,
  action: string,
  required = false,
  help?: string,
  card = false,
): TrustedHtml {
  const helpBtn = help ? helpButton(title, help) : '';
  const cls = `pazo-rule-section space-y-3${card ? ' ' + cardClasses : ''}`;
  return html`<section data-playbook-group="${key}" data-required="${String(required)}" class="${cls}">
    <h3 class="flex items-center gap-1.5">${title}${helpBtn}</h3>
    <p class="pazo-field-hint">${required ? 'De 1 a' : 'Até'} ${playbookLimits[key]} itens.</p>
    <div data-playbook-list class="space-y-2"></div>
    <button type="button" class="pazo-secondary" data-playbook-add>${action}</button>
  </section>`;
}

function teamCopyMode(): 'solo' | 'team' | 'neutral' {
  const raw = window.workspaceTeamStructure?.() ?? (isSoloMeeting ? 'solo' : null);
  return raw === 'solo' ? 'solo' : raw === 'team' ? 'team' : 'neutral';
}

function fieldsFor(key: AttendanceObjective): TrustedHtml {
  const mode = teamCopyMode();
  switch (key) {
    case 'schedule_service':
    case 'sell_link':
      return emptyHtml();
    case 'qualify_handoff': {
      const phoneBlankHint =
        mode === 'solo'
          ? 'Com o número em branco, você assume neste mesmo chat.'
          : mode === 'team'
            ? 'Com o número em branco, a equipe assume neste mesmo chat.'
            : 'Com o número em branco, você ou sua equipe assumem neste mesmo chat.';
      const roomLinkHelp =
        'A IA só envia este link para o cliente depois que a reunião for confirmada na agenda.';
      return html`${group(
        'qualification_questions',
        'Perguntas de qualificação',
        'Adicionar pergunta',
        false,
        'Adicione pelo menos uma pergunta. A IA usa as respostas para decidir se o lead está pronto para seguir com o atendimento.',
        true,
      )}${block(
        'Encaminhamento',
        html`<div class="pazo-field">
            <select
              id="ruleAttendanceMode"
              name="attendance_mode"
              aria-label="Tipo de encaminhamento"
              required
            >
              <option value="">Selecione</option>
              <option value="chat">
                Transferir atendimento enviando um contato e pedindo para o lead enviar mensagem
              </option>
              <option value="local_agenda_with_room_link">
                Agendar reunião no Google Meet ou no Zoom
              </option>
            </select>
          </div>
          <div data-qualification-phone-field hidden>
            <label class="pazo-field"
              >WhatsApp para encaminhamento
              <input
                type="tel"
                name="whatsapp_phone"
                inputmode="numeric"
                pattern="[0-9]{10,13}"
                maxlength="16"
                autocomplete="off"
                class="w-full max-w-[15rem]"
                disabled
              />
            </label>
            <p data-qualification-phone-hint class="pazo-field-hint mt-1" hidden>
              ${phoneBlankHint}
            </p>
          </div>
          <div data-meeting-fields class="space-y-3" hidden>
            <div class="pazo-field" data-room-link hidden>
              <div class="flex items-center gap-1.5">
                <label for="ruleRoomLink">Link da sala de reunião</label
                >${helpButton('Link da sala de reunião', roomLinkHelp)}
              </div>
              <p id="ruleRoomLinkHint" class="pazo-field-hint">
                Cole o link da sua sala pessoal do Zoom ou o link de uma reunião futura do Google
                Meet que ainda estará válido na data do atendimento.
              </p>
              <input
                id="ruleRoomLink"
                type="url"
                name="room_link"
                maxlength="${limits.roomUrl}"
                placeholder="https://"
                aria-describedby="ruleRoomLinkHint"
                required
              />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="pazo-field">
                <div class="flex items-center gap-1.5">
                  <label for="ruleMeetingService">Serviço</label
                  >${helpButton(
                    'Serviço',
                    'Cadastre a reunião como um serviço no catálogo e inclua os detalhes de como ela funciona. A IA usa essas informações para explicar a reunião ao lead.',
                  )}
                </div>
                <select id="ruleMeetingService" name="service_id" required>
                  <option value="">Selecione o serviço</option>
                </select>
              </div>
              <div class="pazo-field" data-meeting-closers-field hidden>
                <span class="flex items-center gap-1.5"
                  >Closer${helpButton(
                    'Closer',
                    'Selecione uma ou mais pessoas para realizar as reuniões. Cadastre cada uma como profissional na Agenda Pazo. A IA usa a disponibilidade de cada agenda para marcar a reunião.',
                  )}</span
                >
                <details class="pazo-rule-closers" data-meeting-closers>
                  <summary class="pazo-control-trigger">
                    <span data-closer-summary>Selecione os closers</span
                    ><span aria-hidden="true">⌄</span>
                  </summary>
                  <div data-closer-options class="space-y-2">
                    <p class="pazo-field-hint">Carregando closers…</p>
                  </div>
                </details>
              </div>
            </div>
            <p data-professionals-status class="pazo-field-hint" role="status"></p>
            <button type="button" class="pazo-text-button" data-refresh-professionals>
              ${mode === 'solo' ? 'Atualizar serviços' : 'Atualizar serviços e closers'}
            </button>
          </div>`,
        { card: true },
      )}
      <div data-meeting-schedule hidden>
        ${block(
          'Como definir o dia e o horário da reunião?',
          html`<div class="pazo-field">
            <select
              id="ruleMeetingPolicy"
              name="scheduling_policy"
              aria-label="Como definir o dia e o horário da reunião?"
              required
            >
              <option value="">Selecione</option>
              <option value="customer_preference">
                Perguntar o dia e o horário de preferência do lead e sugerir o próximo horário livre
                se estiver ocupado
              </option>
              <option value="earliest_available">
                Oferecer o horário livre mais próximo, pelo menos 3 horas após o lead concordar em
                prosseguir
              </option>
            </select>
          </div>`,
          { card: true },
        )}
      </div>`;
    }
    case 'support_triage': {
      return html`${group(
        'faq_items',
        'Perguntas frequentes',
        'Adicionar pergunta',
        true,
        undefined,
        true,
      )}${block(
        'Encaminhamento',
        html`<div class="pazo-field">
          <textarea
            name="escalation_rule"
            rows="3"
            maxlength="${limits.long}"
            aria-label="Situações de encaminhamento (opcional)"
            placeholder="Ex.: quando o cliente pedir reembolso, relatar um problema ou solicitar orçamento personalizado."
          ></textarea>
        </div>`,
        { card: true },
      )}`;
    }
  }
}

function showSection(id: string) {
  for (const tab of tabs) {
    const panelId = tab.getAttribute('aria-controls');
    const selected = panelId === id;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(panelId).hidden = !selected;
  }
}

function setStep(step: 1 | 2) {
  objectiveForm.hidden = step !== 1;
  detailsForm.hidden = step !== 2;
  const progress = document.getElementById('ruleStep');
  progress.hidden = Boolean(existing);
  progress.textContent = 'Passo ' + step + ' de 2';
  heading.textContent =
    step === 1
      ? existing
        ? 'Alterar objetivo'
        : 'Escolha o objetivo da regra'
      : existing?.name || 'Configure a regra';
  remove.hidden = !existing || step !== 2;
  document.getElementById('cancelRuleObjective').textContent = existing ? 'Voltar' : 'Cancelar';
  document.getElementById('continueRuleObjective').textContent = existing
    ? 'Aplicar objetivo'
    : 'Continuar';
  document.getElementById('ruleBack').hidden = Boolean(existing);
  document.getElementById('changeRuleObjective').hidden = !existing;
  save.textContent = existing ? 'Salvar alterações' : 'Criar regra';
  window.syncAdaptiveTeamCopy?.();
  if (step === 2) showSection('ruleConfig');
  showError('');
  heading.scrollIntoView({ block: 'start' });
  heading.focus();
}

function showError(message: string) {
  failure.textContent = message;
  failure.hidden = !message;
  if (message) failure.focus();
}

function meetingOption(label: string, value: string) {
  const option = document.createElement('option');
  option.textContent = label;
  option.value = value;
  return option;
}

function selectedMeetingClosers() {
  if (isSoloMeeting) return [...soloMeetingProfessionalIds];
  return Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map((input) =>
    Number(input.value),
  );
}

function syncCloserSummary() {
  const names = Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map(
    (input) => input.closest('label').textContent.trim(),
  );
  fields.querySelector('[data-closer-summary]').textContent =
    names.join(', ') || 'Selecione os closers';
}

async function refreshMeetingOptions(initialService?: string, initialClosers?: number[] | null) {
  const service = fields.querySelector('[name="service_id"]') as unknown as HTMLSelectElement;
  const closerOptions = fields.querySelector('[data-closer-options]');
  const hint = fields.querySelector('[data-professionals-status]');
  const refresh = fields.querySelector('[data-refresh-professionals]');
  const activeWorkspace = workspace;
  const selectedService = initialService ?? service.value;
  const preferredClosers = initialClosers === undefined ? selectedMeetingClosers() : initialClosers;
  refresh.disabled = true;
  hint.textContent =
    isSoloMeeting || window.isSoloWorkspace?.() === true
      ? 'Carregando serviços…'
      : 'Carregando serviços e closers…';
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (ruleWorkspace() !== activeWorkspace || !service.isConnected) return;
    isSoloMeeting = data.team_structure === 'solo';
    const closersField = fields.querySelector(
      '[data-meeting-closers-field]',
    ) as unknown as HTMLElement | null;
    if (closersField) closersField.hidden = isSoloMeeting;
    if (refresh)
      refresh.textContent = isSoloMeeting ? 'Atualizar serviços' : 'Atualizar serviços e closers';
    const choices = data.items.filter((item) => item.kind === 'service' && item.eligible);
    service.replaceChildren(
      meetingOption(choices.length ? 'Selecione o serviço' : 'Nenhum serviço disponível', ''),
      ...choices.map((item) => meetingOption(item.name + ' · ' + item.duration, item.id)),
    );
    service.value = choices.some((item) => item.id === selectedService) ? selectedService : '';
    service.onchange = () => renderProfessionals(selectedMeetingClosers());
    function renderProfessionals(selected: number[] | null) {
      const item = choices.find((option) => option.id === service.value);
      const options = data.professionals.filter(
        (pro) => !item || item.professional_ids.includes(pro.id),
      );
      soloMeetingProfessionalIds = isSoloMeeting ? options.map((pro) => pro.id) : [];
      renderHtml(
        closerOptions,
        options.length
          ? html`${options.map((pro) => {
              const checked = isSoloMeeting || selected === null || selected.includes(pro.id);
              return html`<label class="pazo-checkbox-line"
                >${
                  checked
                    ? html`<input
                      type="checkbox"
                      name="professional_ids"
                      value="${pro.id}"
                      checked
                    />`
                    : html`<input type="checkbox" name="professional_ids" value="${pro.id}" />`
                }<span
                  >${pro.name}</span
                ></label
              >`;
            })}`
          : html`<p class="pazo-field-hint">Não há profissionais disponíveis.</p>`,
      );
      const hidden = Boolean(fields.querySelector('[data-meeting-closers-field]')?.hidden);
      for (const checkbox of closerOptions.querySelectorAll('input')) checkbox.disabled = hidden;
      syncCloserSummary();
      hint.textContent = !choices.length
        ? 'A reunião precisa de um serviço cadastrado.'
        : item && !options.length
          ? isSoloMeeting
            ? 'Configure seus horários em Configurações para agendar reuniões.'
            : 'Vincule pelo menos um closer ao serviço no catálogo.'
          : '';
      window.pazoUI?.refresh();
    }
    renderProfessionals(preferredClosers);
  } catch (error) {
    if (service.isConnected && ruleWorkspace() === activeWorkspace)
      hint.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}

function catalogObjective(key?: AttendanceObjective) {
  return key === 'schedule_service' || key === 'sell_link';
}

function readCatalogChoice(): Parts {
  const checked = new Map(
    Array.from(fields.querySelectorAll('[data-catalog-choice]:checked')).map((item) => [
      item.value,
      item,
    ]),
  );
  const ordered = selectedCatalogOrder.filter((id) => checked.has(id));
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

function renderCatalogOrder(picker: Element, nameById: Map<string, string>) {
  const container = picker.querySelector('[data-catalog-order]');
  if (!container) return;
  if (selectedCatalogOrder.length < 2) {
    renderHtml(container, emptyHtml());
    container.hidden = true;
    return;
  }
  container.hidden = false;
  renderHtml(
    container,
    html`<p class="pazo-field-hint font-semibold">Ordem de preferência para a IA oferecer</p>${selectedCatalogOrder.map(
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
              index === selectedCatalogOrder.length - 1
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

async function renderCatalogChoices(saved: Parts) {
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
      servicePricing: service && serviceCondition !== 'both' ? serviceCondition : undefined,
    });
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (!picker.isConnected || activeWorkspace !== ruleWorkspace()) return;
    if (service && inferServiceCondition) {
      inferServiceCondition = false;
      const savedPricings = new Set(
        Array.from(selected.keys())
          .map((id) => data.items.find((item) => item.id === id)?.pricing)
          .filter(
            (pricing): pricing is 'paid' | 'free' => pricing === 'paid' || pricing === 'free',
          ),
      );
      serviceCondition =
        savedPricings.size > 1 ? 'both' : savedPricings.has('free') ? 'free' : 'paid';
      const pricingSelect = fields.querySelector(
        '#ruleServicePricing',
      ) as unknown as HTMLSelectElement | null;
      if (pricingSelect) pricingSelect.value = serviceCondition;
    }
    const both = service && serviceCondition === 'both';
    const matches = data.items.filter(
      (item) =>
        item.eligible &&
        (service
          ? item.kind === 'service' && (both || item.pricing === serviceCondition)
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
    selectedCatalogOrder = Array.from(selected.keys()).filter((id) => visibleIds.has(id));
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
      hasOnlyFreeServices =
        service &&
        ((checked.length > 0 && checked.every((el) => pricingById.get(el.value) === 'free')) ||
          (checked.length === 0 && serviceCondition === 'free'));
      syncBehaviorVisibility();
      setPlaybookTargets(
        detailsForm,
        checked.map((el) => ({ id: el.value, name: nameById.get(el.value) ?? el.value })),
      );
    };
    renderCatalogOrder(picker, nameById);
    syncTargets();
    picker.querySelector('[data-catalog-new]')?.addEventListener('click', createItem);
    picker.addEventListener('change', (event) => {
      const field = event.target as unknown as HTMLInputElement;
      if (field.matches('[data-catalog-choice]')) {
        if (field.checked) {
          if (!selectedCatalogOrder.includes(field.value)) selectedCatalogOrder.push(field.value);
        } else {
          selectedCatalogOrder = selectedCatalogOrder.filter((id) => id !== field.value);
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
      const index = selectedCatalogOrder.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= selectedCatalogOrder.length) return;
      [selectedCatalogOrder[index], selectedCatalogOrder[target]] = [
        selectedCatalogOrder[target],
        selectedCatalogOrder[index],
      ];
      dirty = true;
      renderCatalogOrder(picker, nameById);
    });
  } catch (error) {
    if (picker.isConnected && activeWorkspace === ruleWorkspace())
      picker.textContent = error.message;
  }
}

function catalogFields(): TrustedHtml {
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

function renderDetails(saved: Parts) {
  const supportsReplies = objective !== 'support_triage';
  const qualifying = objective === 'qualify_handoff';
  const usesCatalog = catalogObjective(objective);
  for (const className of cardClasses.split(' ')) identity.classList.toggle(className, qualifying);
  fields.classList.toggle('space-y-4', qualifying || objective === 'support_triage');
  hasOnlyFreeServices = objective === 'schedule_service' && serviceCondition === 'free';
  syncBehaviorVisibility();
  document.getElementById('ruleCurrentObjective').textContent = ruleDescriptions[objective].label;
  repliesTab.hidden = !supportsReplies;
  renderHtml(fields, html`${usesCatalog ? catalogFields() : ''}${fieldsFor(objective)}`);
  const pricing = fields.querySelector(
    '#ruleServicePricing',
  ) as unknown as HTMLSelectElement | null;
  if (pricing) {
    pricing.value = serviceCondition;
    pricing.addEventListener('change', () => {
      const draft = readDetails();
      serviceCondition = pricing.value as ServiceCondition;
      inferServiceCondition = false;
      renderDetails(draft);
      fields.querySelector('#ruleServicePricing')?.focus();
    });
  }
  if (usesCatalog) void renderCatalogChoices(saved);
  const faqHelp =
    'Preencha com perguntas que são feitas com frequência sobre os serviços ou produtos desta regra.\n\nA IA usa essas respostas como base quando o cliente perguntar, adaptando a forma de falar ao contexto da conversa (sem precisar repetir palavra por palavra).';
  const objectionsHelp =
    'Adicione objeções que podem aparecer sobre os serviços ou produtos cadastrados e descreva como você quer que sejam conduzidas.\n\nA IA usa a sua orientação como abordagem principal para responder o lead. Caso não surta efeito, ela pode ajustar a estratégia para tentar avançar na conversa.';
  renderHtml(
    replies,
    supportsReplies
      ? html`${group('faq_items', 'Perguntas frequentes', 'Adicionar pergunta', false, faqHelp, true)}${group('objections', 'Objeções', 'Adicionar objeção', false, objectionsHelp, true)}`
      : emptyHtml(),
  );
  loadPlaybook(detailsForm, saved);
  for (const input of editableFields(fields)) {
    const value = saved[input.name];
    if (value === undefined) continue;
    if (input.name !== 'service_id') input.value = String(value);
  }
  const mode = fields.querySelector('[name="attendance_mode"]') as unknown as HTMLSelectElement;
  if (mode) {
    const phoneField = fields.querySelector(
      '[data-qualification-phone-field]',
    ) as unknown as HTMLElement;
    const phone = phoneField.querySelector('input') as unknown as HTMLInputElement;
    const meeting = fields.querySelector('[data-meeting-fields]') as unknown as HTMLElement;
    const room = meeting.querySelector('[data-room-link]') as unknown as HTMLElement;
    const closers = meeting.querySelector('[data-meeting-closers-field]') as unknown as HTMLElement;
    const schedule = fields.querySelector('[data-meeting-schedule]') as unknown as HTMLElement;
    const policy = schedule.querySelector('select') as unknown as HTMLSelectElement;
    if (
      saved.attendance_mode === 'local_agenda_with_room_link' &&
      saved.scheduling_policy === undefined
    )
      policy.value = 'customer_preference';
    const previousChatWithoutPhone =
      existing?.objective_type === 'qualify_handoff' &&
      existing.steps.attendance_mode === 'chat' &&
      !existing.steps.whatsapp_phone;
    if (previousChatWithoutPhone) {
      const hint = phoneField.querySelector(
        '[data-qualification-phone-hint]',
      ) as unknown as HTMLElement;
      hint.id = 'ruleQualificationPhoneHint';
      hint.hidden = false;
      phone.setAttribute('aria-describedby', hint.id);
    }
    let loaded = false;
    function syncMode() {
      phoneField.hidden = mode.value !== 'chat';
      phone.disabled = phoneField.hidden;
      phone.required = !phone.disabled && !previousChatWithoutPhone;
      const online = mode.value === 'local_agenda_with_room_link';
      meeting.hidden = room.hidden = schedule.hidden = !online;
      closers.hidden = !online || isSoloMeeting || window.isSoloWorkspace?.() === true;
      policy.disabled = !online;
      for (const input of editableFields(meeting)) input.disabled = !online;
      if (online && !loaded) {
        loaded = true;
        const initialClosers = Array.isArray(saved.professional_ids)
          ? saved.professional_ids
          : null;
        void refreshMeetingOptions(
          typeof saved.service_id === 'string' ? saved.service_id : '',
          initialClosers,
        );
      }
      window.pazoUI?.refresh();
    }
    phone.addEventListener('input', digitsOnly);
    mode.addEventListener('change', syncMode);
    closers.addEventListener('change', syncCloserSummary);
    fields
      .querySelector('[data-refresh-professionals]')
      .addEventListener('click', () => void refreshMeetingOptions());
    syncMode();
  }
}

function readDetails() {
  const steps: Parts = {
    ...readPlaybook(detailsForm),
    ...(catalogObjective(objective) ? readCatalogChoice() : {}),
  };
  for (const field of editableFields(fields)) {
    if (field.disabled || field.name === 'professional_ids') continue;
    steps[field.name] = field.value.trim();
  }
  if (
    objective === 'schedule_service' &&
    existing?.objective_type === 'schedule_service' &&
    existing.steps.delay_tolerance
  ) {
    steps.delay_tolerance = existing.steps.delay_tolerance;
  }
  if (steps.attendance_mode === 'local_agenda_with_room_link')
    steps.professional_ids = selectedMeetingClosers();
  return steps;
}

function syncVoiceFields() {
  const voiceSelect = behaviorFields?.querySelector(
    '[name="voice_replies"]',
  ) as unknown as HTMLSelectElement | null;
  const pctField = behaviorFields?.querySelector(
    '[data-voice-percentage-field]',
  ) as unknown as HTMLElement | null;
  const pctSelect = behaviorFields?.querySelector(
    '[name="voice_reply_percentage"]',
  ) as unknown as HTMLSelectElement | null;
  if (!voiceSelect || !pctField || !pctSelect) return;
  const enabled = voiceSelect.value === 'true';
  pctField.hidden = !enabled;
  pctSelect.disabled = !enabled;
  if (enabled && !pctSelect.value) pctSelect.value = '50';
}

function syncBehaviorVisibility() {
  if (!pricingHandoffCard) return;
  const hideCard = objective === 'qualify_handoff';
  const support = objective === 'support_triage';
  pricingHandoffCard.hidden = hideCard;
  pricingHandoffCard.querySelector('legend').textContent = support
    ? 'Encaminhamento'
    : 'Preços e encaminhamento';
  const container = pricingHandoffCard.querySelector(
    '[data-pricing-behavior-field]',
  ) as unknown as HTMLElement | null;
  if (!container) return;
  const hidePricing =
    hideCard || support || (objective === 'schedule_service' && hasOnlyFreeServices);
  container.hidden = hidePricing;
  const options = objective === 'sell_link' ? 'product' : 'general';
  for (const label of Array.from(
    container.querySelectorAll('[data-pricing-options]'),
  ) as unknown as HTMLElement[]) {
    label.hidden = label.dataset.pricingOptions !== options;
    label.querySelector('select').disabled = hidePricing || label.hidden;
  }
  syncHandoffFields();
}

function syncHandoffFields() {
  const fallbackSelect = behaviorFields?.querySelector(
    '[name="unfilled_fallback"]',
  ) as unknown as HTMLSelectElement | null;
  const phoneField = behaviorFields?.querySelector(
    '[data-handoff-phone-field]',
  ) as unknown as HTMLElement | null;
  const phoneInput = phoneField?.querySelector(
    '[name="handoff_phone"]',
  ) as unknown as HTMLInputElement | null;
  if (!fallbackSelect || !phoneField || !phoneInput) return;
  fallbackSelect.disabled = Boolean(pricingHandoffCard?.hidden);
  const showPhone = !fallbackSelect.disabled && fallbackSelect.value === 'contato_suporte';
  phoneField.hidden = !showPhone;
  phoneInput.disabled = !showPhone;
  phoneInput.required = showPhone;
}

behaviorFields
  ?.querySelector('[name="voice_replies"]')
  ?.addEventListener('change', syncVoiceFields);
behaviorFields
  ?.querySelector('[name="unfilled_fallback"]')
  ?.addEventListener('change', syncHandoffFields);
behaviorFields?.querySelector('[name="handoff_phone"]')?.addEventListener('input', digitsOnly);

function loadBehavior(behavior: RuleBehavior = {}) {
  for (const field of editableFields(behaviorFields)) {
    const value = behavior[field.name as keyof RuleBehavior];
    if (field instanceof HTMLInputElement && field.type === 'checkbox')
      field.checked = value === true;
    else if (field.name === 'voice_replies') field.value = value === true ? 'true' : '';
    else if (field.name === 'price_strategy' && field instanceof HTMLSelectElement) {
      field.value = Array.from(field.options).some((option) => option.value === value)
        ? String(value)
        : 'direto';
    } else if (field.name === 'unfilled_fallback')
      field.value = value === 'contato_suporte' ? 'contato_suporte' : 'aguardar_especialista';
    else field.value = value === undefined ? '' : String(value);
  }
  syncVoiceFields();
  syncBehaviorVisibility();
}

function readBehavior() {
  const saved = existing?.behavior;
  const values: Parts =
    pricingHandoffCard?.hidden && saved
      ? {
          price_strategy: saved.price_strategy,
          unfilled_fallback: saved.unfilled_fallback,
          handoff_phone: saved.handoff_phone,
        }
      : {};
  if (objective === 'support_triage' && existing?.objective_type === objective)
    values.price_strategy = saved?.price_strategy;
  for (const field of editableFields(behaviorFields)) {
    if (field.disabled) continue;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      if (field.checked) values[field.name] = true;
    } else if (field.name === 'voice_replies') {
      if (field.value === 'true') values.voice_replies = true;
    } else if (field.value.trim()) {
      values[field.name] =
        field.name === 'response_delay_seconds' ||
        field.name === 'voice_reply_percentage' ||
        (field instanceof HTMLInputElement && field.type === 'number')
          ? Number(field.value.trim())
          : field.value;
    }
  }
  return validateRuleBehavior(values);
}

function showDirectoryStatus(message: string) {
  status.textContent = message;
  status.hidden = !message;
}

function renderList(records: ListedRule[]) {
  const sorted = [...records].sort((a, b) => collator.compare(a.name, b.name));
  renderHtml(
    list,
    html`${sorted.map(
      (rule) => html`<tr role="row">
        <th scope="row" role="rowheader">
          <button class="pazo-rule-name" type="button" data-rule-id="${rule.id}">${rule.name}</button>
        </th>
        <td role="cell">${ruleDescriptions[rule.objective_type].label}</td>
        <td role="cell"><div class="pazo-rule-channels">${
          rule.channels.length
            ? rule.channels.map(
                ({ channel, enabled }) =>
                  html`<span><strong>${channelNames[channel]}</strong> · IA ${enabled ? 'habilitada' : 'desabilitada'}</span>`,
              )
            : 'Sem canal vinculado'
        }</div></td>
      </tr>`,
    )}`,
  );
  table.hidden = !records.length;
  showDirectoryStatus(records.length ? '' : 'Nenhuma regra cadastrada.');
}

async function loadDirectory(focusId?: string) {
  const revision = ++requestVersion;
  const activeWorkspace = workspace;
  ++editorVersion;
  editor.hidden = true;
  existing = undefined;
  origin = undefined;
  dirty = false;
  overview.hidden = false;
  showDirectoryStatus('Carregando regras…');
  table.hidden = true;
  list.replaceChildren();
  const current = () =>
    requestVersion === revision &&
    ruleWorkspace() === activeWorkspace &&
    document.body.dataset.view === 'regras';
  try {
    const result = await rulesApi.list(activeWorkspace);
    if (!current()) return;
    window.refreshRuleOptions?.(result);
    window.refreshSimulationRules?.(result);
    renderList(result);
  } catch (error) {
    if (current()) showDirectoryStatus(error.message);
  }
  if (focusId !== undefined && current()) {
    const opener = (
      Array.from(list.querySelectorAll('[data-rule-id]')) as unknown as HTMLElement[]
    ).find((button) => button.dataset.ruleId === focusId);
    (opener || create).focus();
  }
}

function inEditor(revision: number, activeWorkspace: string) {
  return (
    revision === editorVersion &&
    ruleWorkspace() === activeWorkspace &&
    document.body.dataset.view === 'regras'
  );
}

async function openEditor(options: Entry = {}) {
  const activeWorkspace = workspace;
  const revision = ++editorVersion;
  ++requestVersion;
  const ruleId = options.ruleId;
  overview.hidden = false;
  editor.hidden = true;
  if (ruleId) showDirectoryStatus('Carregando regra…');
  try {
    const result = ruleId ? await rulesApi.get(activeWorkspace, ruleId) : undefined;
    if (!inEditor(revision, activeWorkspace)) return;
    existing = result;
    origin = existing ? options.returnChannel : undefined;
    objective = existing?.objective_type;
    serviceCondition = 'paid';
    inferServiceCondition = existing?.objective_type === 'schedule_service';
    nameInput.value = existing?.name || '';
    loadBehavior(existing?.behavior);
    if (existing) renderDetails(existing.steps);
    else {
      fields.replaceChildren();
      replies.replaceChildren();
    }
    dirty = false;
    showDirectoryStatus('');
    window.pauseAttendanceSimulation?.();
    overview.hidden = true;
    editor.hidden = false;
    if (existing) setStep(2);
    else showObjectivePicker();
  } catch (error) {
    if (inEditor(revision, activeWorkspace)) showDirectoryStatus(error.message);
  }
}

function showObjectivePicker() {
  for (const input of editableFields(objectiveForm) as HTMLInputElement[])
    input.checked = input.value === objective;
  setStep(1);
}

function leaveEditor() {
  if (origin) {
    const channel = origin;
    ++editorVersion;
    editor.hidden = true;
    origin = undefined;
    selectNavigationTab('ativacao', {
      returnChannel: channel,
      focus: 'channelRule' + (channel === 'instagram' ? '-instagram' : ''),
    });
    return;
  }
  return loadDirectory(existing?.id ?? '');
}

function fieldProblem(field: FormField) {
  const value = field.value.trim();
  if (field.required && !value) return 'Preencha este campo.';
  if (
    value &&
    field instanceof HTMLInputElement &&
    field.type === 'url' &&
    !ruleWebUrl(value, field.maxLength)
  ) {
    return 'Informe um link HTTP ou HTTPS válido.';
  }
  return '';
}

function validateDetailsForm() {
  const inputs = Array.from(
    detailsForm.querySelectorAll('input, select, textarea'),
  ) as unknown as FormField[];
  for (const field of inputs) {
    if (!field.willValidate) continue;
    const message = fieldProblem(field);
    if (field.validity.valid && !message) continue;
    showSection(field.closest('[role="tabpanel"]').id);
    if (!field.validity.valid) return window.pazoUI.validateField(field);
    return window.pazoUI.showFieldErrors([
      { field, message, resolved: () => !fieldProblem(field) },
    ]);
  }
  return true;
}

async function confirmDeletion(rule: RuleDetail, channels: RuleChannel[]) {
  if (!channels.length) {
    return confirmRuleAction(
      'Excluir regra?',
      'A regra “' + rule.name + '” será excluída.',
      'Excluir regra',
      remove,
    );
  }
  const names = channels.map((item) => channelNames[item.channel]).join(' e ');
  return confirmRuleAction(
    'Excluir regra vinculada?',
    'Esta regra está vinculada a ' +
      names +
      '. Excluí-la vai desvincular a regra e pausar o atendimento automático nesses canais.',
    'Excluir regra',
    remove,
  );
}

window.loadRulesView = (options: Entry = {}) => {
  const scope = ruleWorkspace();
  if (!overview || !scope) return;
  if (scope !== workspace) {
    workspace = scope;
    editor.hidden = true;
    table.hidden = true;
    list.replaceChildren();
    showDirectoryStatus('');
  }
  if (
    options.resumeCatalog &&
    !editor.hidden &&
    scope === workspace &&
    fields.querySelector('[name="service_id"]')
  ) {
    return refreshMeetingOptions();
  }
  if (
    options.resumeCatalog &&
    !editor.hidden &&
    catalogObjective(objective) &&
    scope === workspace
  ) {
    const saved = readCatalogChoice();
    const picker = fields.querySelector('[data-catalog-picker]');
    if (picker) {
      picker.replaceWith(picker.cloneNode(false));
      return renderCatalogChoices(saved);
    }
  }
  if (options.createRule || options.ruleId) return openEditor(options);
  return loadDirectory();
};

if (overview) {
  create.addEventListener('click', () => {
    if (!writing) selectNavigationTab('regras', { createRule: true });
  });
  for (const id of ['ruleBack', 'changeRuleObjective']) {
    document.getElementById(id).addEventListener('click', () => {
      if (!writing) showObjectivePicker();
    });
  }
  for (const tab of tabs) {
    const selectTab = (next: HTMLElement) => showSection(next.getAttribute('aria-controls'));
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event: KeyboardEvent) => {
      const available = tabs.filter((item) => !item.hidden);
      const index = available.indexOf(tab);
      let next: HTMLElement;
      switch (event.key) {
        case 'ArrowLeft':
          next = available[(index + available.length - 1) % available.length];
          break;
        case 'ArrowRight':
          next = available[(index + 1) % available.length];
          break;
        case 'Home':
          next = available[0];
          break;
        case 'End':
          next = available[available.length - 1];
          break;
        default:
          return;
      }
      event.preventDefault();
      selectTab(next);
      next.focus();
    });
  }
  detailsForm.addEventListener('input', () => {
    dirty = true;
  });
  detailsForm.addEventListener('change', () => {
    dirty = true;
  });
  detailsForm.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('[data-playbook-add], [data-playbook-remove]'))
      dirty = true;
  });
  const cancel = async () => {
    if (writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (
      dirty &&
      !(await confirmRuleAction(
        'Descartar alterações?',
        'Os dados editados nesta tela serão descartados.',
        'Descartar',
      ))
    )
      return;
    if (inEditor(revision, activeWorkspace)) await leaveEditor();
  };
  document.getElementById('cancelRuleObjective').addEventListener('click', () => {
    if (existing) setStep(2);
    else void cancel();
  });
  document.getElementById('cancelRuleDetails').addEventListener('click', () => void cancel());
  objectiveForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const choice = (objectiveForm.querySelector(':checked') as unknown as HTMLInputElement)
      ?.value as AttendanceObjective;
    if (!choice || writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (choice !== objective) {
      const draft = readDetails();
      const losesValues = Object.entries(draft).some(
        ([key, value]) =>
          key !== 'faq_items' &&
          (key !== 'objections' || choice === 'support_triage') &&
          (Array.isArray(value) ? value.length > 0 : Boolean(value)),
      );
      if (
        objective &&
        losesValues &&
        !(await confirmRuleAction(
          'Trocar objetivo?',
          'Os campos específicos de “' +
            ruleDescriptions[objective].label +
            '” serão descartados. O nome, as perguntas frequentes e os ajustes da IA serão mantidos.' +
            (choice === 'support_triage' &&
            Array.isArray(draft.objections) &&
            draft.objections.length
              ? ' As objeções também serão descartadas.'
              : ''),
          'Trocar objetivo',
        ))
      )
        return;
      if (!inEditor(revision, activeWorkspace)) return;
      objective = choice;
      serviceCondition = 'paid';
      inferServiceCondition = false;
      renderDetails({ faq_items: draft.faq_items, objections: draft.objections });
      dirty = true;
    }
    setStep(2);
  });
  detailsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (writing) return;
    showError('');
    if (!validateDetailsForm()) return;
    if (catalogObjective(objective) && !fields.querySelector('[data-catalog-choice]:checked')) {
      showSection('ruleConfig');
      showError('Selecione pelo menos um item do catálogo.');
      fields.querySelector('[data-catalog-picker]')?.focus();
      return;
    }
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    const previous = existing;
    writing = true;
    save.disabled = true;
    remove.disabled = true;
    try {
      const definition = validateRuleDefinition(objective, readDetails());
      const payload = {
        ...definition,
        behavior: readBehavior(),
        name: nameInput.value.trim(),
        ...(previous ? { updated_at: previous.updated_at } : {}),
      };
      const send = (body: unknown) =>
        rulesApi.write(activeWorkspace, previous?.id, previous ? 'PATCH' : 'POST', body);
      let response = await send(payload);
      let result = await response.json();
      if (!current()) return;
      if (result.code === 'RULE_CONFIRMATION') {
        if (!(await confirmRuleImpact(result)) || !current()) return;
        response = await send({ ...payload, confirmation: result.confirmation });
        result = await response.json();
      }
      if (!current()) return;
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar a regra.');
      dirty = false;
      void loadOnboarding();
      const leaving = leaveEditor();
      showToast(previous ? 'Edição da regra concluída' : 'Criação da regra concluída');
      await leaving;
    } catch (error) {
      if (current()) showError(error.message);
    } finally {
      writing = false;
      save.disabled = false;
      remove.disabled = false;
    }
  });
  list.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest(
      '[data-rule-id]',
    ) as unknown as HTMLButtonElement;
    if (button && !writing) void openEditor({ ruleId: button.dataset.ruleId });
  });
  remove.addEventListener('click', async () => {
    if (writing || !existing) return;
    const rule = existing;
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    writing = true;
    try {
      if (!(await confirmDeletion(rule, rule.channels)) || !current()) return;
      remove.disabled = true;
      save.disabled = true;
      showError('');
      const payload = { updated_at: rule.updated_at };
      let response = await rulesApi.write(activeWorkspace, rule.id, 'DELETE', payload);
      let result = await response.json();
      if (!current()) return;
      if (result.code === 'RULE_DELETE_CONFIRMATION') {
        const serverChannels: RuleChannel[] = result.channels;
        const changed =
          serverChannels.length !== rule.channels.length ||
          serverChannels.some(
            (item) => !rule.channels.some((saved) => saved.channel === item.channel),
          );
        if (changed && (!(await confirmDeletion(rule, serverChannels)) || !current())) return;
        response = await rulesApi.write(activeWorkspace, rule.id, 'DELETE', {
          ...payload,
          confirmation: result.confirmation,
        });
        result = await response.json();
      }
      if (!current()) return;
      if (!response.ok) throw new Error(result.error || 'Não foi possível excluir a regra.');
      void loadOnboarding();
      await leaveEditor();
    } catch (error) {
      if (current()) showError(error.message);
    } finally {
      writing = false;
      remove.disabled = false;
      save.disabled = false;
    }
  });
}
