import { channelCapabilities } from '../../channels';
import { parseWorkspaceModules, tenantConfig } from '../../account';
import { listProfessionals, openReturnCheckin } from '../../agenda';
import { finishPlanUsage, planUsage, reservePlanUsage } from '../../billing';
import {
  pendingReplyImages,
  replyHistory,
  replyKey,
  type ChannelConversation,
  type Delivery,
  type InboundRow,
  type MeetingOffer,
  type ReplyRun,
} from '../../channels';
import { arrayBufferToBase64, channelMediaLimit } from '../../shared/media';
import {
  qualificationSteps,
  resolveAttendance,
  type ResolvedRule,
  type RuleBehavior,
} from '../../rules';
import { ClaudeRequestError, normalizeVisionMime, type ImageAttachment } from '../../shared/claude';
import { logInfo, logWarn } from '../../shared/log';
import type { BotConfig, ChannelReplyJob, Env, Tenant } from '../../shared/types';
import type { CalendarBusyPort } from '../../shared/calendar-busy-contract';
import type { OnlinePaymentPort } from '../../shared/online-payment-contract';
import type { RegisteredAttendance } from '../../shared/vertical-contract';

export type ResolveRegisteredAttendance = (
  tenant: Tenant,
  rule: ResolvedRule | null,
  config: BotConfig,
  allowCatalogActions: boolean,
) => RegisteredAttendance | undefined;

/** Cobrança online do negócio (só com serviço de pagamento ligado); vem de `src/app/`. */
export type ResolveOnlinePayment = (
  env: Env,
  tenant: Tenant,
) => Promise<OnlinePaymentPort | undefined>;

/** Ocupado das agendas de fora do negócio (só com agenda ligada); vem de `src/app/`. */
export type ResolveCalendarBusy = (
  env: Env,
  tenant: Tenant,
) => Promise<CalendarBusyPort | undefined>;
import { attendanceBehavior, readAttendanceSettings } from '../profiles/attendance-settings-repo';
import { finishClaudeExecution, reserveClaudeExecution } from '../engine/circuit-repo';
import { conversationVoice, returningCustomerProfile } from '../engine/conversation-context-repo';
import { runAttendanceEngine } from '../engine/engine';
import { tenantNichePack } from '../prompt';
import { readQualification } from '../engine/qualification-repo';
import { hasReplyUrl, replyGroups, splitReplyText, whatsappReplyLimit } from './reply-parts';
import { createProductionRuntime } from './reply-tools';
import { EMPTY_REPLY_MESSAGE, WAIT_FOR_TEAM } from '../engine/text';
import { prepareVoice } from './reply-voice';

const UNSUPPORTED_MESSAGE =
  'Por enquanto consigo atender por texto, áudio ou foto. Pode escrever ou enviar um áudio com sua dúvida?';
const AUDIO_UNAVAILABLE_MESSAGE =
  'Não consegui entender seu áudio. Pode me enviar sua dúvida por escrito?';

async function prepareReplyImages(
  env: Env,
  job: ChannelReplyJob,
  tenant: Tenant,
  rows: InboundRow[],
  reservedKeys: string[],
) {
  const received = rows.reduce(
    (count, row) =>
      count +
      Math.max(
        row.inbound_image_count,
        Number(row.body === '[Imagem recebida]' || row.media_type === 'image'),
      ),
    0,
  );
  const images: ImageAttachment[] = [];
  if (!received) return { images, received };
  const candidates = await pendingReplyImages(env.DB, job);
  const maxBytes = channelMediaLimit('image');
  for (const candidate of candidates) {
    if (!env.MEDIA_BUCKET || images.length === 3) break;
    let bytes: ArrayBuffer;
    let mimeType: string;
    try {
      const stored = await env.MEDIA_BUCKET.get(candidate.media_key);
      if (!stored || stored.size > maxBytes) continue;
      const mime = normalizeVisionMime(
        candidate.media_mime || stored.httpMetadata?.contentType || 'image/jpeg',
      );
      if (!mime) continue;
      mimeType = mime;
      bytes = await stored.arrayBuffer();
    } catch (error) {
      logWarn('REPLY_IMAGE_UNAVAILABLE', {
        tenant_id: tenant.id,
        conversation_id: job.conversationId,
        channel: job.channel,
        error,
        details: { message_id: candidate.message_id },
      });
      continue;
    }
    if (!bytes.byteLength || bytes.byteLength > maxBytes) continue;
    const key = `${replyKey(job)}:image:${candidate.message_id}:${candidate.position}`;
    const quota = await reservePlanUsage(env, tenant, 'images', key);
    if (quota === 'limit' || quota === 'workspace_limit') continue;
    if (quota !== 'replay') reservedKeys.push(key);
    images.push({ mimeType, base64Data: arrayBufferToBase64(bytes) });
  }
  return { images: images.reverse(), received: Math.max(received, candidates.length) };
}

