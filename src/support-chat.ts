import { isSupportedChannel } from './channels';
import { ClaudeRequestError, type ChatTurn } from './claude';
import { askPatientSimulation, askSupportAssistant, redactSupportText } from './support-ai';
import { loadCommercialAccess } from './access';
import { funnelReference } from './repositories/funnels';
import { jsonResponse } from './http';
import { prepareSimulationMedia, readSimulationInput, SimulationMediaError } from './simulation-upload';
import {
  ensureSupportThread, getActiveSupportThread, getSupportMessages, getSupportState,
  resetSupportThread, supportBody, supportResponse, type SupportPrincipal,
} from './support-store';
import type { Env, Tenant } from './types';

type SupportBusiness = { tenant: Tenant; user: { id: number }; canManageWorkspace: boolean };
type RequestKind = 'support' | 'simulation';
type Reservation = { principal: SupportPrincipal; id: string; lease: string };
type StoredRequest = {
  kind: RequestKind;
  thread_id: string | null;
  payload_hash: string;
  status: 'pending' | 'completed' | 'failed';
  lease_until: number;
  reply: string | null;
};

const REQUEST_LEASE_MS = 45_000;
const MAX_MESSAGE_CHARS = 2_000;
const REQUEST_FIELDS = 'tenant_id=?1 AND user_id=?2 AND access_level=?3 AND request_id=?4';

function supportPrincipal(business: SupportBusiness): SupportPrincipal {
  return { tenantId: business.tenant.id, userId: business.user.id, canManageWorkspace: business.canManageWorkspace };
}

async function digest(bytes: BufferSource) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

function readRequest(db: D1Database, principal: SupportPrincipal, requestId: string) {
  return db.prepare(`SELECT kind,thread_id,payload_hash,status,lease_until,reply FROM support_chat_requests WHERE ${REQUEST_FIELDS}`)
    .bind(principal.tenantId, principal.userId, Number(principal.canManageWorkspace), requestId).first<StoredRequest>();
}

function threadChanged() {
  return supportResponse({ error: 'A conversa mudou. Abra a conversa atual e tente novamente.', code: 'SUPPORT_THREAD_CHANGED' }, 409);
}

function pending() {
  return jsonResponse({ error: 'Sua mensagem está sendo processada. Tente novamente em alguns segundos.', code: 'REQUEST_PENDING' },
    409, { 'Cache-Control': 'no-store', 'Retry-After': '3' });
}

function temporarilyLimited(seconds: number) {
  return jsonResponse({ error: 'Aguarde um pouco e tente novamente.', code: 'SUPPORT_TEMPORARILY_LIMITED' },
    429, { 'Cache-Control': 'no-store', 'Retry-After': String(seconds) });
}

function unavailable(messageSaved: boolean) {
  return supportResponse({
    error: 'A IA está indisponível no momento. Tente novamente em instantes.', code: 'AI_UNAVAILABLE', messageSaved,
  }, 502);
}

export async function handleSupport(request: Request, env: Env, business: SupportBusiness) {
  const url = new URL(request.url);
  const principal = supportPrincipal(business);
  try {
    if (url.pathname === '/api/support' && request.method === 'GET') {
      const cursor = url.searchParams.get('before');
      const before = cursor === null ? undefined : Number(cursor);
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
        return supportResponse({ error: 'Página inválida.' }, 400);
      }
      return supportResponse(await getSupportState(env.DB, principal, before));
    }
    if (request.method === 'POST') {
      if (url.pathname === '/api/support/reset') return await resetSupportThread(request, env.DB, principal);
      if (url.pathname === '/api/support/chat') return await handleAssistantChat(request, env, business, principal, 'support');
    }
    return supportResponse({ error: 'Rota de suporte indisponível.' }, 404);
  } catch {
    console.error('[SUPPORT] request could not be completed');
    return supportResponse({ error: 'Não foi possível acessar o suporte agora. Tente novamente.' }, 503);
  }
}

export async function handleAttendanceSimulation(request: Request, env: Env, business: SupportBusiness) {
  if (!business.canManageWorkspace) return supportResponse({ error:'Acesso permitido apenas ao administrador.' },403);
  if (request.method !== 'POST') return supportResponse({ error:'Método não permitido.' },405);
  try {
    return await handleAssistantChat(request, env, business, supportPrincipal(business), 'simulation');
  } catch {
    console.error('[SIMULATION] request could not be completed');
    return supportResponse({ error:'Não foi possível acessar o simulador agora. Tente novamente.' },503);
  }
}

async function readTurnInput(request: Request, kind: RequestKind) {
  if (kind === 'simulation') return readSimulationInput(request);
  const body = await supportBody(request, 16_000);
  return body instanceof Response ? body : { body, file:null };
}

