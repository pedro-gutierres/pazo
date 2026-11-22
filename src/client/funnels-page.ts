import type { SupportedChannel } from '../channels';
import { channelNames } from '../dashboard-navigation';
import { durationMinutes } from '../dates';
import { funnelDescriptions, funnelTextLimits as limits, playbookLimits, type AttendanceObjective, type FunnelBehavior, type FunnelChannel, type FunnelDetail, type ListedFunnel } from '../funnel-contract';
import { validateFunnelBehavior, validateFunnelDefinition } from '../funnel-validation';
import { escapeHtml } from '../http';
import { confirmFunnelAction, confirmFunnelImpact, funnelWorkspace, funnelsApi } from './funnels-api';
import { loadPlaybook, readPlaybook } from './studio-fields';

type Entry = { funnelId?: string; returnChannel?: SupportedChannel; createFunnel?: boolean };
type Parts = Record<string, unknown>;

function editableFields(root: HTMLElement) {
  return Array.from(root.querySelectorAll('[name]')) as unknown as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
}

const directory = document.getElementById('funnelDirectory');
const channelControls = document.getElementById('funnelChannels');
const editor = document.getElementById('funnelEditor');
const objectiveForm = document.getElementById('funnelObjectiveForm') as HTMLFormElement;
const detailsForm = document.getElementById('funnelDetailsForm') as HTMLFormElement;
const heading = document.getElementById('funnelEditorHeading');
const fields = document.getElementById('funnelDetailsFields');
const behaviorFields = document.getElementById('funnelBehavior') as unknown as HTMLDetailsElement;
const failure = document.getElementById('funnelEditorError');
const save = document.getElementById('saveFunnel') as HTMLButtonElement;
const list = document.getElementById('funnelList');
const notice = document.getElementById('funnelNotice');
const status = document.getElementById('funnelStatus');
const nameInput = detailsForm?.querySelector('[name="name"]') as unknown as HTMLInputElement;

let workspace = '';
let requestVersion = 0;
let editorVersion = 0;
let existing: FunnelDetail | undefined;
let origin: SupportedChannel | undefined;
let objective: AttendanceObjective | undefined;
let records: ListedFunnel[] = [];
let dirty = false;
let writing = false;

const block = (html: string) => '<div class="pazo-card space-y-3">' + html + '</div>';

function inputField(key: string, label: string, limit: number, options: { required?: boolean; area?: boolean; url?: boolean } = {}) {
  const common = `name="${key}" maxlength="${limit}" ${options.required ? 'required' : ''}`;
  const input = options.area ? `<textarea rows="3" ${common}></textarea>`
    : `<input type="${options.url ? 'url' : 'text'}" ${common}${options.url ? ' placeholder="https://"' : ''}>`;
  return `<label class="pazo-field">${label}${input}</label>`;
}

function group(key: keyof typeof playbookLimits, title: string, action: string, required = false) {
  return block(`<section data-playbook-group="${key}" data-required="${required}" class="space-y-3">
    <h3 class="font-semibold">${title}</h3>
    <p class="pazo-field-hint">${required ? 'De 1 a' : 'Até'} ${playbookLimits[key]} itens.</p>
    <div data-playbook-list class="space-y-2"></div>
    <button type="button" class="pazo-secondary" data-playbook-add>${action}</button>
  </section>`);
}

