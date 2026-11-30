import {
  defaultCapiEvents,
  type CapiEvents,
  type TextTrackingRule,
  type TrackingWebhookEvent,
} from '../crm/tracking-contract';

interface Hook {
  id: string;
  name: string;
  url: string;
  events: TrackingWebhookEvent[];
  active: boolean;
  has_secret: boolean;
}

interface DeliverySummary {
  kind: 'meta_capi' | 'webhook';
  channel?: 'whatsapp' | 'instagram' | null;
  target_id: string;
  event_name: string;
  is_test: number;
  status: 'pending' | 'failed' | 'sent';
  created_at: string;
  http_status: number | null;
  error_code: string | null;
  response_excerpt: string | null;
}

interface TrackingState {
  meta_capi_enabled: boolean;
  meta_dataset_id: string | null;
  meta_page_id: string | null;
  meta_test_event_code: string | null;
  meta_instagram_capi_enabled: boolean;
  meta_instagram_dataset_id: string | null;
  meta_instagram_test_event_code: string | null;
  has_meta_token: boolean;
  capi_events: CapiEvents;
  text_rules: TextTrackingRule[];
  webhooks: Hook[];
  deliveries: DeliverySummary[];
}

const base = '/api/workspace/tracking';
const hooksPath = '/api/workspace/webhooks';
const metaForm = document.getElementById('trackingMetaForm') as HTMLFormElement;
const rulesForm = document.getElementById('trackingRulesForm') as HTMLFormElement;
const ruleList = document.getElementById('trackingRuleList')!;
const hookForm = document.getElementById('trackingHookForm') as HTMLFormElement;
const testForm = document.getElementById('trackingMetaTestForm') as HTMLFormElement;
const testDialog = document.getElementById('trackingMetaTestDialog') as HTMLDialogElement;
const status = document.getElementById('trackingStatus')!;
const testStatus = document.getElementById('trackingTestStatus')!;
const eventFlags = Object.keys(defaultCapiEvents) as (keyof CapiEvents)[];
const statusLabel = { pending: 'Pendente', failed: 'Falhou', sent: 'Enviado' };
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

let state: TrackingState | undefined;
let editingHook: string | undefined;
let loadingVersion = 0;

function field(form: HTMLFormElement, name: string) {
  const item = form.elements.namedItem(name);
  if (!(item instanceof HTMLInputElement || item instanceof HTMLSelectElement))
    throw new Error('Campo indisponível.');
  return item;
}

async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'A operação não foi concluída.');
  return data as T;
}

async function act(button: HTMLButtonElement | null, task: () => Promise<void>, message = status) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  message.textContent = '';
  try {
    await task();
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : 'A operação não foi concluída.';
  } finally {
    if (button) button.disabled = false;
  }
}

function setDoubleCount() {
  document.getElementById('trackingDoubleCount')!.hidden = !(
    field(metaForm, 'lead_on_ad_message').checked &&
    field(metaForm, 'schedule_on_appointment').checked
  );
}

function renderMeta(data: TrackingState) {
  field(metaForm, 'meta_capi_enabled').checked = data.meta_capi_enabled;
  field(metaForm, 'meta_instagram_capi_enabled').checked =
    data.meta_instagram_capi_enabled === true;
  for (const name of [
    'meta_dataset_id',
    'meta_page_id',
    'meta_test_event_code',
    'meta_instagram_dataset_id',
    'meta_instagram_test_event_code',
  ] as const) {
    field(metaForm, name).value = data[name] ?? '';
  }
  field(metaForm, 'meta_access_token').value = '';
  document.getElementById('trackingTokenStatus')!.textContent = data.has_meta_token
    ? 'Token salvo'
    : '';
  for (const flag of eventFlags) field(metaForm, flag).checked = data.capi_events[flag];
  setDoubleCount();
}

function ruleLimit() {
  document.getElementById('trackingAddRule')!.disabled = ruleList.childElementCount >= 30;
}

