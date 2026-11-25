import { catalogApi } from './catalog-api';
import { catalogSelection } from '../catalog';
import { formatCatalogPrice, formatServicePrice } from '../catalog-price';
import type { SupportedChannel } from '../channels';
import { channelNames } from '../dashboard-navigation';
import { funnelDescriptions, funnelTextLimits as limits, playbookLimits, type AttendanceObjective, type FunnelBehavior, type FunnelChannel, type FunnelDetail, type ListedFunnel } from '../funnel-contract';
import { funnelWebUrl, validateFunnelBehavior, validateFunnelDefinition } from '../funnel-validation';
import { escapeHtml } from '../http';
import type { FormField } from './form-ui';
import { confirmFunnelAction, confirmFunnelImpact, funnelWorkspace, funnelsApi } from './funnels-api';
import { loadPlaybook, readPlaybook, setPlaybookTargets } from './studio-fields';

type Entry = { funnelId?: string; returnChannel?: SupportedChannel; createFunnel?: boolean; resumeCatalog?: boolean };
type Parts = Record<string, unknown>;

function editableFields(root: HTMLElement) {
  return Array.from(root.querySelectorAll('[name]')) as unknown as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
}

const overview = document.getElementById('funnelOverview');
const editor = document.getElementById('funnelEditor');
const objectiveForm = document.getElementById('funnelObjectiveForm') as HTMLFormElement;
const detailsForm = document.getElementById('funnelDetailsForm') as HTMLFormElement;
const heading = document.getElementById('funnelEditorHeading');
const identity = document.getElementById('funnelIdentity');
const fields = document.getElementById('funnelDetailsFields');
const replies = document.getElementById('funnelReplies');
const repliesTab = document.getElementById('funnelRepliesTab');
const tabs = Array.from(detailsForm?.querySelectorAll('[role="tab"]') ?? []) as unknown as HTMLElement[];
const behaviorFields = document.getElementById('funnelBehavior');
const pricingHandoffCard = behaviorFields?.querySelector('[data-pricing-handoff-card]') as unknown as HTMLElement | null;
function digitsOnly(event: Event) {
  const input = event.target as unknown as HTMLInputElement;
  const digits = input.value.replace(/\D+/g, '');
  if (input.value !== digits) input.value = digits;
}
behaviorFields?.querySelector('[name="response_delay_seconds"]')?.addEventListener('input', digitsOnly);
const failure = document.getElementById('funnelEditorError');
const save = document.getElementById('saveFunnel') as HTMLButtonElement;
const create = document.getElementById('createFunnel') as HTMLButtonElement;
const remove = document.getElementById('deleteFunnel') as HTMLButtonElement;
const table = document.getElementById('funnelTable');
const list = document.getElementById('funnelList');
const status = document.getElementById('funnelStatus');
const nameInput = detailsForm?.querySelector('[name="name"]') as unknown as HTMLInputElement;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });

let workspace = '';
let requestVersion = 0;
let editorVersion = 0;
let existing: FunnelDetail | undefined;
let origin: SupportedChannel | undefined;
let objective: AttendanceObjective | undefined;
let dirty = false;
let catalogMode = false;
let writing = false;
let serviceCondition: 'schedule_paid' | 'schedule_free' | 'both' = 'schedule_paid';
let selectedCatalogOrder: string[] = [];
let hasOnlyFreeServices = false;

const cardClasses = 'rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4';

function helpButton(title: string, text: string) {
  return `<button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre ${escapeHtml(title.toLocaleLowerCase('pt-BR'))}" data-pazo-help="${escapeHtml(text)}" data-pazo-help-hover>?</button>`;
}

function block(title: string, html: string, options: { help?: string; card?: boolean } = {}) {
  return `<section class="pazo-funnel-section space-y-3${options.card ? ' ' + cardClasses : ''}">
    <h3 class="flex items-center gap-1.5">${title}${options.help ? helpButton(title, options.help) : ''}</h3>${html}</section>`;
}

function inputField(key: string, label: string, limit: number, options: { required?: boolean; area?: boolean; maxWidth?: string } = {}) {
  const cls = options.maxWidth ? ` class="w-full ${options.maxWidth}"` : '';
  const common = `name="${key}" maxlength="${limit}" ${options.required ? 'required' : ''}${cls}`;
  const input = options.area ? `<textarea rows="3" ${common}></textarea>`
    : `<input type="text" ${common}>`;
  return `<label class="pazo-field">${label}${input}</label>`;
}

function group(key: keyof typeof playbookLimits, title: string, action: string, required = false, help?: string, card = false) {
  const helpBtn = help ? helpButton(title, help) : '';
  const cls = `pazo-funnel-section space-y-3${card ? ' ' + cardClasses : ''}`;
  return `<section data-playbook-group="${key}" data-required="${required}" class="${cls}">
    <h3 class="flex items-center gap-1.5">${title}${helpBtn}</h3>
    <p class="pazo-field-hint">${required ? 'De 1 a' : 'Até'} ${playbookLimits[key]} itens.</p>
    <div data-playbook-list class="space-y-2"></div>
    <button type="button" class="pazo-secondary" data-playbook-add>${action}</button>
  </section>`;
}

