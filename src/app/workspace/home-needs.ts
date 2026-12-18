// "Precisa de você": junta o que espera o dono em cada domínio, na ordem de mostrar.
import { listGraveCases, listOpenOwnerQuestions } from '../../attendance';
import { configuredOAuthAdapter, findIntegrationConnection } from '../../integrations';
import { countManuallyConfirmedCharges } from '../../payments';
import { BUSINESS_PRESETS, type PresetId } from '../../shared/business-presets';
import type { Env } from '../../shared/types';
import { getClientVertical } from '../../shared/vertical-contract';
import type { HomeNeed } from './workspace-home-contract';
import {
  pixToCheck,
  waitingConversations,
  waitingQuotes,
  type WaitingGroup,
  type WorkspaceHomeFacts,
} from './workspace-home-repo';

/** Data do banco (UTC, com ou sem `T` e `Z`) em ISO. */
function iso(value: string | null): string | undefined {
  if (!value) return undefined;
  const time = Date.parse(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

/**
 * Depois do 3º Pix conferido à mão, o Início sugere o Mercado Pago (só se o serviço está
 * disponível e o negócio ainda não ligou). Devolve quantos o dono já conferiu.
 */
async function onlinePaymentsSuggestion(env: Env, tenantId: string, presetId: PresetId) {
  const vertical = BUSINESS_PRESETS[presetId].vertical;
  if (!getClientVertical(vertical).suggestedIntegrations.includes('mercadopago')) return 0;
  if (!configuredOAuthAdapter(env, 'mercadopago')) return 0;
  const [manual, connection] = await Promise.all([
    countManuallyConfirmedCharges(env.DB, tenantId),
    findIntegrationConnection(env.DB, tenantId, 'mercadopago', null),
  ]);
  if (connection?.status === 'connected') return 0;
  return manual >= 3 ? manual : 0;
}

/** Uma fila vira um item; com um caso só, ele abre direto. */
function groupNeed(
  id: HomeNeed['id'],
  tab: string,
  group: WaitingGroup | null,
  open: 'conversation' | 'item' | 'tab',
): HomeNeed[] {
  if (!group?.total) return [];
  const single = group.total === 1;
  return [
    {
      id,
      count: group.total,
      tab,
      since: iso(group.since),
      ...(single && group.who ? { who: group.who } : {}),
      ...(single && group.about ? { about: group.about } : {}),
      ...(group.cents ? { cents: group.cents } : {}),
      ...(single && open === 'conversation' && group.conversation_id && group.channel
        ? { conversation: { id: group.conversation_id, channel: group.channel } }
        : {}),
      ...(single && open === 'item' && group.item_id ? { itemId: group.item_id } : {}),
    },
  ];
}

export async function loadHomeNeeds(
  env: Env,
  business: { id: string; presetId: PresetId; funnel: boolean; canGrow: boolean },
  facts: WorkspaceHomeFacts,
  /** A IA já atendeu e está desligada; `connected` diz se ainda há canal conectado. */
  ai: { paused: boolean; connected: boolean },
): Promise<HomeNeed[]> {
  const db = env.DB;
  const { id: tenantId, presetId } = business;
  const { vertical } = BUSINESS_PRESETS[presetId];
  const quotes = vertical === 'quotes';
  const [grave, questions, waiting, pix, unpriced, stalled, manualPix] = await Promise.all([
    listGraveCases(db, tenantId),
    listOpenOwnerQuestions(db, tenantId),
    waitingConversations(db, tenantId),
    pixToCheck(db, tenantId),
    quotes ? waitingQuotes(db, tenantId, 'waiting') : null,
    quotes ? waitingQuotes(db, tenantId, 'sent') : null,
    onlinePaymentsSuggestion(env, tenantId, presetId),
  ]);
  const down: HomeNeed[] = [
    ...(facts.whatsapp_down ? ['conexoes/whatsapp'] : []),
    ...(facts.instagram_down ? ['conexoes/instagram'] : []),
  ].map((tab) => ({ id: 'channel_down', count: 1, tab }));
  // Sem canal de pé, o que falta é reconectar: dizer também que a IA pausou seria repetir.
  const stopped = ai.paused && down.length > 0;
  // O Pix é conferido no pedido, no orçamento ou no Funil; sem nenhum deles, na conversa.
  const pixNeed =
    vertical === 'orders'
      ? groupNeed('pix_to_check', 'pedidos', pix, 'tab')
      : quotes
        ? groupNeed('pix_to_check', 'orcamentos', pix, 'item')
        : business.funnel
          ? groupNeed('pix_to_check', 'crm', pix, 'tab')
          : groupNeed('pix_to_check', 'conversas', pix, 'conversation');
  return [
    ...(stopped ? down : []),
    ...(ai.paused && !stopped
      ? [
          {
            id: 'ai_paused' as const,
            count: 1,
            tab: ai.connected ? 'atendimento' : 'conexoes',
          },
        ]
      : []),
    ...grave.map(
      (item): HomeNeed => ({
        id: 'grave_case',
        count: 1,
        tab: 'conversas',
        who: item.contact_name,
        about: item.reason,
        since: iso(item.created_at),
        conversation: { id: item.conversation_id, channel: item.channel },
      }),
    ),
    ...questions.map(
      (item): HomeNeed => ({
        id: 'owner_question',
        count: 1,
        tab: 'conversas',
        who: item.contact_name,
        about: item.question,
        since: iso(item.created_at),
        conversation: { id: item.conversation_id, channel: item.channel },
        questionId: item.id,
      }),
    ),
    ...groupNeed('waiting_conversations', 'conversas', waiting, 'conversation'),
    ...pixNeed,
    ...groupNeed('quotes_waiting', 'orcamentos', unpriced, 'item'),
    ...(stopped ? [] : down),
    ...groupNeed('stalled_quotes', 'orcamentos', stalled, 'item'),
    ...(manualPix
      ? [{ id: 'online_payments' as const, count: manualPix, tab: 'workspace-settings' }]
      : []),
    ...(business.canGrow && facts.product_requests
      ? [{ id: 'grow_products' as const, count: facts.product_requests, tab: 'servicos' }]
      : []),
  ];
}