function fieldsFor(key: AttendanceObjective) {
  switch (key) {
    case 'schedule_paid': return block(
      inputField('price', 'Valor do atendimento', limits.short, { required: true })
      + `<label class="pazo-field">Quando cobrar?
        <select name="charge_timing" required><option value="">Selecione</option><option value="antes">Antes do atendimento</option><option value="na_hora">Na hora do atendimento</option></select>
      </label>
      <p class="pazo-field-hint">Se escolher Antes, a IA apresenta as condições e aguarda o aceite para reservar. A cobrança fica com sua equipe.</p>`
      + inputField('payment_methods', 'Formas de pagamento (opcional)', limits.long, { area: true })
      + inputField('delay_tolerance', 'Política de atrasos e faltas (opcional)', limits.long, { area: true }));
    case 'schedule_free': return block(inputField('invite_text', 'Texto do convite ou da cortesia', limits.long, { required: true, area: true }));
    case 'qualify_handoff': return group('qualification_questions', 'Perguntas de qualificação', 'Adicionar pergunta', true) + block(
      `<label class="pazo-field">Como a equipe assume o atendimento?
        <select name="attendance_mode" required>
          <option value="">Selecione</option>
          <option value="chat">Transferir a conversa</option>
          <option value="local_agenda">Agendar reunião na Agenda Pazo</option>
          <option value="local_agenda_with_room_link">Agendar reunião e enviar link da sala</option>
        </select>
      </label>`
      + inputField('handoff_rules', 'Quando encaminhar ou agendar (opcional)', limits.long, { area: true })
      + `<div data-meeting-fields class="space-y-3" hidden>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label class="pazo-field">Profissional<select name="professional_id" required><option value="">Selecione</option></select></label>
          <label class="pazo-field">Duração (minutos)<input type="number" name="duration" min="1" max="720" step="1" required></label>
        </div>
        <p data-professionals-status class="pazo-field-hint" role="status"></p>
        <div class="flex flex-wrap items-center gap-3">
          <a class="pazo-text-button" href="#agenda" target="_blank" rel="noopener">Abrir Agenda em nova aba</a>
          <button type="button" class="pazo-text-button" data-refresh-professionals>Atualizar profissionais</button>
        </div>`
      + inputField('outside_hours_instruction', 'Orientação fora do expediente (opcional)', limits.long, { area: true })
      + '<div data-room-link hidden>' + inputField('room_link', 'Link fixo da sala', limits.roomUrl, { url: true, required: true })
      + '<p class="pazo-field-hint">O contato recebe esse link quando o horário for reservado.</p></div></div>');
    case 'sell_link': return group('conversion_offers', 'Ofertas e links de pagamento', 'Adicionar oferta', true);
    case 'support_triage': return block(inputField('escalation_rule', 'Quando encaminhar para a equipe (opcional)', limits.long, { area: true }));
  }
}

function setStep(step: 1 | 2) {
  objectiveForm.hidden = step !== 1;
  detailsForm.hidden = step !== 2;
  document.getElementById('funnelStep').textContent = 'Passo ' + step + ' de 2';
  heading.textContent = step === 1 ? (existing ? 'Editar funil' : 'Escolha o objetivo do funil') : funnelDescriptions[objective].label;
  document.getElementById('funnelObjectiveSummary').textContent = step === 2 ? funnelDescriptions[objective].summary : '';
  heading.focus();
}

function showError(message: string) {
  failure.textContent = message;
  failure.hidden = !message;
  if (message) failure.focus();
}

