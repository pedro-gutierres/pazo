import type { Env } from '../shared/types';
import type { AppointmentRecord } from './appointments-repo';
import { isConfiguredPhoneNumberId } from '../account';
import { saveOutbound } from '../channels';
import { canStillOperate } from '../account';
import { resolveTenantAccessToken } from '../account';
import { observeWhatsAppSend } from '../channels';
import { whatsappTransport } from '../channels';
import { logError, logWarn } from '../shared/log';

interface AppointmentWithTenant extends AppointmentRecord {
  phone_number_id: string;
  access_token_enc: string | null;
  origin_account_id: string | null;
  origin_contact_id: string | null;
  origin_recipient: string | null;
}

export async function runDayBeforeConfirmations(
  env: Env,
  targetTenantId?: string,
): Promise<{ total: number; sent: number; skipped: number; failed: number }> {
  // Data de amanhã no fuso de Brasília (YYYY-MM-DD)
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowDateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(tomorrow);

  // Busca agendamentos de amanhã ainda não confirmados de TODOS os negócios ativos (ou de um negócio específico)
  const query = targetTenantId
    ? `SELECT a.*, t.phone_number_id, t.access_token_enc, ca.external_account_id AS origin_account_id,
        c.external_contact_id AS origin_contact_id, COALESCE(c.wa_contact_bsuid,c.wa_contact_phone) AS origin_recipient
       FROM appointments a
       INNER JOIN tenants t ON t.id = a.tenant_id
       LEFT JOIN conversations c ON c.id=a.origin_conversation_id AND c.tenant_id=a.tenant_id
       LEFT JOIN channel_accounts ca ON ca.id=c.channel_account_id
       WHERE t.active = 1
         AND a.tenant_id = ?2
         AND a.scheduled_at LIKE ?1
         AND a.status = 'scheduled'`
    : `SELECT a.*, t.phone_number_id, t.access_token_enc, ca.external_account_id AS origin_account_id,
        c.external_contact_id AS origin_contact_id, COALESCE(c.wa_contact_bsuid,c.wa_contact_phone) AS origin_recipient
       FROM appointments a
       INNER JOIN tenants t ON t.id = a.tenant_id
       LEFT JOIN conversations c ON c.id=a.origin_conversation_id AND c.tenant_id=a.tenant_id
       LEFT JOIN channel_accounts ca ON ca.id=c.channel_account_id
       WHERE t.active = 1
         AND a.scheduled_at LIKE ?1
         AND a.status = 'scheduled'`;

  const stmt = targetTenantId
    ? env.DB.prepare(query).bind(`${tomorrowDateStr}%`, targetTenantId)
    : env.DB.prepare(query).bind(`${tomorrowDateStr}%`);

  const { results } = await stmt.all<AppointmentWithTenant>();

  const list = results || [];
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const app of list) {
    const contact = app.origin_contact_id ?? app.contact_phone?.trim();
    const sendingAccount = app.origin_account_id || app.phone_number_id;
    if (
      app.origin_channel !== 'whatsapp' ||
      sendingAccount !== app.phone_number_id ||
      !contact ||
      contact === 'simulador' ||
      !isConfiguredPhoneNumberId(sendingAccount)
    ) {
      skipped++;
      continue;
    }

    if (!(await canStillOperate(env, app.tenant_id, true))) {
      skipped++;
      continue;
    }
    const token = await resolveTenantAccessToken({ access_token_enc: app.access_token_enc }, env);
    if (!token) {
      logWarn('DAY_BEFORE_CONFIRMATION_SKIPPED', {
        tenant_id: app.tenant_id,
        channel: 'whatsapp',
        details: { appointment_id: app.id, reason: 'missing_token' },
      });
      skipped++;
      continue;
    }

    const contactName = app.contact_name || '';
    const serviceName = app.service_name || 'seu atendimento';
    const timePart = app.scheduled_at.includes(' ')
      ? app.scheduled_at.split(' ')[1]
      : app.scheduled_at;

    const msgText = `Olá${contactName ? `, ${contactName}` : ''}! 😊\nPassando para confirmar seu horário de *${serviceName}* amanhã (${tomorrowDateStr}) às *${timePart}*.\n\nVocê confirma sua presença? Por favor, responda com *SIM* para confirmar.`;

    try {
      if (!(await canStillOperate(env, app.tenant_id, true))) {
        skipped++;
        continue;
      }
      const sentId = await observeWhatsAppSend(
        env,
        {
          id: app.tenant_id,
          phone_number_id: sendingAccount,
          access_token_enc: app.access_token_enc,
        },
        () =>
          whatsappTransport.sendText(
            env,
            sendingAccount,
            token,
            app.origin_recipient ?? contact,
            msgText,
          ),
      );
      await saveOutbound(env.DB, app.tenant_id, contact, msgText, sentId, sendingAccount);
      sent++;
    } catch (e) {
      logError('DAY_BEFORE_CONFIRMATION_FAILED', {
        tenant_id: app.tenant_id,
        channel: 'whatsapp',
        error: e,
        details: { appointment_id: app.id },
      });
      failed++;
    }
  }

  return { total: list.length, sent, skipped, failed };
}
