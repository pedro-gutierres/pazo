import {
  defaultCapiEvents,
  type CapiEvents,
  type TextTrackingRule,
  type TrackingWebhookEvent,
} from '../../crm/tracking-contract';
import type { SupportedChannel } from '../../channels/core/channels';
import type { DeliveryRow, HookAction } from './tracking-lists';
import { confirmAction } from '../confirmation-ui';
import { apiFetch } from '../core/fetch';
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
  /** Total do histórico; `deliveries` traz só as 30 mais recentes. */
  deliveries_total: number;
}

const base = '/api/workspace/tracking';
const hooksPath = '/api/workspace/webhooks';
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await apiFetch(path, {
    method,
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'A operação não foi concluída.');
  return data as T;
}

function testMessage(result: { success: boolean; delivery: DeliverySummary }) {
  const description = result.delivery?.response_excerpt || result.delivery?.error_code;
  return (
    (result.success ? 'Teste enviado.' : 'O teste falhou.') + (description ? ' ' + description : '')
  );
}

function deliveryRows(data: TrackingState): DeliveryRow[] {
  return data.deliveries.map((delivery, index) => {
    const timestamp = new Date(delivery.created_at.replace(' ', 'T') + 'Z');
    return {
      key: index + delivery.created_at,
      when: Number.isNaN(timestamp.valueOf()) ? '—' : dateFormat.format(timestamp),
      target:
        delivery.kind === 'meta_capi'
          ? 'Meta CAPI'
          : data.webhooks.find((hook) => hook.id === delivery.target_id)?.name || 'Webhook',
      channel:
        delivery.channel === 'instagram'
          ? 'Instagram'
          : delivery.channel === 'whatsapp'
            ? 'WhatsApp'
            : '—',
      event: delivery.event_name + (delivery.is_test ? ' · teste' : ''),
      status: delivery.status,
      http: String(delivery.http_status ?? '—'),
      details: delivery.response_excerpt || delivery.error_code || '—',
    };
  });
}

function metaDraft(data?: TrackingState) {
  return {
    meta_capi_enabled: Boolean(data?.meta_capi_enabled),
    meta_instagram_capi_enabled: Boolean(data?.meta_instagram_capi_enabled),
    meta_dataset_id: data?.meta_dataset_id ?? '',
    meta_page_id: data?.meta_page_id ?? '',
    meta_test_event_code: data?.meta_test_event_code ?? '',
    meta_instagram_dataset_id: data?.meta_instagram_dataset_id ?? '',
    meta_instagram_test_event_code: data?.meta_instagram_test_event_code ?? '',
    meta_access_token: '',
    capi_events: { ...(data?.capi_events ?? defaultCapiEvents) },
  };
}

function hookDraft(hook?: Hook) {
  return {
    id: hook?.id,
    name: hook?.name ?? '',
    url: hook?.url ?? '',
    active: hook?.active ?? true,
    has_secret: hook?.has_secret ?? false,
    secret: '',
    remove_secret: false,
    events: [...(hook?.events ?? [])],
  };
}