function fieldsFor(key: AttendanceObjective, legacyMeeting = false) {
  switch (key) {
    case 'schedule_paid': return block('Pagamento',
      (catalogMode ? '' : inputField('price', 'Valor do atendimento', limits.short, { required: true, maxWidth: 'max-w-md' }))
      + `<label class="pazo-field">Quando cobrar?
        <select name="charge_timing" required><option value="">Selecione</option><option value="antes">Cobrança no chat pela IA ou pela equipe</option><option value="na_hora">Na hora do atendimento presencial</option></select>
      </label>
      <p class="pazo-field-hint">Se escolher antes, a IA vai cobrar o pagamento através dos métodos configurados e a verificação do pagamento fica com você ou com a sua equipe.</p>`
      + `<div class="pazo-field"><span>Formas de pagamento (opcional)</span>
        <p class="pazo-field-hint">Se não selecionar nenhuma opção, a IA usa as formas de pagamento das Configurações do negócio.</p>
        <input type="hidden" name="payment_methods">
        <div data-funnel-payments class="flex flex-wrap gap-2 items-center"></div>
      </div>`);
    case 'schedule_free': return catalogMode ? '' : block('Convite', inputField('invite_text', 'Texto do convite ou da cortesia', limits.long, { required: true, area: true }));
    case 'qualify_handoff': return group('qualification_questions', 'Perguntas de qualificação', 'Adicionar pergunta', false,
      'Adicione pelo menos uma pergunta. A IA usa as respostas para decidir se o lead está pronto para seguir com o atendimento.', true) + block('Encaminhamento',
      `<div class="pazo-field"><select id="funnelAttendanceMode" name="attendance_mode" aria-label="Tipo de encaminhamento" required>
        <option value="">Selecione</option>
        <option value="chat">Transferir atendimento enviando um contato e pedindo para o lead enviar mensagem</option>
        <option value="local_agenda_with_room_link">Agendar reunião no Google Meet ou no Zoom</option>
        ${legacyMeeting ? '<option value="local_agenda">Agendar reunião na Agenda Pazo (configuração anterior)</option>' : ''}
      </select></div>
      <div data-qualification-phone-field hidden>
        <label class="pazo-field">WhatsApp para encaminhamento
          <input type="tel" name="whatsapp_phone" inputmode="numeric" pattern="[0-9]{10,13}" maxlength="16" autocomplete="off" class="w-full max-w-[15rem]" disabled>
        </label>
        <p data-qualification-phone-hint class="pazo-field-hint mt-1" hidden>Com o número em branco, a equipe assume neste mesmo chat.</p>
      </div>
      <div data-meeting-fields class="space-y-3" hidden>
        <div class="pazo-field" data-room-link hidden>
          <div class="flex items-center gap-1.5"><label for="funnelRoomLink">Link da sala de reunião</label>${helpButton('Link da sala de reunião',
            'A IA consulta as agendas individuais dos closers selecionados na Agenda Pazo para encontrar um horário livre.')}</div>
          <p id="funnelRoomLinkHint" class="pazo-field-hint">Cole o link da sua sala pessoal do Zoom ou o link de uma reunião futura do Google Meet que ainda estará válido na data do atendimento.</p>
          <input id="funnelRoomLink" type="url" name="room_link" maxlength="${limits.roomUrl}" placeholder="https://" aria-describedby="funnelRoomLinkHint" required>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="pazo-field">
            <div class="flex items-center gap-1.5"><label for="funnelMeetingService">Serviço</label>${helpButton('Serviço',
              'Cadastre a reunião como um serviço no catálogo e inclua os detalhes de como ela funciona. A IA usa essas informações para explicar a reunião ao lead.')}</div>
            <select id="funnelMeetingService" name="service_id" required><option value="">Selecione o serviço</option></select>
          </div>
          <div class="pazo-field" data-meeting-closers-field hidden>
            <span class="flex items-center gap-1.5">Closer${helpButton('Closer',
              'Selecione uma ou mais pessoas para realizar as reuniões. Cadastre cada uma como profissional na Agenda Pazo. A IA usa a disponibilidade de cada agenda para marcar a reunião.')}</span>
            <details class="pazo-funnel-closers" data-meeting-closers>
              <summary class="pazo-control-trigger"><span data-closer-summary>Selecione os closers</span><span aria-hidden="true">⌄</span></summary>
              <div data-closer-options class="space-y-2"><p class="pazo-field-hint">Carregando closers…</p></div>
            </details>
          </div>
          <label class="pazo-field" data-legacy-meeting-professional hidden>Closer
            <select name="professional_id" required><option value="">Selecione o closer</option></select>
          </label>
        </div>
        <p data-professionals-status class="pazo-field-hint" role="status"></p>
        <button type="button" class="pazo-text-button" data-refresh-professionals>Atualizar serviços e closers</button>
      </div>`, { card: true, help: 'Depois que o lead for qualificado, como você ou sua equipe vão assumir o atendimento?' })
      + `<div data-meeting-schedule hidden>${block('Como definir o dia e o horário da reunião?',
        `<div class="pazo-field"><select id="funnelMeetingPolicy" name="scheduling_policy" aria-label="Como definir o dia e o horário da reunião?" required>
          <option value="">Selecione</option>
          <option value="customer_preference">Perguntar o dia e o horário de preferência do lead e sugerir o próximo horário livre se estiver ocupado</option>
          <option value="earliest_available">Oferecer o horário livre mais próximo, pelo menos 3 horas após o lead concordar em prosseguir</option>
        </select></div>`, { card: true })}</div>`;
    case 'sell_link': return catalogMode ? '' : group('conversion_offers', 'Ofertas e links de pagamento', 'Adicionar oferta', true);
    case 'support_triage': return group('faq_items', 'Perguntas frequentes', 'Adicionar pergunta', true, undefined, true)
      + block('Encaminhamento', `<div class="pazo-field">
        <textarea name="escalation_rule" rows="3" maxlength="${limits.long}" aria-label="Situações de encaminhamento (opcional)"></textarea>
      </div>`, { card: true, help: 'Defina em quais situações a IA deve encaminhar o atendimento para você ou sua equipe.' });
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
  const progress = document.getElementById('funnelStep');
  progress.hidden = Boolean(existing);
  progress.textContent = 'Passo ' + step + ' de 2';
  heading.textContent = step === 1
    ? (existing ? 'Alterar objetivo' : 'Escolha o objetivo do funil')
    : (existing?.name || 'Configure o funil');
  remove.hidden = !existing || step !== 2;
  document.getElementById('cancelFunnelObjective').textContent = existing ? 'Voltar' : 'Cancelar';
  document.getElementById('continueFunnelObjective').textContent = existing ? 'Aplicar objetivo' : 'Continuar';
  document.getElementById('funnelBack').hidden = Boolean(existing);
  document.getElementById('changeFunnelObjective').hidden = !existing;
  save.textContent = existing ? 'Salvar alterações' : 'Criar funil';
  if (step === 2) showSection('funnelConfig');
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
  return Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map(input => Number(input.value));
}

function syncCloserSummary() {
  const names = Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map(input => input.closest('label').textContent.trim());
  fields.querySelector('[data-closer-summary]').textContent = names.join(', ') || 'Selecione os closers';
}

async function refreshMeetingOptions(initialService?: string, initialClosers?: number[] | null) {
  const service = fields.querySelector('[name="service_id"]') as unknown as HTMLSelectElement;
  const professional = fields.querySelector('[name="professional_id"]') as unknown as HTMLSelectElement;
  const closerOptions = fields.querySelector('[data-closer-options]');
  const hint = fields.querySelector('[data-professionals-status]');
  const refresh = fields.querySelector('[data-refresh-professionals]');
  const activeWorkspace = workspace;
  const selectedService = initialService ?? service.value;
  const preferredClosers = initialClosers === undefined ? selectedMeetingClosers() : initialClosers;
  const selectedProfessional = initialClosers?.[0] ? String(initialClosers[0]) : professional.value;
  refresh.disabled = true;
  hint.textContent = 'Carregando serviços e closers…';
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (funnelWorkspace() !== activeWorkspace || !service.isConnected) return;
    const choices = data.items.filter(item => item.kind === 'service' && item.eligible);
    service.replaceChildren(meetingOption(choices.length ? 'Selecione o serviço' : 'Nenhum serviço disponível', ''), ...choices.map(item =>
      meetingOption(item.name + ' · ' + item.duration, item.id)));
    service.value = choices.some(item => item.id === selectedService) ? selectedService : '';
    service.onchange = () => renderProfessionals(professional.value, selectedMeetingClosers());
    function renderProfessionals(preferred: string, selected: number[] | null) {
      const item = choices.find(option => option.id === service.value);
      const options = data.professionals.filter(pro => !item || item.professional_ids.includes(pro.id));
      professional.replaceChildren(meetingOption(options.length ? 'Selecione o closer' : 'Não há profissionais disponíveis', ''),
        ...options.map(pro => meetingOption(pro.name, String(pro.id))));
      professional.value = options.some(pro => String(pro.id) === preferred) ? preferred : '';
      closerOptions.innerHTML = options.length ? options.map(pro =>
        `<label class="pazo-checkbox-line"><input type="checkbox" name="professional_ids" value="${pro.id}"${selected === null || selected.includes(pro.id) ? ' checked' : ''}><span>${escapeHtml(pro.name)}</span></label>`).join('')
        : '<p class="pazo-field-hint">Não há profissionais disponíveis.</p>';
      const hidden = fields.querySelector('[data-meeting-closers-field]').hidden;
      for (const checkbox of closerOptions.querySelectorAll('input')) checkbox.disabled = hidden;
      syncCloserSummary();
      hint.textContent = !choices.length ? 'A reunião precisa de um serviço cadastrado.' : item && !options.length
        ? 'Vincule pelo menos um closer ao serviço no catálogo.' : '';
      window.pazoUI?.refresh();
    }
    renderProfessionals(selectedProfessional, preferredClosers);
  } catch (error) {
    if (service.isConnected && funnelWorkspace() === activeWorkspace) hint.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}

function catalogObjective(key?: AttendanceObjective) {
  return key === 'schedule_paid' || key === 'schedule_free' || key === 'sell_link';
}

function groupedObjective(key?: AttendanceObjective) {
  return key === 'schedule_free' ? 'schedule_paid' : key;
}

function readCatalogChoice(): Parts {
  const checked = new Map(Array.from(fields.querySelectorAll('[data-catalog-choice]:checked')).map(item => [item.value, item]));
  const ordered = selectedCatalogOrder.filter(id => checked.has(id));
  for (const id of checked.keys()) if (!ordered.includes(id)) ordered.push(id);
  if (objective !== 'sell_link') return { service_ids: ordered };
  return { products: ordered.map(id => ({
    id,
    guidance: checked.get(id).closest('li').querySelector('[data-catalog-guidance]').value.trim() || undefined,
  })) };
}

function renderCatalogOrder(picker: Element, nameById: Map<string, string>) {
  const container = picker.querySelector('[data-catalog-order]');
  if (!container) return;
  if (selectedCatalogOrder.length < 2) {
    container.innerHTML = '';
    container.hidden = true;
    return;
  }
  container.hidden = false;
  container.innerHTML = `<p class="pazo-field-hint font-semibold">Ordem de preferência para a IA oferecer</p>`
    + selectedCatalogOrder.map((id, index) => `<div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[var(--pazo-line)] text-xs">
      <span><strong>${index + 1}º</strong> ${escapeHtml(nameById.get(id) ?? id)}</span>
      <span class="flex items-center gap-1">
        <button type="button" class="pazo-secondary px-2 py-0.5 text-xs" data-order-move="-1" data-order-id="${escapeHtml(id)}" aria-label="Subir ${escapeHtml(nameById.get(id) ?? id)}"${index === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="pazo-secondary px-2 py-0.5 text-xs" data-order-move="1" data-order-id="${escapeHtml(id)}" aria-label="Descer ${escapeHtml(nameById.get(id) ?? id)}"${index === selectedCatalogOrder.length - 1 ? ' disabled' : ''}>↓</button>
      </span>
    </div>`).join('');
}

async function renderCatalogChoices(saved: Parts) {
  const picker = fields.querySelector('[data-catalog-picker]');
  if (!picker) return;
  const service = objective !== 'sell_link';
  const expectedPrice = objective === 'schedule_paid' ? 'paid' : 'free';
  const selected = new Map<string, string>(service
    ? ((saved.service_ids as string[]) ?? []).map(id => [id, ''])
    : ((saved.products as { id: string; guidance?: string }[]) ?? []).map(item => [item.id, item.guidance ?? '']));
  const activeWorkspace = workspace;
  picker.textContent = 'Carregando catálogo…';
  const create = () => selectNavigationTab(service ? 'catalogo/servicos' : 'catalogo/produtos',
    { createCatalogItem: true, returnToFunnel: true, servicePricing: service ? expectedPrice : undefined });
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (!picker.isConnected || activeWorkspace !== funnelWorkspace()) return;
    const both = service && serviceCondition === 'both';
    const matches = data.items.filter(item => item.eligible && (service
      ? item.kind === 'service' && (both || item.pricing === expectedPrice) : item.kind === 'physical' || item.kind === 'digital'));
    const choices = matches.map(item => ({
      id: item.id, name: item.name, details: [service ? item.duration : item.kind === 'physical' ? 'Físico' : 'Digital',
        both ? (item.pricing === 'free' ? 'Gratuito' : 'Pago') : '',
        service ? formatServicePrice(item) : formatCatalogPrice(item)].filter(Boolean).join(' · '),
    }));
    for (const id of selected.keys()) {
      if (!choices.some(item => item.id === id)) {
        choices.push({ id, name: data.items.find(item => item.id === id)?.name ?? 'Item removido', details: 'Indisponível. Desmarque para salvar.' });
      }
    }
    const nameById = new Map(choices.map(item => [item.id, item.name]));
    selectedCatalogOrder = Array.from(selected.keys());
    picker.innerHTML = (choices.length ? '<ul class="pazo-catalog-choice-list">' + choices.map(item =>
      `<li><label class="pazo-checkbox-line"><input type="checkbox" data-catalog-choice value="${escapeHtml(item.id)}"${selected.has(item.id) ? ' checked' : ''}>
        <span><strong>${escapeHtml(item.name)}</strong>${item.details ? '<small>' + escapeHtml(item.details) + '</small>' : ''}</span></label>
      ${service ? '' : `<label class="pazo-field" data-catalog-item-instructions${selected.has(item.id) ? '' : ' hidden'}>Quando oferecer (opcional)
         <textarea data-catalog-guidance maxlength="${limits.guidance}" rows="2">${escapeHtml(selected.get(item.id) ?? '')}</textarea></label>`}</li>`
    ).join('') + '</ul><div data-catalog-order class="space-y-1.5 mt-3" hidden></div>'
      : '<p class="pazo-description">' + (service ? 'Nenhum serviço disponível para esta condição.' : 'Nenhum produto pronto para uso em funis.') + '</p>')
      + (!matches.length ? `<button type="button" class="pazo-text-button" data-catalog-new>Cadastrar ${service ? 'serviço' : 'produto'}</button>` : '');
    const pricingById = new Map(matches.map(item => [item.id, item.pricing]));
    const syncTargets = () => {
      const checked = Array.from(picker.querySelectorAll('[data-catalog-choice]:checked')) as unknown as HTMLInputElement[];
      hasOnlyFreeServices = service && checked.length > 0 && checked.every(el => pricingById.get(el.value) === 'free');
      syncBehaviorVisibility();
      setPlaybookTargets(detailsForm, checked.map(el => ({ id: el.value, name: nameById.get(el.value) ?? el.value })));
    };
    renderCatalogOrder(picker, nameById);
    syncTargets();
    picker.querySelector('[data-catalog-new]')?.addEventListener('click', create);
    picker.addEventListener('change', event => {
      const field = event.target as unknown as HTMLInputElement;
      if (field.matches('[data-catalog-choice]')) {
        if (field.checked) {
          if (!selectedCatalogOrder.includes(field.value)) selectedCatalogOrder.push(field.value);
        } else {
          selectedCatalogOrder = selectedCatalogOrder.filter(id => id !== field.value);
        }
        renderCatalogOrder(picker, nameById);
        syncTargets();
        const instructions = field.closest('li')?.querySelector('[data-catalog-item-instructions]');
        if (instructions) instructions.hidden = !field.checked;
      }
    });
    picker.addEventListener('click', event => {
      const btn = (event.target as Element).closest('[data-order-move]') as unknown as HTMLElement | null;
      if (!btn) return;
      const id = btn.dataset.orderId!;
      const delta = Number(btn.dataset.orderMove);
      const index = selectedCatalogOrder.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= selectedCatalogOrder.length) return;
      [selectedCatalogOrder[index], selectedCatalogOrder[target]] = [selectedCatalogOrder[target], selectedCatalogOrder[index]];
      dirty = true;
      renderCatalogOrder(picker, nameById);
    });
  } catch (error) {
    if (picker.isConnected && activeWorkspace === funnelWorkspace()) picker.textContent = error.message;
  }
}