function appendRule(rule: TextTrackingRule) {
  const row = document.createElement('div');
  row.className =
    'grid gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700 sm:grid-cols-2 lg:grid-cols-4';
  row.dataset.ruleId = rule.id;
  for (const [key, title, size] of [
    ['matchText', 'Frase ou código', 200],
    ['sourceLabel', 'Origem', 100],
    ['campaignLabel', 'Campanha', 100],
  ] as const) {
    const label = document.createElement('label');
    label.className = 'pazo-field';
    label.textContent = title;
    const input = document.createElement('input');
    input.name = key;
    input.required = true;
    input.maxLength = size;
    input.value = rule[key];
    label.append(input);
    row.append(label);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = 'Remover regra';
  remove.className = 'pazo-text-button self-end';
  remove.addEventListener('click', () => {
    row.remove();
    ruleLimit();
  });
  row.append(remove);
  ruleList.append(row);
  ruleLimit();
}

function editHook(hook?: Hook) {
  editingHook = hook?.id;
  hookForm.reset();
  document.getElementById('trackingHookFormHeading')!.textContent = hook
    ? 'Editar webhook'
    : 'Novo webhook';
  document.getElementById('trackingSecretStatus')!.textContent = hook?.has_secret
    ? 'Segredo salvo'
    : '';
  document.getElementById('trackingRemoveSecretLabel')!.hidden = !hook?.has_secret;
  field(hookForm, 'name').value = hook?.name ?? '';
  field(hookForm, 'url').value = hook?.url ?? '';
  field(hookForm, 'active').checked = hook?.active ?? true;
  for (const input of eventInputs()) {
    input.checked = Boolean(hook?.events.includes(input.value as TrackingWebhookEvent));
  }
  hookForm.hidden = false;
  field(hookForm, 'name').focus();
}

function eventInputs() {
  return [...hookForm.getElementsByTagName('input')].filter((input) => input.name === 'events');
}

function hideHookForm() {
  editingHook = undefined;
  hookForm.reset();
  hookForm.hidden = true;
}

function actionButton(label: string, work: (button: HTMLButtonElement) => void) {
  const button = document.createElement('button');
  button.className = 'pazo-secondary';
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', () => work(button));
  return button;
}

function renderHooks(data: TrackingState) {
  const list = document.getElementById('trackingHookList')!;
  list.replaceChildren();
  document.getElementById('trackingNewHook')!.disabled = data.webhooks.length >= 5;
  if (!data.webhooks.length) list.textContent = 'Nenhum webhook configurado.';
  for (const hook of data.webhooks) {
    const card = document.createElement('article');
    card.className = 'space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700';
    const title = document.createElement('h3');
    title.className = 'font-semibold';
    title.textContent = hook.name;
    const address = document.createElement('p');
    address.className = 'break-all text-xs text-neutral-500 dark:text-neutral-400';
    address.textContent = hook.url;
    const events = document.createElement('p');
    events.className = 'text-xs';
    events.textContent = (hook.active ? 'Ativo' : 'Pausado') + ' · ' + hook.events.join(', ');
    const actions = document.createElement('div');
    actions.className = 'flex flex-wrap gap-2';
    const path = hooksPath + '/' + encodeURIComponent(hook.id);
    actions.append(
      actionButton('Editar', () => editHook(hook)),
      actionButton(
        hook.active ? 'Pausar' : 'Ativar',
        (button) =>
          void act(button, async () => {
            await api(path, 'PATCH', { active: !hook.active });
            await refreshHooks();
            status.textContent = hook.active ? 'Webhook pausado.' : 'Webhook ativado.';
          }),
      ),
      actionButton(
        'Enviar teste',
        (button) =>
          void act(button, async () => {
            const result = await api<{ success: boolean; delivery: DeliverySummary }>(
              path + '/test',
              'POST',
            );
            await refreshLogs();
            status.textContent = testMessage(result);
          }),
      ),
      actionButton(
        'Excluir',
        (button) =>
          void act(button, async () => {
            if (
              !(await window.pazoUI.confirmAction({
                title: 'Excluir webhook?',
                message: 'O webhook “' + hook.name + '” será excluído.',
                action: 'Excluir webhook',
                danger: true,
                opener: button,
              }))
            )
              return;
            await api(path, 'DELETE');
            if (editingHook === hook.id) hideHookForm();
            await refreshHooks();
            status.textContent = 'Webhook excluído.';
          }),
      ),
    );
    card.append(title, address, events, actions);
    list.append(card);
  }
}

function renderLogs(data: TrackingState) {
  const list = document.getElementById('trackingDeliveryList')!;
  list.replaceChildren();
  document.getElementById('trackingDeliveryTable')!.hidden = !data.deliveries.length;
  document.getElementById('trackingNoDeliveries')!.hidden = Boolean(data.deliveries.length);
  for (const delivery of data.deliveries) {
    const row = document.createElement('tr');
    row.className = 'border-t border-neutral-200 dark:border-neutral-700';
    const timestamp = new Date(delivery.created_at.replace(' ', 'T') + 'Z');
    const target =
      delivery.kind === 'meta_capi'
        ? 'Meta CAPI'
        : data.webhooks.find((hook) => hook.id === delivery.target_id)?.name || 'Webhook';
    for (const value of [
      Number.isNaN(timestamp.valueOf()) ? '—' : dateFormat.format(timestamp),
      target,
      delivery.channel === 'instagram'
        ? 'Instagram'
        : delivery.channel === 'whatsapp'
          ? 'WhatsApp'
          : '—',
      delivery.event_name + (delivery.is_test ? ' · teste' : ''),
      statusLabel[delivery.status],
      delivery.http_status ?? '—',
      delivery.response_excerpt || delivery.error_code || '—',
    ]) {
      const cell = document.createElement('td');
      cell.className = 'p-2 align-top break-words';
      cell.textContent = String(value);
      row.append(cell);
    }
    list.append(row);
  }
}

async function refreshLogs() {
  const data = await api<TrackingState>(base);
  if (state) state.deliveries = data.deliveries;
  renderLogs(data);
}

async function refreshHooks() {
  const data = await api<TrackingState>(base);
  if (state) {
    state.webhooks = data.webhooks;
    state.deliveries = data.deliveries;
  }
  renderHooks(data);
  renderLogs(data);
}

async function loadTrackingView() {
  const version = ++loadingVersion;
  status.textContent = 'Carregando integrações…';
  try {
    const data = await api<TrackingState>(base);
    if (version !== loadingVersion) return;
    state = data;
    renderMeta(data);
    ruleList.replaceChildren();
    data.text_rules.forEach(appendRule);
    ruleLimit();
    hideHookForm();
    renderHooks(data);
    renderLogs(data);
    status.textContent = '';
  } catch (error) {
    if (version === loadingVersion)
      status.textContent =
        error instanceof Error ? error.message : 'Falha ao carregar integrações.';
  }
}

function testMessage(result: { success: boolean; delivery: DeliverySummary }) {
  const description = result.delivery?.response_excerpt || result.delivery?.error_code;
  return (
    (result.success ? 'Teste enviado.' : 'O teste falhou.') + (description ? ' ' + description : '')
  );
}

async function loadTestConversations() {
  const channelSelect = field(testForm, 'channel');
  const channel = channelSelect.value === 'instagram' ? 'instagram' : 'whatsapp';
  const select = field(testForm, 'conversation_id') as HTMLSelectElement;
  select.replaceChildren(new Option('Carregando conversas…', ''));
  const data = await api<{
    conversations: {
      id: string;
      contact_name: string | null;
      external_contact_id: string;
      has_ctwa_clid?: number;
      can_send?: boolean | number;
      attributed_at?: string | null;
    }[];
  }>(`/api/channels/${channel}/conversations`);
  if (channelSelect.value !== channel) return;
  select.replaceChildren(new Option('Selecione uma conversa', ''));
  const minimum = Date.now() - 7 * 86400 * 1000;
  for (const conversation of data.conversations) {
    const hasClick =
      conversation.has_ctwa_clid &&
      conversation.attributed_at &&
      Date.parse(conversation.attributed_at) >= minimum;
    const fallback =
      state?.meta_page_id && /^[1-9]\d{7,14}$/.test(conversation.external_contact_id);
    if (channel === 'instagram' ? Boolean(conversation.can_send) : hasClick || fallback)
      select.add(
        new Option(conversation.contact_name ?? conversation.external_contact_id, conversation.id),
      );
  }
  testStatus.textContent = select.options.length > 1 ? '' : 'Nenhuma conversa elegível para teste.';
}

async function openMetaTest() {
  const whatsappReady = Boolean(
    state?.meta_test_event_code && state.meta_dataset_id && state.has_meta_token,
  );
  const instagramReady = Boolean(
    state?.meta_instagram_test_event_code && state.meta_instagram_dataset_id,
  );
  if (!whatsappReady && !instagramReady) {
    throw new Error(
      'Salve o ID do Pixel/Dataset, as credenciais e o código de evento de teste do canal antes de testar.',
    );
  }
  const channel = field(testForm, 'channel') as HTMLSelectElement;
  for (const option of channel.options) {
    option.disabled = option.value === 'instagram' ? !instagramReady : !whatsappReady;
  }
  channel.value = whatsappReady ? 'whatsapp' : 'instagram';
  await loadTestConversations();
  testDialog.showModal();
}

if (metaForm && rulesForm && hookForm && testForm) {
  metaForm.addEventListener('change', setDoubleCount);
  metaForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void act((event as SubmitEvent).submitter as HTMLButtonElement, async () => {
      const data = await api<TrackingState>(base, 'PATCH', {
        meta_capi_enabled: field(metaForm, 'meta_capi_enabled').checked,
        meta_dataset_id: field(metaForm, 'meta_dataset_id').value.trim(),
        meta_page_id: field(metaForm, 'meta_page_id').value.trim(),
        meta_test_event_code: field(metaForm, 'meta_test_event_code').value.trim(),
        meta_instagram_capi_enabled: field(metaForm, 'meta_instagram_capi_enabled').checked,
        meta_instagram_dataset_id: field(metaForm, 'meta_instagram_dataset_id').value.trim(),
        meta_instagram_test_event_code: field(
          metaForm,
          'meta_instagram_test_event_code',
        ).value.trim(),
        meta_access_token: field(metaForm, 'meta_access_token').value.trim(),
        capi_events: Object.fromEntries(
          eventFlags.map((flag) => [flag, field(metaForm, flag).checked]),
        ),
      });
      state = data;
      renderMeta(data);
      renderLogs(data);
      status.textContent = 'Configuração da Meta salva.';
    });
  });
  rulesForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void act((event as SubmitEvent).submitter as HTMLButtonElement, async () => {
      const rules = [...ruleList.children].map((row) => ({
        id: row.getAttribute('data-rule-id'),
        ...Object.fromEntries(
          [...row.getElementsByTagName('input')].map((input) => [input.name, input.value.trim()]),
        ),
      }));
      await api(base, 'PATCH', { text_rules: rules });
      status.textContent = 'Regras de rastreamento salvas.';
    });
  });
  hookForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void act((event as SubmitEvent).submitter as HTMLButtonElement, async () => {
      const id = editingHook;
      await api(id ? hooksPath + '/' + encodeURIComponent(id) : hooksPath, id ? 'PATCH' : 'POST', {
        name: field(hookForm, 'name').value.trim(),
        url: field(hookForm, 'url').value.trim(),
        active: field(hookForm, 'active').checked,
        secret: field(hookForm, 'remove_secret').checked
          ? null
          : field(hookForm, 'secret').value.trim(),
        events: eventInputs()
          .filter((input) => input.checked)
          .map((input) => input.value),
      });
      hideHookForm();
      await refreshHooks();
      status.textContent = 'Webhook salvo.';
    });
  });
  field(testForm, 'channel').addEventListener('change', () => {
    void act(null, loadTestConversations, testStatus);
  });
  testForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void act(
      (event as SubmitEvent).submitter as HTMLButtonElement,
      async () => {
        const result = await api<{ success: boolean; delivery: DeliverySummary }>(
          base + '/capi-test',
          'POST',
          {
            conversation_id: field(testForm, 'conversation_id').value,
            channel: field(testForm, 'channel').value,
          },
        );
        testStatus.textContent = testMessage(result);
        await refreshLogs();
      },
      testStatus,
    );
  });
  document.getElementById('trackingAddRule')?.addEventListener('click', () => {
    if (ruleList.childElementCount < 30)
      appendRule({ id: crypto.randomUUID(), matchText: '', sourceLabel: '', campaignLabel: '' });
  });
  document.getElementById('trackingNewHook')?.addEventListener('click', () => editHook());
  document.getElementById('trackingCancelHook')?.addEventListener('click', hideHookForm);
  document.getElementById('trackingReloadLogs')?.addEventListener('click', (event) => {
    void act(event.currentTarget as HTMLButtonElement, refreshLogs);
  });
  document.getElementById('trackingMetaTestOpen')?.addEventListener('click', (event) => {
    void act(event.currentTarget as HTMLButtonElement, openMetaTest);
  });
  document
    .getElementById('trackingMetaTestClose')
    ?.addEventListener('click', () => testDialog.close());
  Object.assign(window, { loadTrackingView });
}