async function refreshProfessionals(initial?: number) {
  const select = fields.querySelector('[name="professional_id"]') as unknown as HTMLSelectElement;
  const hint = fields.querySelector('[data-professionals-status]');
  const activeWorkspace = workspace;
  const selected = initial ? String(initial) : select.value;
  const refresh = fields.querySelector('[data-refresh-professionals]') as unknown as HTMLButtonElement;
  refresh.disabled = true;
  hint.textContent = 'Carregando profissionais…';
  try {
    const options = await funnelsApi.professionals(activeWorkspace);
    if (funnelWorkspace() !== activeWorkspace || !select.isConnected) return;
    select.replaceChildren(new Option('Selecione', ''), ...options.map(item => new Option(item.name, String(item.id))));
    select.value = options.some(item => String(item.id) === selected) ? selected : '';
    hint.textContent = options.length
      ? selected && !select.value ? 'O profissional anterior está indisponível. Selecione outro profissional.' : ''
      : 'Cadastre um profissional e seu expediente na Agenda para continuar.';
  } catch (error) {
    if (select.isConnected && funnelWorkspace() === activeWorkspace) hint.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}

function renderDetails(saved: Parts) {
  const shared = objective === 'support_triage' ? '' : group('objections', 'Objeções', 'Adicionar objeção');
  fields.innerHTML = fieldsFor(objective) + shared
    + group('faq_items', 'Perguntas frequentes', 'Adicionar pergunta', objective === 'support_triage');
  loadPlaybook(fields, saved);
  for (const input of editableFields(fields)) {
    const value = saved[input.name];
    if (value === undefined) continue;
    if (input.name === 'duration') input.value = String(durationMinutes(value) || '');
    else if (input.name !== 'professional_id') input.value = String(value);
  }
  const mode = fields.querySelector('[name="attendance_mode"]') as unknown as HTMLSelectElement;
  if (mode) {
    const meeting = fields.querySelector('[data-meeting-fields]') as unknown as HTMLElement;
    const room = meeting.querySelector('[data-room-link]') as unknown as HTMLElement;
    let loaded = false;
    function syncMode() {
      meeting.hidden = !mode.value || mode.value === 'chat';
      room.hidden = mode.value !== 'local_agenda_with_room_link';
      for (const input of editableFields(meeting)) {
        input.disabled = meeting.hidden || (input.name === 'room_link' && room.hidden);
      }
      if (!meeting.hidden && !loaded) { loaded = true; void refreshProfessionals(Number(saved.professional_id)); }
    }
    mode.addEventListener('change', syncMode);
    fields.querySelector('[data-refresh-professionals]').addEventListener('click', () => void refreshProfessionals());
    syncMode();
  }
}

function readDetails() {
  const steps: Parts = readPlaybook(fields);
  for (const field of editableFields(fields)) {
    if (field.disabled) continue;
    steps[field.name] = field.name === 'professional_id' ? Number(field.value) : field.value.trim();
  }
  return steps;
}

function loadBehavior(behavior: FunnelBehavior = {}) {
  behaviorFields.open = false;
  for (const field of editableFields(behaviorFields)) {
    const value = behavior[field.name as keyof FunnelBehavior];
    if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = value === true;
    else field.value = value === undefined ? '' : String(value);
  }
}

function readBehavior() {
  const values: Parts = {};
  for (const field of editableFields(behaviorFields)) {
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      if (field.checked) values[field.name] = true;
    } else if (field.value.trim()) {
      values[field.name] = field instanceof HTMLInputElement && field.type === 'number' ? field.valueAsNumber : field.value;
    }
  }
  return validateFunnelBehavior(values);
}

function renderList() {
  list.innerHTML = records.map(funnel => `<li class="pazo-card flex flex-col gap-3">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0"><h2 class="text-base font-bold break-words">${escapeHtml(funnel.name)}</h2><p class="pazo-description">${funnelDescriptions[funnel.objective_type].label}</p></div>
      <span class="pazo-field-hint shrink-0">${funnel.active ? 'Ativo' : 'Inativo'}</span>
    </div>
    <p class="pazo-field-hint">${funnel.channels.length ? funnel.channels.map(item => channelNames[item.channel]).join(' · ') : 'Sem canal vinculado'}</p>
    <div class="flex flex-wrap gap-3 mt-auto">
      <button class="pazo-secondary" type="button" data-funnel-command="edit" data-id="${escapeHtml(funnel.id)}">Editar<span class="sr-only"> ${escapeHtml(funnel.name)}</span></button>
      <button class="pazo-text-button" type="button" data-funnel-command="toggle" data-id="${escapeHtml(funnel.id)}">${funnel.active ? 'Inativar' : 'Reativar'}</button>
      <button class="pazo-text-button" type="button" data-funnel-command="delete" data-id="${escapeHtml(funnel.id)}">Excluir</button>
    </div>
  </li>`).join('');
  status.textContent = records.length ? '' : 'Nenhum funil cadastrado.';
}