function catalogFields() {
  const service = objective !== 'sell_link';
  return block(service ? 'Quais serviços serão oferecidos nesse funil?' : 'Quais produtos serão oferecidos?',
    (service ? `<label class="pazo-field">Condição
      <select id="funnelServicePricing"><option value="schedule_paid">Pago</option><option value="schedule_free">Gratuito</option><option value="both">Os dois</option></select>
    </label>` : '') + '<div data-catalog-picker class="space-y-2" tabindex="-1" role="group" aria-label="Itens do catálogo"></div>');
}

function renderFunnelPayments(savedValue: string) {
  const container = fields.querySelector('[data-funnel-payments]');
  const hiddenInput = fields.querySelector('input[name="payment_methods"]') as unknown as HTMLInputElement | null;
  if (!container || !hiddenInput) return;
  const options = ['Pix', 'Dinheiro', 'Cartão de Débito', 'Cartão de Crédito à vista', 'Parcelamento no Cartão'];
  const installments = ['Até 2x', 'Até 3x', 'Até 6x', 'Até 10x', 'Até 12x', 'Até 18x', 'Até 24x'];
  const install = installments.find(v => savedValue.includes(`Parcelamento no Cartão (${v})`)) || 'Até 3x';
  const normalized = savedValue.replace(/Parcelamento no Cartão \(Até \d+x\)/, 'Parcelamento no Cartão');
  const selected = new Set(normalized.split(' | ').map(v => v.trim()).filter(Boolean));
  container.innerHTML = options.map(opt => `<label class="pazo-checkbox-line"><input type="checkbox" value="${escapeHtml(opt)}"${selected.has(opt) ? ' checked' : ''}><span>${escapeHtml(opt)}</span></label>`).join('')
    + `<label class="inline-flex items-center gap-1.5 text-xs">Parcelas <select data-funnel-installments>${installments.map(v => `<option${v === install ? ' selected' : ''}>${v}</option>`).join('')}</select></label>`;
  const select = container.querySelector('[data-funnel-installments]') as unknown as HTMLSelectElement;
  const sync = () => {
    const checks = Array.from(container.querySelectorAll('input[type="checkbox"]')) as unknown as HTMLInputElement[];
    select.disabled = !checks.some(el => el.checked && el.value === 'Parcelamento no Cartão');
    hiddenInput.value = checks.filter(el => el.checked).map(el => el.value === 'Parcelamento no Cartão' ? `${el.value} (${select.value})` : el.value).join(' | ');
  };
  container.addEventListener('change', sync);
  sync();
}

