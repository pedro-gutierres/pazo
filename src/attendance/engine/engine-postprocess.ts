import { catalogCheckoutReply } from '../../catalog';
import { ClaudeRequestError } from '../../shared/claude';
import { logInfo } from '../../shared/log';
import type {
  AttendanceEngineInput,
  AttendanceEngineResult,
  EngineContext,
  EngineState,
} from './engine-context';
import { containsPrice } from '../reply/reply-guards';
import {
  chatFormatting,
  EMPTY_REPLY_MESSAGE,
  redactSecrets,
  WAIT_FOR_TEAM,
  withoutActionTags,
} from './text';

export function finalizeEngineReply(
  input: AttendanceEngineInput,
  ctx: EngineContext,
  state: EngineState,
): AttendanceEngineResult {
  const { mode, channel, catalog, rule, allowCatalogActions, history } = input;
  const { simulation, attendance, questions, missing, fallback, safeLink } = ctx;

  let { canonicalLink, followUpLink, handoff, supportHandoff } = state;

  let reply = chatFormatting(withoutActionTags(state.finalText, Infinity), channel);
  if (simulation) reply = redactSecrets(reply);
  reply = catalogCheckoutReply(reply, catalog, rule, {
    allowCatalogActions,
    extraAllowedUrls: state.extraAllowedUrls,
  }).trim();

  if (!reply) {
    if (state.lastToolFallback) {
      reply = simulation ? redactSecrets(state.lastToolFallback) : state.lastToolFallback;
    } else if (simulation) {
      throw new ClaudeRequestError('CLAUDE_EMPTY_RESPONSE');
    } else {
      reply = handoff ? WAIT_FOR_TEAM : EMPTY_REPLY_MESSAGE;
    }
  }

  // While qualification is pending, keep the model's own wording only when it is still asking
  // (no attempted offer). Otherwise fall back to the rule's next question verbatim.
  const missingIndex = missing();
  if (!state.canonicalReply && missingIndex >= 0) {
    if (!supportHandoff) followUpLink = undefined;
    const naturalQuestion = !state.offerBlocked && !supportHandoff && reply.includes('?');
    if (!naturalQuestion) {
      logInfo('ATTENDANCE_QUALIFICATION_PENDING', {
        tenant_id: input.tenantId,
        channel,
        details: { mode },
      });
      reply = supportHandoff ? WAIT_FOR_TEAM : (questions[missingIndex] ?? WAIT_FOR_TEAM);
      if (simulation) reply = redactSecrets(reply);
    }
  }

  if (!state.canonicalReply && attendance.price_strategy === 'nunca' && containsPrice(reply)) {
    logInfo('ATTENDANCE_PRICE_BLOCKED', {
      tenant_id: input.tenantId,
      channel,
      details: { mode },
    });
    const safe = fallback((input.contactMessage ?? history.at(-1)?.content ?? '').slice(0, 240));
    reply = safe.reply;
    if (safe.link) followUpLink ??= safeLink(safe.link);
    if (state.checkoutLink) canonicalLink ??= state.checkoutLink;
    if (attendance.unfilled_fallback !== 'contato_suporte') {
      handoff ??= 'Dúvida sobre preço';
      supportHandoff = true;
    }
  }

  return {
    reply: state.canonicalReply ?? reply,
    forceText: Boolean(state.canonicalReply),
    followUpLink: [canonicalLink, followUpLink].filter(Boolean).join('\n\n') || undefined,
    ...(state.separateMessages.length ? { separateMessages: [...state.separateMessages] } : {}),
    handoff,
    supportHandoff,
    catalogAction: state.catalogAction,
    meetingOffer: state.meetingOffer,
    tags: state.tags,
    simulationAction: state.simulationAction,
  };
}
