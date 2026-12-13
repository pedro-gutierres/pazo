import {
  defaultCapiEvents,
  type CapiEvents,
  type MetaChannel,
  type MetaChannelState,
  type MetaConnectionTrackingState,
  type TextTrackingRule,
} from '../../crm/tracking-contract';
import type { DeliveryRow } from './tracking-lists';
import { apiFetch } from '../core/fetch';
import { showToast } from '../core/feedback';

interface HookRef {
  id: string;
  name: string;
}

interface DeliverySummary {
  kind: 'meta_capi' | 'webhook';
  channel?: MetaChannel | null;
  target_id: string;
  event_name: string;
  is_test: number;
  status: 'pending' | 'failed' | 'sent';
  created_at: string;
  error_code: string | null;
  response_excerpt: string | null;
}

interface TrackingState {
  channels: Record<MetaChannel, MetaChannelState>;
  connections?: MetaConnectionTrackingState[];
  custom_pixel: { dataset_id: string } | null;
  capi_events: CapiEvents;
  text_rules: TextTrackingRule[];
  webhooks: HookRef[];
  deliveries: DeliverySummary[];
  /** Total do histórico; `deliveries` traz só as 30 mais recentes. */
  deliveries_total: number;
}

const base = '/api/workspace/tracking';
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** O que aconteceu, nas palavras do dono, para cada aviso da Meta e de integrações externas. */
const happenings: Record<string, string> = {
  LeadSubmitted: 'Contato novo',
  QualifiedLead: 'Passou para a equipe',
  Purchase: 'Venda',
  'lead.created': 'Contato novo',
  'ai.handoff': 'Passou para a equipe',
  'appointment.created': 'Horário marcado',
  'appointment.confirmed': 'Horário confirmado',
  'conversion.recorded': 'Venda',
  'webhook.test': 'Teste',
};

async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await apiFetch(path, {
    method,
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Não deu certo. Tente de novo.');
  return data as T;
}

function testMessage(result: { success: boolean; delivery: DeliverySummary }) {
  const description = result.delivery?.response_excerpt;
  return (
    (result.success
      ? 'Teste enviado. Ele aparece na Meta em alguns minutos.'
      : 'A Meta recusou o teste.') + (description && !result.success ? ' ' + description : '')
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
          ? 'Meta'
          : data.webhooks.find((hook) => hook.id === delivery.target_id)?.name ||
            'Integração externa',
      channel:
        delivery.channel === 'instagram'
          ? 'Instagram'
          : delivery.channel === 'whatsapp'
            ? 'WhatsApp'
            : '—',
      event:
        (happenings[delivery.event_name] ?? delivery.event_name) +
        (delivery.is_test ? ' · teste' : ''),
      status: delivery.status,
      details: delivery.response_excerpt || '—',
    };
  });
}

const offChannels: Record<MetaChannel, MetaChannelState> = {
  whatsapp: { enabled: true, status: 'not_connected' },
  instagram: { enabled: true, status: 'not_connected' },
};