function renderDetails(saved: Parts) {
  const supportsReplies = objective !== 'support_triage';
  const qualifying = objective === 'qualify_handoff';
  for (const className of cardClasses.split(' ')) identity.classList.toggle(className, qualifying);
  fields.classList.toggle('space-y-4', qualifying || objective === 'support_triage');
  hasOnlyFreeServices = false;
  syncBehaviorVisibility();
  document.getElementById('funnelCurrentObjective').textContent = catalogMode
    ? objective === 'sell_link' ? 'Vender produto' : 'Agendar serviço' : funnelDescriptions[objective].label;
  repliesTab.hidden = !supportsReplies;
  fields.innerHTML = (catalogMode ? catalogFields() : catalogObjective(objective) && existing
    ? '<button type="button" class="pazo-secondary" data-link-catalog>Vincular ao catálogo</button>' : '') + fieldsFor(objective, saved.attendance_mode === 'local_agenda');
  const pricing = fields.querySelector('#funnelServicePricing');
  if (pricing) {
    if (objective === 'schedule_free') serviceCondition = 'schedule_free';
    else if (serviceCondition === 'schedule_free') serviceCondition = 'schedule_paid';
    pricing.value = serviceCondition;
    pricing.addEventListener('change', () => {
      const draft = readDetails();
      serviceCondition = pricing.value as 'schedule_paid' | 'schedule_free' | 'both';
      objective = serviceCondition === 'schedule_free' ? 'schedule_free' : 'schedule_paid';
      delete draft.service_ids;
      renderDetails(draft);
      fields.querySelector('#funnelServicePricing')?.focus();
    });
  }
  renderFunnelPayments(typeof saved.payment_methods === 'string' ? saved.payment_methods : '');
  fields.querySelector('[data-link-catalog]')?.addEventListener('click', async () => {
    if (writing) return;
    const version = editorVersion;
    if (!await confirmFunnelAction('Vincular ao catálogo?', 'Selecione os itens e revise os preços e links antes de salvar. A configuração anterior continua em uso até você salvar.', 'Selecionar itens')
      || !inEditor(version, workspace)) return;
    const draft = readDetails();
    catalogMode = true;
    dirty = true;
    renderDetails(draft);
    fields.querySelector('#funnelServicePricing, [data-catalog-picker]')?.focus();
  });
  if (catalogMode) void renderCatalogChoices(saved);
  const faqHelp = 'Preencha com perguntas que são feitas com frequência sobre os serviços ou produtos deste funil.\n\nA IA usa essas respostas como base quando o cliente perguntar, adaptando a forma de falar ao contexto da conversa (sem precisar repetir palavra por palavra).';
  const objectionsHelp = 'Adicione objeções que podem aparecer sobre os serviços ou produtos cadastrados e descreva como você quer que sejam conduzidas.\n\nA IA usa a sua orientação como abordagem principal para responder o lead. Caso não surta efeito, ela pode ajustar a estratégia para tentar avançar na conversa.';
  replies.innerHTML = supportsReplies
    ? group('faq_items', 'Perguntas frequentes', 'Adicionar pergunta', false, faqHelp, true)
      + group('objections', 'Objeções', 'Adicionar objeção', false, objectionsHelp, true)
    : '';
  loadPlaybook(detailsForm, saved);
  for (const input of editableFields(fields)) {
    const value = saved[input.name];
    if (value === undefined) continue;
    if (!['service_id', 'professional_id'].includes(input.name)) input.value = String(value);
  }
  const mode = fields.querySelector('[name="attendance_mode"]') as unknown as HTMLSelectElement;
  if (mode) {
    const phoneField = fields.querySelector('[data-qualification-phone-field]') as unknown as HTMLElement;
    const phone = phoneField.querySelector('input') as unknown as HTMLInputElement;
    const meeting = fields.querySelector('[data-meeting-fields]') as unknown as HTMLElement;
    const room = meeting.querySelector('[data-room-link]') as unknown as HTMLElement;
    const closers = meeting.querySelector('[data-meeting-closers-field]') as unknown as HTMLElement;
    const legacyCloser = meeting.querySelector('[data-legacy-meeting-professional]') as unknown as HTMLElement;
    const schedule = fields.querySelector('[data-meeting-schedule]') as unknown as HTMLElement;
    const policy = schedule.querySelector('select') as unknown as HTMLSelectElement;
    if (saved.attendance_mode === 'local_agenda_with_room_link' && saved.scheduling_policy === undefined) policy.value = 'customer_preference';
    const previousChatWithoutPhone = existing?.objective_type === 'qualify_handoff'
      && existing.steps.attendance_mode === 'chat' && !existing.steps.whatsapp_phone;
    if (previousChatWithoutPhone) {
      const hint = phoneField.querySelector('[data-qualification-phone-hint]') as unknown as HTMLElement;
      hint.id = 'funnelQualificationPhoneHint';
      hint.hidden = false;
      phone.setAttribute('aria-describedby', hint.id);
    }
    let loaded = false;
    function syncMode() {
      phoneField.hidden = mode.value !== 'chat';
      phone.disabled = phoneField.hidden;
      phone.required = !phone.disabled && !previousChatWithoutPhone;
      meeting.hidden = !mode.value || mode.value === 'chat';
      const online = mode.value === 'local_agenda_with_room_link';
      room.hidden = closers.hidden = schedule.hidden = !online;
      legacyCloser.hidden = mode.value !== 'local_agenda';
      policy.disabled = !online;
      for (const input of editableFields(meeting)) {
        input.disabled = meeting.hidden || (input.name === 'professional_id' ? legacyCloser.hidden : input.name !== 'service_id' && !online);
      }
      if (!meeting.hidden && !loaded) {
        loaded = true;
        const initialClosers = Array.isArray(saved.professional_ids) ? saved.professional_ids
          : typeof saved.professional_id === 'number' ? [saved.professional_id]
          : saved.attendance_mode === 'local_agenda_with_room_link' ? null : [];
        void refreshMeetingOptions(typeof saved.service_id === 'string' ? saved.service_id : '', initialClosers);
      }
      window.pazoUI?.refresh();
    }
    phone.addEventListener('input', digitsOnly);
    mode.addEventListener('change', syncMode);
    closers.addEventListener('change', syncCloserSummary);
    fields.querySelector('[data-refresh-professionals]').addEventListener('click', () => void refreshMeetingOptions());
    syncMode();
  }
}