function showLinked(channels: FunnelChannel[]) {
  notice.replaceChildren();
  const message = document.createElement('p');
  message.textContent = 'Troque ou remova o funil nos canais vinculados antes de continuar.';
  notice.append(message);
  for (const { channel } of channels) {
    const link = document.createElement('a');
    link.className = 'pazo-text-button block';
    link.href = '#funis';
    link.textContent = 'Editar vínculo do ' + channelNames[channel];
    link.addEventListener('click', event => {
      event.preventDefault();
      selectNavigationTab('funis', { focus: 'channelFunnel' + (channel === 'instagram' ? '-instagram' : '') });
    });
    notice.append(link);
  }
  notice.hidden = false;
  notice.setAttribute('tabindex', '-1');
  notice.focus();
}

async function loadDirectory(message?: string) {
  const revision = ++requestVersion;
  const activeWorkspace = workspace;
  editor.hidden = true;
  directory.hidden = false;
  if (channelControls) channelControls.hidden = false;
  notice.hidden = true;
  status.textContent = 'Carregando funis…';
  list.replaceChildren();
  try {
    const result = await funnelsApi.list(activeWorkspace);
    if (requestVersion !== revision || funnelWorkspace() !== activeWorkspace || directory.hidden) return;
    records = result;
    window.refreshFunnelOptions?.(result);
    renderList();
    if (message) status.textContent = message;
  } catch (error) {
    if (requestVersion === revision && funnelWorkspace() === activeWorkspace) status.textContent = error.message;
  }
}

async function openEditor(options: Entry = {}) {
  const activeWorkspace = workspace;
  const version = ++editorVersion;
  ++requestVersion;
  const funnelId = options.funnelId;
  directory.hidden = false;
  if (channelControls) channelControls.hidden = false;
  editor.hidden = true;
  notice.hidden = true;
  if (funnelId) status.textContent = 'Carregando funil…';
  try {
    const result = funnelId ? await funnelsApi.get(activeWorkspace, funnelId) : undefined;
    if (version !== editorVersion || funnelWorkspace() !== activeWorkspace || document.body.dataset.view !== 'funis') return;
    existing = result;
    origin = existing ? options.returnChannel : undefined;
    objective = existing?.objective_type;
    nameInput.value = existing?.name || '';
    loadBehavior(existing?.behavior);
    for (const input of Array.from(objectiveForm.querySelectorAll('input[type="radio"]')) as unknown as HTMLInputElement[]) input.checked = input.value === objective;
    if (objective) renderDetails(existing.steps);
    else fields.replaceChildren();
    dirty = false;
    showError('');
    status.textContent = '';
    window.closeAttendanceReview?.();
    window.pauseAttendanceSimulation?.();
    directory.hidden = true;
    if (channelControls) channelControls.hidden = true;
    editor.hidden = false;
    setStep(1);
  } catch (error) {
    if (version === editorVersion && funnelWorkspace() === activeWorkspace) status.textContent = error.message;
  }
}

window.loadFunnelsView = (options: Entry = {}) => {
  const scope = funnelWorkspace();
  if (!directory || !scope) return;
  if (scope !== workspace) {
    workspace = scope;
    ++editorVersion;
    editor.hidden = true;
    existing = undefined;
    origin = undefined;
    records = [];
    list.replaceChildren();
    status.textContent = '';
    notice.hidden = true;
    dirty = false;
  }
  if (options.createFunnel || options.funnelId) return openEditor(options);
  if (!editor.hidden) {
    editor.hidden = true;
    existing = undefined;
    origin = undefined;
  }
  return loadDirectory();
};