/** `openConnection` leva o dono à conexão do canal (a página liga isso ao roteador). */
export function createTrackingModel(
  render: () => void,
  openConnection: (channel: MetaChannel) => void = () => {},
) {
  let conversationsVersion = 0;
  const state = {
    channels: offChannels,
    connections: [] as MetaConnectionTrackingState[],
    customPixel: null as TrackingState['custom_pixel'],
    pixel: { dataset_id: '', token: '' },
    capiEvents: { ...defaultCapiEvents },
    rules: [] as TextTrackingRule[],
    logs: [] as DeliveryRow[],
    logsTotal: 0,
    status: 'Carregando…',
    busy: new Set<string>(),
    testOpen: false,
    channel: 'whatsapp' as MetaChannel,
    testAccountId: null as number | null,
    conversation: '',
    conversations: [] as { value: string; label: string }[],
    testCode: '',
    testStatus: '',
  };
  function apply(data: TrackingState) {
    state.channels = data.channels;
    state.connections = Array.isArray(data.connections) ? data.connections : [];
    state.customPixel = data.custom_pixel;
    state.pixel = { dataset_id: data.custom_pixel?.dataset_id ?? '', token: '' };
    state.capiEvents = { ...defaultCapiEvents, ...data.capi_events };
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
      const message = error instanceof Error ? error.message : 'Não deu certo. Tente de novo.';
      // Na tela, o aviso vira toast; dentro da janela de teste, fica escrito nela.
      if (status === 'status') showToast(message, 'rose');
      else state.testStatus = message;
    } finally {
      state.busy.delete(key);
      render();
    }
  }
  const patch = (key: string, body: object, done?: string) =>
    run(key, async () => {
      apply(await api<TrackingState>(base, 'PATCH', body));
      if (done) showToast(done);
    });
  async function loadConversations(channel: MetaChannel, accountId?: number | null) {
    const version = ++conversationsVersion;
    state.channel = channel;
    const channelConnections = state.connections.filter((c) => c.channel === channel);
    const resolvedAccountId =
      accountId !== undefined
        ? accountId
        : channelConnections.length > 1
          ? (channelConnections[0]?.channel_account_id ?? null)
          : null;
    state.testAccountId = resolvedAccountId;
    state.conversation = '';
    state.conversations = [];
    state.testStatus = 'Carregando conversas…';
    render();
    try {
      const url = resolvedAccountId
        ? `/api/channels/${channel}/conversations?channelAccountId=${resolvedAccountId}`
        : `/api/channels/${channel}/conversations`;
      const data = await api<{
        conversations: {
          id: string;
          contact_name: string | null;
          external_contact_id: string;
          has_ctwa_clid?: number;
          can_send?: boolean | number;
          attributed_at?: string | null;
        }[];
      }>(url);
      if (version !== conversationsVersion) return;
      const minimum = Date.now() - 7 * 86400 * 1000;
      state.conversations = data.conversations
        .filter((item) => {
          if (channel === 'instagram') return Boolean(item.can_send);
          return Boolean(
            (item.has_ctwa_clid &&
              item.attributed_at &&
              Date.parse(item.attributed_at) >= minimum) ||
              /^[1-9]\d{7,14}$/.test(item.external_contact_id),
          );
        })
        .map((item) => ({ value: item.id, label: item.contact_name ?? item.external_contact_id }));
      state.testStatus = state.conversations.length ? '' : 'Nenhuma conversa serve para o teste.';
    } catch (error) {
      if (version === conversationsVersion)
        state.testStatus =
          error instanceof Error ? error.message : 'Não consegui abrir as conversas.';
    }
    render();
  }
  const connected = (channel: MetaChannel) => state.channels[channel].status !== 'not_connected';
  return {
    state,
    render,
    load: () =>
      run('load', async () => {
        const data = await api<TrackingState>(base);
        apply(data);
        state.rules = data.text_rules.map((rule) => ({ ...rule }));
      }),
    setChannel: (channel: MetaChannel, enabled: boolean) =>
      patch('channel-' + channel, {
        [channel === 'whatsapp' ? 'meta_whatsapp_enabled' : 'meta_instagram_enabled']: enabled,
      }),
    setConnection: (channelAccountId: number, enabled: boolean) =>
      patch('conn-' + channelAccountId, {
        connections: [{ channel_account_id: channelAccountId, enabled }],
      }),
    setEvent: (key: keyof CapiEvents, value: boolean) =>
      patch('event-' + key, { capi_events: { [key]: value } }),
    openConnection,
    savePixel: () =>
      patch(
        'pixel',
        {
          custom_pixel: {
            dataset_id: state.pixel.dataset_id.trim(),
            ...(state.pixel.token.trim() ? { token: state.pixel.token.trim() } : {}),
          },
        },
        'Pronto. Os avisos vão para o seu pixel.',
      ),
    removePixel: () =>
      patch('pixel', { custom_pixel: null }, 'Pronto. Os avisos voltam a ir para a Meta direto.'),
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
        showToast('Frases salvas.');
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
    reloadLogs: () =>
      run('logs', async () => {
        apply(await api<TrackingState>(base));
      }),
    connected,
    openTest: () =>
      run('testOpen', async () => {
        if (!connected('whatsapp') && !connected('instagram'))
          throw new Error('Conecte o WhatsApp ou o Instagram para testar.');
        state.testOpen = true;
        state.testCode = '';
        await loadConversations(connected('whatsapp') ? 'whatsapp' : 'instagram');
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
            {
              conversation_id: state.conversation,
              channel: state.channel,
              ...(state.testAccountId ? { channel_account_id: state.testAccountId } : {}),
              test_code: state.testCode.trim(),
            },
          );
          if (version === conversationsVersion) state.testStatus = testMessage(result);
          apply(await api<TrackingState>(base));
        },
        'testStatus',
      ),
  };
}

export type TrackingModel = ReturnType<typeof createTrackingModel>;