export async function generateReplyDelivery(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  tenant: Tenant,
  rule: ResolvedRule | null,
  rows: InboundRow[],
  expected: string,
  returningCustomer = false,
  retriesExhausted = true,
  hooks?: {
    checkCurrent: () => Promise<{ conversation: ChannelConversation } | null>;
    resolveRegistered?: ResolveRegisteredAttendance;
    resolveOnlinePayment?: ResolveOnlinePayment;
    resolveCalendarBusy?: ResolveCalendarBusy;
    contactId?: string | null;
    behaviorOverrides?: Partial<RuleBehavior>;
  },
): Promise<Delivery | null> {
  const channel = job.channel;
  const config = tenantConfig(tenant);
  const modules = parseWorkspaceModules(tenant);
  const allowCatalogActions = rule?.allow_catalog_actions === true;
  const canBookCatalog = Boolean(
    modules.agenda &&
      tenant.agenda_ready_at &&
      tenant.schedule_mode &&
      tenant.schedule_mode !== 'request',
  );
  const attendance = resolveAttendance(rule, modules.agenda);
  const canBookAny = attendance.canSchedule || (allowCatalogActions && canBookCatalog);

  const usefulText = rows
    .map((row) => row.body?.trim())
    .filter((body) => body && !['[Mensagem de áudio recebida]', '[Imagem recebida]'].includes(body))
    .join('\n\n');

  const execution = await reserveClaudeExecution(env.DB, tenant.id);
  const unavailable =
    'O atendimento automático está temporariamente indisponível. Você pode mandar sua mensagem por aqui e tentar novamente mais tarde.';
  if (!execution) {
    logInfo('ATTENDANCE_CLAUDE_CIRCUIT_FALLBACK', {
      tenant_id: tenant.id,
      conversation_id: job.conversationId,
      channel,
    });
    return { signature: expected, text: unavailable, parts: [unavailable], staticFallback: true };
  }
  let outcome: 'success' | 'failure' | 'neutral' = 'neutral';
  let engineResult: Awaited<ReturnType<typeof runAttendanceEngine>> | undefined;
  const imageUsageKeys: string[] = [];
  let imageNotice = '';
  try {
    const { images, received } = await prepareReplyImages(env, job, tenant, rows, imageUsageKeys);
    if (received > images.length) {
      imageNotice = images.length
        ? `Consegui analisar ${images.length} de ${received} fotos. Você pode descrever as demais por escrito.`
        : 'Não consegui analisar as fotos. Pode descrevê-las por escrito?';
    }
    if (!images.length && !usefulText) {
      const text =
        imageNotice || (rows.some((row) => row.audio_unavailable) ? AUDIO_UNAVAILABLE_MESSAGE : '');
      if (text) return { signature: expected, text, parts: [text] };
      return formatDelivery(env, job, run, tenant, rule, rows, expected, {
        reply: UNSUPPORTED_MESSAGE,
      });
    }

    const qualify = Boolean(qualificationSteps(rule));
    const currentText = qualify
      ? rows.flatMap((row) => (row.body ? [`[Mensagem ${row.id}] ${row.body}`] : [])).join('\n\n')
      : usefulText;
    const firstRow = rows[0];
    if (!firstRow) return null;
    const history = await replyHistory(env, job, firstRow.id, currentText, qualify);
    const progress =
      qualify && rule ? await readQualification(env.DB, tenant.id, job.conversationId, rule) : null;
    const professionals = canBookAny ? await listProfessionals(env.DB, tenant.id, true) : [];
    const onlinePayment = await hooks?.resolveOnlinePayment?.(env, tenant);
    const calendarBusy = canBookAny ? await hooks?.resolveCalendarBusy?.(env, tenant) : undefined;
    const runtime = createProductionRuntime({
      env,
      job,
      run,
      tenant,
      channel,
      rule,
      rows,
      expected,
      answeredQuestionIds:
        qualify && progress ? progress.results.map((evidence) => evidence.question_id) : null,
      checkCurrent: hooks?.checkCurrent ?? (async () => null),
      onlinePayment,
      contactId: hooks?.contactId ?? null,
    });

    const checkin = modules.agenda
      ? await openReturnCheckin(env.DB, tenant.id, job.conversationId)
      : null;
    try {
      engineResult = await runAttendanceEngine({
        env,
        mode: 'production',
        tenantId: tenant.id,
        conversationId: job.conversationId,
        contactId: hooks?.contactId ?? null,
        channel,
        config,
        catalog: tenant.catalog,
        rule,
        settings: readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id),
        behaviorOverrides: hooks?.behaviorOverrides,
        modules,
        allowCatalogActions,
        canBookCatalog,
        scheduleMode: tenant.schedule_mode,
        registered: hooks?.resolveRegistered?.(tenant, rule, config, allowCatalogActions),
        onlinePayment,
        calendarBusy,
        returningCustomer,
        customerProfile: returningCustomer
          ? await returningCustomerProfile(env.DB, tenant.id, job.conversationId)
          : undefined,
        professionals,
        nichePack: tenantNichePack(tenant),
        returnCheckin: checkin
          ? { serviceName: checkin.service_name || 'o atendimento', days: checkin.days }
          : undefined,
        history,
        contactMessage: usefulText,
        attachments: images,
        runtime,
      });
      if (engineResult) outcome = 'success';
    } catch (error) {
      if (!(error instanceof ClaudeRequestError) || (!retriesExhausted && !execution.probe))
        throw error;
      outcome = 'failure';
      return { signature: expected, text: unavailable, parts: [unavailable], staticFallback: true };
    }
  } finally {
    await Promise.all([
      finishClaudeExecution(env.DB, tenant.id, execution.probe, outcome),
      ...imageUsageKeys.map((key) => finishPlanUsage(env, tenant.id, 'images', key, !engineResult)),
    ]);
  }

  if (!engineResult) return null;
  if (hooks && !(await hooks.checkCurrent())) return null;

  if (imageNotice) engineResult.reply += '\n\n' + imageNotice;
  return formatDelivery(
    env,
    job,
    run,
    tenant,
    rule,
    rows,
    expected,
    engineResult,
    hooks?.behaviorOverrides,
  );
}