function readDetails() {
  const steps: Parts = { ...readPlaybook(detailsForm), ...(catalogMode ? readCatalogChoice() : {}) };
  for (const field of editableFields(fields)) {
    if (field.disabled || field.name === 'professional_ids') continue;
    steps[field.name] = field.name === 'professional_id' ? (field.value ? Number(field.value) : null) : field.value.trim();
  }
  if (steps.attendance_mode === 'local_agenda_with_room_link') steps.professional_ids = selectedMeetingClosers();
  return steps;
}

function syncVoiceFields() {
  const voiceSelect = behaviorFields?.querySelector('[name="voice_replies"]') as unknown as HTMLSelectElement | null;
  const pctField = behaviorFields?.querySelector('[data-voice-percentage-field]') as unknown as HTMLElement | null;
  const pctSelect = behaviorFields?.querySelector('[name="voice_reply_percentage"]') as unknown as HTMLSelectElement | null;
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
  pricingHandoffCard.querySelector('legend').textContent = support ? 'Encaminhamento' : 'Preços e encaminhamento';
  const container = pricingHandoffCard.querySelector('[data-pricing-behavior-field]') as unknown as HTMLElement | null;
  if (!container) return;
  const hidePricing = hideCard || support || objective === 'schedule_free' || (objective === 'schedule_paid' && catalogMode && hasOnlyFreeServices);
  container.hidden = hidePricing;
  const options = objective === 'sell_link' ? 'product' : 'general';
  for (const label of Array.from(container.querySelectorAll('[data-pricing-options]')) as unknown as HTMLElement[]) {
    label.hidden = label.dataset.pricingOptions !== options;
    label.querySelector('select').disabled = hidePricing || label.hidden;
  }
  syncHandoffFields();
}