export function createTrackingModel(render: () => void) {
  let saved: TrackingState | undefined;
  let conversationsVersion = 0;
  const state = {
    meta: metaDraft(),
    hasToken: false,
    rules: [] as TextTrackingRule[],
    hooks: [] as Hook[],
    editor: undefined as ReturnType<typeof hookDraft> | undefined,
    logs: [] as DeliveryRow[],
    logsTotal: 0,
    status: 'Carregando integrações…',
    busy: new Set<string>(),
    testOpen: false,
    channel: 'whatsapp' as SupportedChannel,
    ready: { whatsapp: false, instagram: false },
    conversation: '',
    conversations: [] as { value: string; label: string }[],
    testStatus: '',
  };
  function setMeta(data: TrackingState) {
    saved = data;
    state.meta = metaDraft(data);
    state.hasToken = data.has_meta_token;
    state.ready.whatsapp = Boolean(
      data.meta_test_event_code && data.meta_dataset_id && data.has_meta_token,
    );
    state.ready.instagram = Boolean(
      data.meta_instagram_test_event_code && data.meta_instagram_dataset_id,
    );
    state.logs = deliveryRows(data);
    state.logsTotal = data.deliveries_total;
  }
  async function run(
    key: string,
    task: () => Promise<void>,
    status: 'status' | 'testStatus' = 'status',
  ) {
    if (state.busy.has(key)) return;
    state.busy.add(key);
    state[status] = '';
    render();
    try {
      await task();
    } catch (error) {
      state[status] = error instanceof Error ? error.message : 'A operação não foi concluída.';
    } finally {
      state.busy.delete(key);
      render();
    }
  }
  async function refresh(hooks = false) {
    const data = await api<TrackingState>(base);
    state.logs = deliveryRows(data);
    state.logsTotal = data.deliveries_total;
    if (hooks) state.hooks = data.webhooks;
  }
  async function loadConversations(channel: SupportedChannel) {
    const version = ++conversationsVersion;
    state.channel = channel;
    state.conversation = '';
    state.conversations = [];
    state.testStatus = 'Carregando conversas…';
    render();
    try {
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
      if (version !== conversationsVersion) return;
      const minimum = Date.now() - 7 * 86400 * 1000;
      state.conversations = data.conversations
        .filter((item) => {
          if (channel === 'instagram') return Boolean(item.can_send);
          return Boolean(
            (item.has_ctwa_clid &&
              item.attributed_at &&
              Date.parse(item.attributed_at) >= minimum) ||
              (saved?.meta_page_id && /^[1-9]\d{7,14}$/.test(item.external_contact_id)),
          );
        })
        .map((item) => ({ value: item.id, label: item.contact_name ?? item.external_contact_id }));
      state.testStatus = state.conversations.length ? '' : 'Nenhuma conversa elegível para teste.';
    } catch (error) {
      if (version === conversationsVersion)
        state.testStatus = error instanceof Error ? error.message : 'Falha ao carregar conversas.';
    }
    render();
  }
  return {
    state,
    render,
    load: () =>
      run('load', async () => {
        const data = await api<TrackingState>(base);
        setMeta(data);
        state.rules = data.text_rules.map((rule) => ({ ...rule }));
        state.hooks = data.webhooks;
      }),
    saveMeta: () =>
      run('meta', async () => {
        const meta = state.meta;
        const data = await api<TrackingState>(base, 'PATCH', {
          ...meta,
          meta_dataset_id: meta.meta_dataset_id.trim(),
          meta_page_id: meta.meta_page_id.trim(),
          meta_test_event_code: meta.meta_test_event_code.trim(),
          meta_instagram_dataset_id: meta.meta_instagram_dataset_id.trim(),
          meta_instagram_test_event_code: meta.meta_instagram_test_event_code.trim(),
          meta_access_token: meta.meta_access_token.trim(),
        });
        setMeta(data);
        state.status = 'Configuração da Meta salva.';
      }),
    saveRules: () =>
      run('rules', async () => {
        await api(base, 'PATCH', {
          text_rules: state.rules.map((rule) => ({
            id: rule.id,
            matchText: rule.matchText.trim(),
            sourceLabel: rule.sourceLabel.trim(),
            campaignLabel: rule.campaignLabel.trim(),
          })),
        });
        state.status = 'Regras de rastreamento salvas.';
      }),
    addRule() {
      if (state.rules.length >= 30) return;
      state.rules.push({
        id: crypto.randomUUID(),
        matchText: '',
        sourceLabel: '',
        campaignLabel: '',
      });
      render();
    },
    removeRule(id: string) {
      state.rules = state.rules.filter((rule) => rule.id !== id);
      render();
    },
    editHook(hook?: Hook) {
      state.editor = hookDraft(hook);
      render();
    },
    closeHook() {
      state.editor = undefined;
      render();
    },
    saveHook: () =>
      run('hook', async () => {
        const draft = state.editor;
        if (!draft) return;
        const path = draft.id ? hooksPath + '/' + encodeURIComponent(draft.id) : hooksPath;
        await api(path, draft.id ? 'PATCH' : 'POST', {
          name: draft.name.trim(),
          url: draft.url.trim(),
          events: draft.events,
          active: draft.active,
          secret: draft.remove_secret ? null : draft.secret.trim(),
        });
        if (state.editor === draft) state.editor = undefined;
        await refresh(true);
        state.status = 'Webhook salvo.';
      }),
    hookAction(kind: HookAction, id: string, button: HTMLButtonElement) {
      const hook = state.hooks.find((h) => h.id === id);
      if (!hook) return;
      if (kind === 'edit') {
        state.editor = hookDraft(hook);
        render();
        return;
      }
      return run(kind + id, async () => {
        const path = hooksPath + '/' + encodeURIComponent(id);
        if (kind === 'test') {
          const result = await api<{ success: boolean; delivery: DeliverySummary }>(
            path + '/test',
            'POST',
          );
          await refresh();
          state.status = testMessage(result);
        } else if (kind === 'toggle') {
          await api(path, 'PATCH', { active: !hook.active });
          await refresh(true);
          state.status = hook.active ? 'Webhook pausado.' : 'Webhook ativado.';
        } else if (
          await confirmAction({
            title: 'Excluir webhook?',
            message: 'O webhook “' + hook.name + '” será excluído.',
            action: 'Excluir webhook',
            danger: true,
            opener: button,
          })
        ) {
          await api(path, 'DELETE');
          if (state.editor?.id === id) state.editor = undefined;
          await refresh(true);
          state.status = 'Webhook excluído.';
        }
      });
    },
    reloadLogs: () => run('logs', () => refresh()),
    openTest: () =>
      run('testOpen', async () => {
        if (!state.ready.whatsapp && !state.ready.instagram)
          throw new Error(
            'Salve o ID do Pixel/Dataset, as credenciais e o código de evento de teste do canal antes de testar.',
          );
        state.testOpen = true;
        await loadConversations(state.ready.whatsapp ? 'whatsapp' : 'instagram');
      }),
    closeTest() {
      conversationsVersion++;
      state.testOpen = false;
      render();
    },
    loadConversations,
    sendTest: () =>
      run(
        'test',
        async () => {
          const version = conversationsVersion;
          const result = await api<{ success: boolean; delivery: DeliverySummary }>(
            base + '/capi-test',
            'POST',
            { conversation_id: state.conversation, channel: state.channel },
          );
          if (version === conversationsVersion) state.testStatus = testMessage(result);
          await refresh();
        },
        'testStatus',
      ),
  };
}

export type TrackingModel = ReturnType<typeof createTrackingModel>;