function voiceFallbackLog(
  tenantId: string,
  job: ChannelReplyJob,
  reason: 'voice_unavailable' | 'synthesis_error' | 'rule_disabled',
  error?: unknown,
) {
  logInfo('ATTENDANCE_VOICE_TEXT_FALLBACK', {
    tenant_id: tenantId,
    conversation_id: job.conversationId,
    channel: job.channel,
    error,
    details: { reason },
  });
}

async function formatDelivery(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  tenant: Tenant,
  rule: ResolvedRule | null,
  rows: InboundRow[],
  expected: string,
  result: {
    reply: string;
    forceText?: boolean;
    followUpLink?: string;
    separateMessages?: string[];
    handoff?: string;
    supportHandoff?: true;
    catalogAction?: true;
    meetingOffer?: MeetingOffer;
    tags?: string[];
  },
  behaviorOverrides?: Partial<RuleBehavior>,
): Promise<Delivery> {
  const modules = parseWorkspaceModules(tenant);
  const settings = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
  const format = {
    ...resolveAttendance(rule, modules.agenda),
    ...attendanceBehavior(settings, rule?.behavior, behaviorOverrides),
  };
  const text = result.reply.trim() || (result.handoff ? WAIT_FOR_TEAM : EMPTY_REPLY_MESSAGE);
  const followUpLink = result.followUpLink;
  const instagram = job.channel === 'instagram';

  let voiceKey: string | undefined;
  const { supportsVoiceOutbound } = channelCapabilities(job.channel);
  const preference = !supportsVoiceOutbound
    ? null
    : await conversationVoice(env.DB, job, run, async () => {
        const voice = format.voice_id || env.ELEVENLABS_VOICE_ID;
        if (
          format.voice_replies &&
          voice &&
          (rows[0]?.media_type === 'audio' || rows[0]?.body?.startsWith('[Áudio transcrito]:')) &&
          (await planUsage(env, tenant)).available.voice !== 0
        )
          return 'voice:' + voice;
        return 'text';
      });
  if (
    supportsVoiceOutbound &&
    !result.forceText &&
    !followUpLink &&
    !result.separateMessages?.length &&
    !hasReplyUrl(text) &&
    text.length <= whatsappReplyLimit &&
    format.voice_replies &&
    preference?.startsWith('voice:')
  ) {
    try {
      voiceKey = (await prepareVoice(env, tenant, replyKey(job), text, preference.slice(6)))?.key;
      if (!voiceKey) voiceFallbackLog(tenant.id, job, 'voice_unavailable');
    } catch (error) {
      voiceFallbackLog(tenant.id, job, 'synthesis_error', error);
    }
  } else if (!format.voice_replies && preference?.startsWith('voice:')) {
    voiceFallbackLog(tenant.id, job, 'rule_disabled');
  }

  const groups = replyGroups(text, {
    split: Boolean(format.split_messages) && !voiceKey,
    instagram,
    followUpLink,
    separateMessages: result.separateMessages,
  });
  const parts = groups.flatMap((part) => splitReplyText(part, instagram));

  logInfo('ATTENDANCE_REPLY_GENERATED', {
    trace_id: job.traceId,
    tenant_id: tenant.id,
    conversation_id: job.conversationId,
    channel: job.channel,
    duration_ms: Date.now() - (rows[0]?.ingested_at ?? Date.now()),
    details: { parts: parts.length, format: voiceKey ? 'audio' : 'text' },
  });

  return {
    signature: expected,
    text: parts.join('\n\n'),
    parts,
    voiceKey,
    handoff: result.handoff,
    supportHandoff: result.supportHandoff,
    catalogReply: result.catalogAction,
    tags: result.tags,
    meetingOffer: result.meetingOffer,
  };
}