function syncHandoffFields() {
  const fallbackSelect = behaviorFields?.querySelector('[name="unfilled_fallback"]') as unknown as HTMLSelectElement | null;
  const phoneField = behaviorFields?.querySelector('[data-handoff-phone-field]') as unknown as HTMLElement | null;
  const phoneInput = phoneField?.querySelector('[name="handoff_phone"]') as unknown as HTMLInputElement | null;
  if (!fallbackSelect || !phoneField || !phoneInput) return;
  fallbackSelect.disabled = Boolean(pricingHandoffCard?.hidden);
  const showPhone = !fallbackSelect.disabled && fallbackSelect.value === 'contato_suporte';
  phoneField.hidden = !showPhone;
  phoneInput.disabled = !showPhone;
  phoneInput.required = showPhone;
}

behaviorFields?.querySelector('[name="voice_replies"]')?.addEventListener('change', syncVoiceFields);
behaviorFields?.querySelector('[name="unfilled_fallback"]')?.addEventListener('change', syncHandoffFields);
behaviorFields?.querySelector('[name="handoff_phone"]')?.addEventListener('input', digitsOnly);

function loadBehavior(behavior: FunnelBehavior = {}) {
  for (const field of editableFields(behaviorFields)) {
    const value = behavior[field.name as keyof FunnelBehavior];
    if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = value === true;
    else if (field.name === 'voice_replies') field.value = value === true ? 'true' : '';
    else if (field.name === 'price_strategy' && field instanceof HTMLSelectElement) {
      field.value = Array.from(field.options).some(option => option.value === value) ? String(value) : 'direto';
    } else if (field.name === 'unfilled_fallback') field.value = value === 'contato_suporte' ? 'contato_suporte' : 'aguardar_especialista';
    else field.value = value === undefined ? '' : String(value);
  }
  syncVoiceFields();
  syncBehaviorVisibility();
}

