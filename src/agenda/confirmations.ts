import { isSupportedChannel, channelCapabilities } from '../channels';
import { claimAgendaDelivery, linkUnassignedAppointments } from './agenda-delivery-repo';
import { appointmentContactPhone } from './appointments-repo';
import type { Env } from '../shared/types';
import { resolveTenantAccessToken } from '../account';
import {
  observeWhatsAppSend,
  pazoTemplateReady,
  pazoTemplateText,
  saveOutbound,
  sendPazoTemplate,
  whatsappTransport,
} from '../channels';
import { logError, logWarn } from '../shared/log';
import { listAppointmentsForDayBeforeConfirmation } from './confirmations-repo';

export async function runDayBeforeConfirmations(
  env: Env,
  canOperate: (
    env: Env,
    tenantId: string,
    requiresAgenda?: boolean,
    accountId?: number | null,
  ) => Promise<boolean>,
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

  await linkUnassignedAppointments(env.DB, tomorrowDateStr, tomorrowDateStr, targetTenantId);
  const list = await listAppointmentsForDayBeforeConfirmation(
    env.DB,
    tomorrowDateStr,
    targetTenantId,
  );
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const templateReady = new Map<string, boolean>();

  for (const app of list) {
    const contact = app.origin_contact_id ?? appointmentContactPhone(app.contact_phone);
    const sendingAccount = app.origin_account_id || app.phone_number_id;
    if (
      !isSupportedChannel(app.origin_channel) ||
      !channelCapabilities(app.origin_channel).supportsTemplatesOutside24h ||
      !sendingAccount ||
      sendingAccount !== app.phone_number_id ||
      !contact ||
      contact === 'simulador'
    ) {
      skipped++;
      continue;
    }

    if (!(await canOperate(env, app.tenant_id, true, app.account_id))) {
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

    // Fora da janela de 24h o WhatsApp só aceita modelo: usa o pazo_confirmacao_vespera quando
    // ele já está aprovado no WABA do negócio; antes disso, o texto livre (que só chega a quem
    // escreveu nas últimas 24h).
    const params = [contactName || 'tudo bem', serviceName, timePart ?? ''];
    const templateKey = `${app.tenant_id}:${app.waba_id}`;
    if (app.waba_id && !templateReady.has(templateKey)) {
      templateReady.set(
        templateKey,
        await pazoTemplateReady(env, app.waba_id, token, 'pazo_confirmacao_vespera'),
      );
    }
    const useTemplate = templateReady.get(templateKey) === true;
    const msgText = useTemplate
      ? pazoTemplateText('pazo_confirmacao_vespera', params)
      : `Olá${contactName ? `, ${contactName}` : ''}! 😊\nPassando para confirmar seu horário de *${serviceName}* amanhã (${tomorrowDateStr}) às *${timePart}*.\n\nVocê confirma sua presença? Por favor, responda com *SIM* para confirmar.`;

    try {
      if (!(await canOperate(env, app.tenant_id, true, app.account_id))) {
        skipped++;
        continue;
      }
      if (!(await claimAgendaDelivery(env.DB, app, 'confirmation'))) {
        skipped++;
        continue;
      }
      const sentId = await observeWhatsAppSend(
        env,
        {
          tenant_id: app.tenant_id,
          phone_number_id: sendingAccount,
          access_token_enc: app.access_token_enc,
        },
        () =>
          useTemplate
            ? sendPazoTemplate(
                env,
                sendingAccount,
                token,
                app.origin_recipient ?? contact,
                'pazo_confirmacao_vespera',
                params,
              )
            : whatsappTransport.sendText(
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