async function handleAssistantChat(request: Request, env: Env, business: SupportBusiness, principal: SupportPrincipal, kind: RequestKind) {
  const parsed = await readTurnInput(request, kind);
  if (parsed instanceof Response) return parsed;
  const { body, file } = parsed;
  const requestId = body.requestId;
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const requestedThread = body.threadId ?? null;
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)
    || (!message && !file) || message.length > MAX_MESSAGE_CHARS
    || (requestedThread !== null && (typeof requestedThread !== 'string' || requestedThread.length > 100))) {
    return supportResponse({ error: 'Envie uma mensagem válida com até 2.000 caracteres.' }, 400);
  }
  const channel = kind === 'simulation' ? body.channel ?? 'whatsapp' : 'whatsapp';
  if (typeof channel !== 'string' || !isSupportedChannel(channel)) return supportResponse({ error: 'Canal indisponível para simulação.' }, 400);
  const access = kind === 'simulation' ? await loadCommercialAccess(env.DB, business.tenant, channel) : null;
  if (access && !access.can_simulate) {
    return supportResponse({ error: 'Preencha as informações necessárias para simular o atendimento deste canal.', code: 'TRAINING_REQUIRED' }, 409);
  }

  const safeMessage = redactSupportText(message);
  const simulationHistory: ChatTurn[] = Array.isArray(body.history) && kind === 'simulation'
    ? body.history.slice(-12).flatMap(turn => turn && (turn.role === 'user' || turn.role === 'assistant')
      && typeof turn.content === 'string' && turn.content.trim()
      ? [{ role: turn.role, content: redactSupportText(turn.content.trim().slice(0, MAX_MESSAGE_CHARS)) }] : [])
    : [];
  const metadata: unknown[] = [kind, requestedThread, safeMessage, simulationHistory, channel];
  if (file) metadata.push([file.mime, await digest(file.bytes)]);
  // Distinguish the simulation result envelope from older text-only retries.
  if (kind === 'simulation') metadata.push('attendance-funnel', funnelReference(access?.funnel));
  const hash = await digest(new TextEncoder().encode(JSON.stringify(metadata)));
  const existing = await readRequest(env.DB, principal, requestId);
  if (existing && (existing.kind !== kind || existing.payload_hash !== hash)) {
    return supportResponse({ error: 'Identificador já usado para outra mensagem.', code: 'REQUEST_MISMATCH' }, 409);
  }
  const activeThread = kind === 'support' ? await getActiveSupportThread(env.DB, principal) : null;
  if ((existing?.thread_id && activeThread?.id !== existing.thread_id)
    || (requestedThread && activeThread?.id !== requestedThread)) return threadChanged();
  if (existing?.status === 'completed') {
    if (kind === 'simulation') return supportResponse(JSON.parse(existing.reply ?? '{}'));
    return supportResponse(await getSupportState(env.DB, principal));
  }
  const now = Date.now();
  if (existing?.status === 'pending' && existing.lease_until > now) return pending();
  const thread = kind === 'support' ? activeThread ?? await ensureSupportThread(env.DB, principal) : null;
  if (existing && thread) {
    const latest = await env.DB.prepare(`SELECT request_id FROM support_messages
      WHERE thread_id=?1 AND role='user' ORDER BY id DESC LIMIT 1`).bind(thread.id).first<string>('request_id');
    if (latest !== requestId) return threadChanged();
  }
  const leaseUntil = now + (file?.kind === 'audio' ? 90_000 : REQUEST_LEASE_MS);
  const reservation: Reservation = { principal, id: requestId, lease: crypto.randomUUID() };
  try {
    const operation = existing
      ? env.DB.prepare(`UPDATE support_chat_requests SET status=?5,lease=?6,lease_until=?7,updated_at=?8
          WHERE ${REQUEST_FIELDS} AND (status='failed' OR (status='pending' AND lease_until<=?8))
          AND (thread_id IS NULL OR EXISTS(SELECT 1 FROM support_threads th WHERE th.id=thread_id AND th.active=1))
          AND EXISTS(SELECT 1 FROM users u JOIN tenants t ON t.id=?1
          LEFT JOIN workspace_members wm ON wm.workspace_id=t.id AND wm.user_id=u.id
          WHERE u.id=?2 AND (t.owner_user_id=u.id OR wm.role IS NOT NULL)
            AND u.active=1 AND t.active=1 AND (t.owner_user_id IS u.id OR COALESCE(wm.role IN ('owner','admin'),0))=?3)`)
        .bind(principal.tenantId, principal.userId, Number(principal.canManageWorkspace), requestId,
          'pending', reservation.lease, leaseUntil, now)
      : env.DB.prepare(`INSERT INTO support_chat_requests
          (tenant_id,user_id,access_level,request_id,kind,thread_id,payload_hash,message,status,lease,lease_until,updated_at)
          VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
          ON CONFLICT(tenant_id,user_id,access_level,request_id) DO NOTHING`)
        .bind(principal.tenantId, principal.userId, Number(principal.canManageWorkspace), requestId, kind, thread?.id ?? null,
          hash, kind === 'support' ? safeMessage : null, 'pending',
          reservation.lease, leaseUntil, now);
    if (!(await operation.run()).meta.changes) return pending();
  } catch (error) {
    const reason = String(error);
    if (reason.includes('SUPPORT_BUSY')) {
      const current = await readRequest(env.DB, principal, requestId);
      return current ? pending() : temporarilyLimited(3);
    }
    if (reason.includes('SUPPORT_RATE_LIMIT')) return temporarilyLimited(60);
    if (reason.includes('SUPPORT_THREAD_CHANGED')) return threadChanged();
    if (reason.includes('SUPPORT_ACCESS_CHANGED')) return supportResponse({ error: 'A sessão ou o acesso mudou.' }, 403);
    throw error;
  }

  try {
    const media = await prepareSimulationMedia(env, file);
    const mediaLabel = file?.kind === 'image' ? '[Imagem anexada]' : file?.kind === 'pdf' ? '[PDF anexado]' : '';
    const userContext = [safeMessage, media.text, mediaLabel].filter(Boolean).join('\n\n');
    const simulation = thread ? undefined
      : await askPatientSimulation(env, business.tenant, [...simulationHistory, { role: 'user', content: userContext }], channel, media.attachment, access?.funnel);
    const reply = simulation?.reply ?? (thread
      ? (await askSupportAssistant(env, (await getSupportMessages(env.DB, thread.id, 12))
        .map(turn => ({ role: turn.role, content: turn.content })))).trim()
      : '');
    if (!reply) throw new Error('SUPPORT_EMPTY_REPLY');
    const simulationResult = { ...simulation, userContext:userContext.slice(0, MAX_MESSAGE_CHARS), transcript:media.transcript };
    const updated = await env.DB.prepare(`UPDATE support_chat_requests SET status='completed',updated_at=?6,reply=?7
      WHERE ${REQUEST_FIELDS} AND lease=?5 AND status='pending'
        AND (thread_id IS NULL OR EXISTS(SELECT 1 FROM support_threads th WHERE th.id=thread_id AND th.active=1))
        AND EXISTS(SELECT 1 FROM users u JOIN tenants t ON t.id=?1
          LEFT JOIN workspace_members wm ON wm.workspace_id=t.id AND wm.user_id=u.id
          WHERE u.id=?2 AND (t.owner_user_id=u.id OR wm.role IS NOT NULL)
          AND u.active=1 AND t.active=1 AND (t.owner_user_id IS u.id OR COALESCE(wm.role IN ('owner','admin'),0))=?3)`)
      .bind(principal.tenantId, principal.userId, Number(principal.canManageWorkspace), requestId, reservation.lease,
        Date.now(), kind === 'simulation' ? JSON.stringify(simulationResult) : reply).run();
    if (!updated.meta.changes) {
      await failRequest(env.DB, reservation);
      return threadChanged();
    }
    if (kind === 'simulation') return supportResponse(simulationResult);
    return supportResponse(await getSupportState(env.DB, principal));
  } catch (error) {
    await failRequest(env.DB, reservation);
    if (error instanceof SimulationMediaError) return supportResponse({ error:error.message }, error.status);
    if (file && (file.kind === 'pdf' || file.kind === 'image') && error instanceof ClaudeRequestError
      && [400, 413, 422].includes(error.status ?? 0)) {
      const message = file.kind === 'pdf' ? 'Não foi possível ler o PDF. Envie um PDF válido e sem senha.'
        : 'Não foi possível ler a imagem. Envie outro JPEG ou PNG.';
      return supportResponse({ error:message },422);
    }
    console.warn('[SUPPORT_CHAT] response unavailable', kind);
    return unavailable(Boolean(thread));
  }
}

function failRequest(db: D1Database, { principal, id, lease }: Reservation) {
  return db.prepare(`UPDATE support_chat_requests SET status='failed',updated_at=?6
    WHERE ${REQUEST_FIELDS} AND status='pending' AND lease=?5`)
    .bind(principal.tenantId, principal.userId, Number(principal.canManageWorkspace), id, lease, Date.now()).run();
}

export async function purgeExpiredSupportData(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare(`DELETE FROM support_threads WHERE id IN (
      SELECT id FROM support_threads WHERE updated_at<?1 ORDER BY updated_at LIMIT 100)`)
      .bind(new Date(now - 90 * 86_400_000).toISOString()),
    db.prepare('DELETE FROM support_chat_attempts WHERE rowid IN (SELECT rowid FROM support_chat_attempts WHERE at<?1 LIMIT 1000)').bind(now - 10 * 60_000),
    db.prepare(`DELETE FROM support_chat_requests WHERE rowid IN (
      SELECT rowid FROM support_chat_requests WHERE updated_at<?1 AND thread_id IS NULL LIMIT 1000)`)
      .bind(now - 24 * 60 * 60_000),
  ]);
}