function readBehavior() {
  const saved = existing?.behavior;
  const values: Parts = pricingHandoffCard?.hidden && saved ? {
    price_strategy: saved.price_strategy, unfilled_fallback: saved.unfilled_fallback, handoff_phone: saved.handoff_phone,
  } : {};
  if (objective === 'support_triage' && existing?.objective_type === objective) values.price_strategy = saved?.price_strategy;
  for (const field of editableFields(behaviorFields)) {
    if (field.disabled) continue;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      if (field.checked) values[field.name] = true;
    } else if (field.name === 'voice_replies') {
      if (field.value === 'true') values.voice_replies = true;
    } else if (field.value.trim()) {
      values[field.name] = field.name === 'response_delay_seconds' || field.name === 'voice_reply_percentage'
        || (field instanceof HTMLInputElement && field.type === 'number')
        ? Number(field.value.trim()) : field.value;
    }
  }
  return validateFunnelBehavior(values);
}

function showDirectoryStatus(message: string) {
  status.textContent = message;
  status.hidden = !message;
}

function renderList(records: ListedFunnel[]) {
  const sorted = [...records].sort((a, b) => collator.compare(a.name, b.name));
  list.innerHTML = sorted.map(funnel => `<tr role="row">
    <th scope="row" role="rowheader">
      <button class="pazo-funnel-name" type="button" data-funnel-id="${escapeHtml(funnel.id)}">${escapeHtml(funnel.name)}</button>
    </th>
    <td role="cell">${funnelDescriptions[funnel.objective_type].label}</td>
    <td role="cell"><div class="pazo-funnel-channels">${funnel.channels.length
      ? funnel.channels.map(({ channel, enabled }) => `<span><strong>${channelNames[channel]}</strong> · IA ${enabled ? 'habilitada' : 'desabilitada'}</span>`).join('')
      : 'Sem canal vinculado'}</div></td>
  </tr>`).join('');
  table.hidden = !records.length;
  showDirectoryStatus(records.length ? '' : 'Nenhum funil cadastrado.');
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
  showDirectoryStatus('Carregando funis…');
  table.hidden = true;
  list.replaceChildren();
  const current = () => requestVersion === revision && funnelWorkspace() === activeWorkspace
    && document.body.dataset.view === 'funis';
  try {
    const result = await funnelsApi.list(activeWorkspace);
    if (!current()) return;
    window.refreshFunnelOptions?.(result);
    window.refreshSimulationFunnels?.(result);
    renderList(result);
  } catch (error) {
    if (current()) showDirectoryStatus(error.message);
  }
  if (focusId !== undefined && current()) {
    const opener = (Array.from(list.querySelectorAll('[data-funnel-id]')) as unknown as HTMLElement[])
      .find(button => button.dataset.funnelId === focusId);
    (opener || create).focus();
  }
}

function inEditor(revision: number, activeWorkspace: string) {
  return revision === editorVersion && funnelWorkspace() === activeWorkspace && document.body.dataset.view === 'funis';
}