if (directory) {
  document.getElementById('createFunnel').addEventListener('click', () => selectNavigationTab('funis', { createFunnel: true }));
  document.getElementById('funnelBack').addEventListener('click', () => setStep(1));
  objectiveForm.addEventListener('change', () => { dirty = true; });
  detailsForm.addEventListener('input', () => { dirty = true; });
  behaviorFields.addEventListener('invalid', () => { behaviorFields.open = true; }, true);
  document.querySelectorAll('[data-funnel-cancel]').forEach(button => button.addEventListener('click', async () => {
    if (writing || (dirty && !await confirmFunnelAction('Descartar alterações?', 'Os dados editados nesta tela serão descartados.', 'Descartar'))) return;
    if (origin) selectNavigationTab('funis', { focus: 'channelFunnel' + (origin === 'instagram' ? '-instagram' : '') });
    else { await loadDirectory(); document.getElementById('createFunnel').focus(); }
    editor.hidden = true;
    if (channelControls) channelControls.hidden = false;
  }));
  objectiveForm.addEventListener('submit', async event => {
    event.preventDefault();
    const choice = (objectiveForm.querySelector(':checked') as unknown as HTMLInputElement)?.value as AttendanceObjective;
    if (!choice) return;
    if (choice !== objective) {
      const shared = readPlaybook(fields);
      if (objective && !await confirmFunnelAction('Trocar objetivo?', 'O nome e as listas aplicáveis serão mantidos. Os campos específicos do objetivo anterior serão descartados.', 'Trocar objetivo')) return;
      objective = choice;
      renderDetails({ faq_items: shared.faq_items, objections: shared.objections });
    }
    setStep(2);
  });
  detailsForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (writing) return;
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => funnelWorkspace() === activeWorkspace && revision === editorVersion;
    const previous = existing;
    writing = true;
    save.disabled = true;
    showError('');
    try {
      const definition = validateFunnelDefinition(objective, readDetails());
      if (!nameInput.value.trim()) {
        showError('Informe o nome do funil.');
        nameInput.focus();
        return;
      }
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
      const returnChannel = origin;
      origin = undefined;
      editor.hidden = true;
      void loadOnboarding();
      if (returnChannel && document.body.dataset.view === 'funis') {
        showToast('Funil salvo.', 'emerald');
        selectNavigationTab('funis', { focus: 'channelFunnel' + (returnChannel === 'instagram' ? '-instagram' : '') });
      } else await loadDirectory('Funil salvo.');
    } catch (error) {
      if (current()) showError(error.message);
    } finally {
      writing = false;
      save.disabled = false;
    }
  });
  list.addEventListener('click', async event => {
    const button = (event.target as HTMLElement).closest('[data-funnel-command]') as unknown as HTMLButtonElement;
    const funnel = records.find(item => item.id === button?.dataset.id);
    if (!funnel || writing) return;
    const command = button.dataset.funnelCommand;
    if (command === 'edit') { await openEditor({ funnelId: funnel.id }); return; }
    if (funnel.channels.length) { showLinked(funnel.channels); return; }
    const activeWorkspace = workspace;
    writing = true;
    button.disabled = true;
    notice.hidden = true;
    try {
      if (command === 'delete' && !await confirmFunnelAction('Excluir funil?', 'O funil “' + funnel.name + '” será excluído.', 'Excluir funil')) return;
      if (funnelWorkspace() !== activeWorkspace) return;
      const response = await funnelsApi.write(activeWorkspace, funnel.id, command === 'delete' ? 'DELETE' : 'PATCH',
        { updated_at: funnel.updated_at, ...(command === 'toggle' ? { active: !funnel.active } : {}) });
      const result = await response.json();
      if (funnelWorkspace() !== activeWorkspace) return;
      if (result.code === 'FUNNEL_IN_USE') { showLinked(result.channels); return; }
      if (!response.ok) throw new Error(result.error || 'Não foi possível atualizar o funil.');
      await loadDirectory(command === 'delete' ? 'Funil excluído.' : funnel.active ? 'Funil inativado.' : 'Funil reativado.');
    } catch (error) {
      if (funnelWorkspace() === activeWorkspace) status.textContent = error.message;
    } finally {
      writing = false;
      button.disabled = false;
    }
  });
}
