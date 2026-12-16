import { isSupportedChannel, channelCapabilities } from '../channels';
import { claimAgendaDelivery, linkUnassignedAppointments } from './agenda-delivery-repo';
import { appointmentContactPhone } from './appointments-repo';
import { resolveTenantAccessToken } from '../account';
import {
  observeWhatsAppSend,
  pazoTemplateReady,
  pazoTemplateText,
  saveOutbound,
  sendPazoTemplate,
  type PazoTemplateName,
} from '../channels';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import {
  RETURN_BATCH,
  answerReturnCheckin,
  expireReturns,
  insertReturn,
  listDueReturns,
  listReturnCandidates,
  markReturn,
  type DueReturn,
  type ReturnCandidate,
  type ReturnDelivery,
} from './returns-repo';

// Retorno por serviço: um dia depois do atendimento, o "como foi?" (modelo da Meta). Se o cliente
// gostou e aceita, a IA registra; no prazo do serviço, o Pazo chama de volta. Nunca antes do
// atendimento acontecer.

type CanOperate = (
  env: Env,
  tenantId: string,
  requiresAgenda?: boolean,
  accountId?: number | null,
) => Promise<boolean>;
const anyTenant: CanOperate = async () => true;

/** Dia no fuso da Agenda (Brasília), AAAA-MM-DD. */
export function agendaDay(now: Date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Endereço do cliente no número atual do negócio, ou `null` se não dá para mandar. */
function whatsappTarget(row: ReturnDelivery) {
  const contact = row.origin_contact_id ?? appointmentContactPhone(row.contact_phone);
  const account = row.origin_account_id || row.phone_number_id;
  if (
    !isSupportedChannel(row.origin_channel) ||
    !channelCapabilities(row.origin_channel).supportsTemplatesOutside24h ||
    !account ||
    account !== row.phone_number_id ||
    !contact ||
    contact === 'simulador' ||
    !row.waba_id
  )
    return null;
  return { contact, account, recipient: row.origin_recipient ?? contact, waba: row.waba_id };
}

/**
 * Prepara o envio por modelo: token do negócio e modelo aprovado (pede a criação se faltar).
 * `ready` guarda a resposta por negócio na rodada.
 */
async function templateSender(
  env: Env,
  row: ReturnDelivery,
  name: PazoTemplateName,
  ready: Map<string, boolean>,
) {
  const target = whatsappTarget(row);
  if (!target) return null;
  const token = await resolveTenantAccessToken({ access_token_enc: row.access_token_enc }, env);
  if (!token) return null;
  const key = `${row.tenant_id}:${target.waba}:${name}`;
  if (!ready.has(key)) ready.set(key, await pazoTemplateReady(env, target.waba, token, name));
  if (!ready.get(key)) return null;
  return async (params: string[]) => {
    const id = await observeWhatsAppSend(
      env,
      {
        tenant_id: row.tenant_id,
        phone_number_id: target.account,
        access_token_enc: row.access_token_enc,
      },
      () => sendPazoTemplate(env, target.account, token, target.recipient, name, params),
    );
    return saveOutbound(
      env.DB,
      row.tenant_id,
      target.contact,
      pazoTemplateText(name, params),
      id,
      target.account,
    );
  };
}

/** Um dia depois do atendimento concluído: pergunta como foi (só WhatsApp, só com prazo). */
export async function runReturnCheckins(
  env: Env,
  now: Date,
  canOperate: CanOperate = anyTenant,
  batch = RETURN_BATCH,
): Promise<{ sent: number; skipped: number }> {
  const today = agendaDay(now);
  await expireReturns(env.DB, today);
  await linkUnassignedAppointments(env.DB, addDays(today, -3), addDays(today, -1));
  const ready = new Map<string, boolean>();
  let sent = 0;
  let skipped = 0;
  // Até 3 dias para trás: se o modelo ainda estava em revisão, a pergunta sai na rodada seguinte.
  for (let afterId = 0; ; ) {
    const page = await listReturnCandidates(
      env.DB,
      addDays(today, -3),
      addDays(today, -1),
      afterId,
      batch,
    );
    for (const row of page) {
      afterId = row.id;
      const result = await checkinOne(env, now, row, canOperate, ready);
      if (result === 'sent') sent++;
      else if (result === 'skipped') skipped++;
    }
    if (page.length < batch) break;
  }
  return { sent, skipped };
}

async function checkinOne(
  env: Env,
  now: Date,
  row: ReturnCandidate,
  canOperate: CanOperate,
  ready: Map<string, boolean>,
): Promise<'sent' | 'skipped' | 'canceled'> {
  const base = {
    tenantId: row.tenant_id,
    appointmentId: row.id,
    conversationId: row.origin_conversation_id,
    contactId: row.contact_id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    dueOn: addDays(row.scheduled_at.slice(0, 10), row.return_after_days),
  };
  // Falta ou cliente fora do WhatsApp: não há "como foi?" a mandar.
  if (row.status === 'no_show' || Number(row.opted_out) === 1 || !whatsappTarget(row)) {
    await insertReturn(env.DB, { ...base, status: 'canceled' });
    return 'canceled';
  }
  if (!(await canOperate(env, row.tenant_id, true, row.account_id))) return 'skipped';
  const send = await templateSender(env, row, 'pazo_pos_atendimento', ready);
  if (!send) return 'skipped';
  try {
    if (!(await claimAgendaDelivery(env.DB, row, 'checkin'))) return 'skipped';
    const conversationId = await send([row.contact_name, row.service_name || 'seu atendimento']);
    await insertReturn(env.DB, {
      ...base,
      conversationId,
      status: 'checkin_sent',
      checkinSentAt: now.toISOString(),
    });
    return 'sent';
  } catch (error) {
    logError('RETURN_CHECKIN_FAILED', {
      tenant_id: row.tenant_id,
      channel: 'whatsapp',
      error,
      details: { appointment_id: row.id },
    });
    return 'skipped';
  }
}

/** No prazo: chama de volta quem aceitou, a menos que já tenha marcado o mesmo serviço. */
export async function runDueReturns(
  env: Env,
  now: Date,
  canOperate: CanOperate = anyTenant,
  batch = RETURN_BATCH,
): Promise<{ sent: number; canceled: number }> {
  const today = agendaDay(now);
  await expireReturns(env.DB, today);
  const ready = new Map<string, boolean>();
  let sent = 0;
  let canceled = 0;
  for (let afterId = 0; ; ) {
    const page = await listDueReturns(env.DB, today, afterId, batch);
    for (const row of page) {
      afterId = row.id;
      const result = await remindOne(env, row, canOperate, ready);
      if (result === 'sent') sent++;
      else if (result === 'canceled') canceled++;
    }
    if (page.length < batch) break;
  }
  return { sent, canceled };
}

async function remindOne(
  env: Env,
  row: DueReturn,
  canOperate: CanOperate,
  ready: Map<string, boolean>,
): Promise<'sent' | 'canceled' | 'waiting'> {
  if (Number(row.opted_out) === 1 || Number(row.has_future) === 1 || !whatsappTarget(row)) {
    await markReturn(env.DB, row.tenant_id, row.id, 'canceled');
    return 'canceled';
  }
  if (!(await canOperate(env, row.tenant_id, true, row.account_id))) return 'waiting';
  const send = await templateSender(env, row, 'pazo_retorno', ready);
  if (!send) return 'waiting';
  try {
    if (!(await claimAgendaDelivery(env.DB, row, 'reminder'))) return 'waiting';
    await send([row.contact_name, row.service_name || 'seu atendimento']);
    await markReturn(env.DB, row.tenant_id, row.id, 'reminded');
    return 'sent';
  } catch (error) {
    logError('RETURN_REMINDER_FAILED', {
      tenant_id: row.tenant_id,
      channel: 'whatsapp',
      error,
      details: { return_id: row.id },
    });
    return 'waiting';
  }
}

/** A IA registra a resposta do cliente ao "como foi?". */
export async function recordReturnConsent(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  accepted: boolean,
): Promise<void> {
  await answerReturnCheckin(db, tenantId, conversationId, accepted);
}