async function openEditor(options: Entry = {}) {
  const activeWorkspace = workspace;
  const revision = ++editorVersion;
  ++requestVersion;
  const funnelId = options.funnelId;
  overview.hidden = false;
  editor.hidden = true;
  if (funnelId) showDirectoryStatus('Carregando funil…');
  try {
    const result = funnelId ? await funnelsApi.get(activeWorkspace, funnelId) : undefined;
    if (!inEditor(revision, activeWorkspace)) return;
    existing = result;
    origin = existing ? options.returnChannel : undefined;
    objective = existing?.objective_type;
    catalogMode = catalogObjective(existing?.objective_type) && Boolean(catalogSelection(existing));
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
  for (const input of editableFields(objectiveForm) as HTMLInputElement[]) input.checked = input.value === groupedObjective(objective);
  setStep(1);
}

function leaveEditor() {
  if (origin) {
    const channel = origin;
    ++editorVersion;
    editor.hidden = true;
    origin = undefined;
    selectNavigationTab('atendimento-ia', { returnChannel: channel, focus: 'channelFunnel' + (channel === 'instagram' ? '-instagram' : '') });
    return;
  }
  return loadDirectory(existing?.id ?? '');
}

function fieldProblem(field: FormField) {
  const value = field.value.trim();
  if (field.required && !value) return 'Preencha este campo.';
  if (value && field instanceof HTMLInputElement && field.type === 'url' && !funnelWebUrl(value, field.maxLength)) {
    return 'Informe um link HTTP ou HTTPS válido.';
  }
  return '';
}

function validateDetailsForm() {
  const inputs = Array.from(detailsForm.querySelectorAll('input, select, textarea')) as unknown as FormField[];
  for (const field of inputs) {
    if (!field.willValidate) continue;
    const message = fieldProblem(field);
    if (field.validity.valid && !message) continue;
    showSection(field.closest('[role="tabpanel"]').id);
    if (!field.validity.valid) return window.pazoUI.validateField(field);
    return window.pazoUI.showFieldErrors([{ field, message, resolved: () => !fieldProblem(field) }]);
  }
  return true;
}

async function confirmDeletion(funnel: FunnelDetail, channels: FunnelChannel[]) {
  if (!channels.length) {
    return confirmFunnelAction('Excluir funil?', 'O funil “' + funnel.name + '” será excluído.', 'Excluir funil', remove);
  }
  const names = channels.map(item => channelNames[item.channel]).join(' e ');
  return confirmFunnelAction('Excluir funil vinculado?', 'Este funil está vinculado a ' + names
    + '. Excluí-lo vai desvincular o funil e pausar o atendimento automático nesses canais.', 'Excluir funil', remove);
}

window.loadFunnelsView = (options: Entry = {}) => {
  const scope = funnelWorkspace();
  if (!overview || !scope) return;
  if (scope !== workspace) {
    workspace = scope;
    editor.hidden = true;
    table.hidden = true;
    list.replaceChildren();
    showDirectoryStatus('');
  }
  if (options.resumeCatalog && !editor.hidden && scope === workspace && fields.querySelector('[name="service_id"]')) {
    return refreshMeetingOptions();
  }
  if (options.resumeCatalog && !editor.hidden && catalogMode && scope === workspace) {
    const saved = readCatalogChoice();
    const picker = fields.querySelector('[data-catalog-picker]');
    if (picker) {
      picker.replaceWith(picker.cloneNode(false));
      return renderCatalogChoices(saved);
    }
  }
  if (options.createFunnel || options.funnelId) return openEditor(options);
  return loadDirectory();
};

if (overview) {
  create.addEventListener('click', () => { if (!writing) selectNavigationTab('funis', { createFunnel: true }); });
  for (const id of ['funnelBack', 'changeFunnelObjective']) {
    document.getElementById(id).addEventListener('click', () => { if (!writing) showObjectivePicker(); });
  }
  for (const tab of tabs) {
    const selectTab = (next: HTMLElement) => showSection(next.getAttribute('aria-controls'));
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event: KeyboardEvent) => {
      const available = tabs.filter(item => !item.hidden);
      const index = available.indexOf(tab);
      let next: HTMLElement;
      switch (event.key) {
        case 'ArrowLeft': next = available[(index + available.length - 1) % available.length]; break;
        case 'ArrowRight': next = available[(index + 1) % available.length]; break;
        case 'Home': next = available[0]; break;
        case 'End': next = available[available.length - 1]; break;
        default: return;
      }
      event.preventDefault();
      selectTab(next);
      next.focus();
    });
  }
  detailsForm.addEventListener('input', () => { dirty = true; });
  detailsForm.addEventListener('change', () => { dirty = true; });
  detailsForm.addEventListener('click', event => {
    if ((event.target as HTMLElement).closest('[data-playbook-add], [data-playbook-remove]')) dirty = true;
  });
  const cancel = async () => {
    if (writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (dirty && !await confirmFunnelAction('Descartar alterações?', 'Os dados editados nesta tela serão descartados.', 'Descartar')) return;
    if (inEditor(revision, activeWorkspace)) await leaveEditor();
  };
  document.getElementById('cancelFunnelObjective').addEventListener('click', () => {
    if (existing) setStep(2);
    else void cancel();
  });
  document.getElementById('cancelFunnelDetails').addEventListener('click', () => void cancel());
  objectiveForm.addEventListener('submit', async event => {
    event.preventDefault();
    const choice = (objectiveForm.querySelector(':checked') as unknown as HTMLInputElement)?.value as AttendanceObjective;
    if (!choice || writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (choice !== groupedObjective(objective)) {
      const draft = readDetails();
      const losesValues = Object.entries(draft).some(([key, value]) => key !== 'faq_items'
        && (key !== 'objections' || choice === 'support_triage')
        && (Array.isArray(value) ? value.length > 0 : Boolean(value)));
      if (objective && losesValues && !await confirmFunnelAction('Trocar objetivo?',
        'Os campos específicos de “' + funnelDescriptions[objective].label + '” serão descartados. O nome, as perguntas frequentes e os ajustes da IA serão mantidos.'
        + (choice === 'support_triage' && Array.isArray(draft.objections) && draft.objections.length ? ' As objeções também serão descartadas.' : ''),
        'Trocar objetivo')) return;
      if (!inEditor(revision, activeWorkspace)) return;
      objective = choice;
      catalogMode = Boolean(catalogObjective(choice));
      renderDetails({ faq_items: draft.faq_items, objections: draft.objections });
      dirty = true;
    }
    setStep(2);
  });
  detailsForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (writing) return;
    showError('');
    if (!validateDetailsForm()) return;
    if (catalogMode && !fields.querySelector('[data-catalog-choice]:checked')) {
      showSection('funnelConfig');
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
      const definition = validateFunnelDefinition(objective, readDetails());
      const payload = { ...definition, behavior: readBehavior(), name: nameInput.value.trim(),
        ...(previous ? { updated_at: previous.updated_at } : {}) };
      const send = (body: unknown) => funnelsApi.write(activeWorkspace, previous?.id, previous ? 'PATCH' : 'POST', body);
      let response = await send(payload);
      let result = await response.json();
      if (!current()) return;
      if (result.code === 'FUNNEL_CONFIRMATION') {
        if (!await confirmFunnelImpact(result) || !current()) return;
        response = await send({ ...payload, confirmation: result.confirmation });
        result = await response.json();
      }
      if (!current()) return;
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar o funil.');
      dirty = false;
      void loadOnboarding();
      const leaving = leaveEditor();
      showToast(previous ? 'Edição do funil concluída' : 'Criação do funil concluída');
      await leaving;
    } catch (error) {
      if (current()) showError(error.message);
    } finally {
      writing = false;
      save.disabled = false;
      remove.disabled = false;
    }
  });
  list.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest('[data-funnel-id]') as unknown as HTMLButtonElement;
    if (button && !writing) void openEditor({ funnelId: button.dataset.funnelId });
  });
  remove.addEventListener('click', async () => {
    if (writing || !existing) return;
    const funnel = existing;
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    writing = true;
    try {
      if (!await confirmDeletion(funnel, funnel.channels) || !current()) return;
      remove.disabled = true;
      save.disabled = true;
      showError('');
      const payload = { updated_at: funnel.updated_at };
      let response = await funnelsApi.write(activeWorkspace, funnel.id, 'DELETE', payload);
      let result = await response.json();
      if (!current()) return;
      if (result.code === 'FUNNEL_DELETE_CONFIRMATION') {
        const serverChannels: FunnelChannel[] = result.channels;
        const changed = serverChannels.length !== funnel.channels.length
          || serverChannels.some(item => !funnel.channels.some(saved => saved.channel === item.channel));
        if (changed && (!await confirmDeletion(funnel, serverChannels) || !current())) return;
        response = await funnelsApi.write(activeWorkspace, funnel.id, 'DELETE', { ...payload, confirmation: result.confirmation });
        result = await response.json();
      }
      if (!current()) return;
      if (!response.ok) throw new Error(result.error || 'Não foi possível excluir o funil.');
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
