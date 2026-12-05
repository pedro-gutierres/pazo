// Confirmação de atendimento: depois do horário, o negócio diz se o atendimento aconteceu e se foi
// pago. O Pazo registra a venda com o preço do catálogo, conclui o agendamento e move o lead.
import { catalogItems } from '../catalog/catalog';
import { catalogPriceCents } from '../catalog/price';
import { insertSale } from '../crm/tracking-repo';
import { AppError } from '../shared/errors';
import { splitTotal, totalColumn } from '../shared/list-total';
import type { BotConfig } from '../shared/types';
import { agendaLocalMinute } from './availability';
import { appointmentEndSql, openAppointmentStatuses } from './attendance-sql';

export const attendanceOutcomes = ['paid', 'unpaid', 'done', 'no_show', 'received'] as const;
export type AttendanceOutcome = (typeof attendanceOutcomes)[number];

export const noShowReason = 'Não compareceu';

type PendingRow = {
  id: number;
  patient_name: string;
  procedure: string | null;
  scheduled_at: string;
  professional_name: string | null;
  service_id: string | null;
  origin_conversation_id: string | null;
  status: string;
  payment_status: string | null;
};

export type PendingAttendance = {
  id: number;
  name: string;
  service: string;
  scheduled_at: string;
  professional: string | null;
  /** Preço do serviço no catálogo em centavos de real; `null` quando não há preço em BRL. */
  value_cents: number | null;
  free: boolean;
  /** Sem conversa de origem não há onde registrar a venda (agendamento manual). */
  has_conversation: boolean;
};

/** Preço do serviço do agendamento: gratuito, valor em BRL ou desconhecido. */
export function servicePrice(config: BotConfig, serviceId: string | null) {
  const item = serviceId ? catalogItems(config).find((entry) => entry.id === serviceId) : undefined;
  if (item?.pricing === 'free') return { free: true, cents: null };
  return { free: false, cents: item ? catalogPriceCents(item) : null };
}

function pending(config: BotConfig, row: PendingRow): PendingAttendance {
  const price = servicePrice(config, row.service_id);
  return {
    id: row.id,
    name: row.patient_name,
    service: row.procedure || 'Atendimento',
    scheduled_at: row.scheduled_at,
    professional: row.professional_name,
    value_cents: price.cents,
    free: price.free,
    has_conversation: Boolean(row.origin_conversation_id),
  };
}

/** Quantos itens cada lista de pendências traz; o total vem junto para a tela avisar o corte. */
export const pendingListLimit = 100;

/**
 * Atendimentos que já terminaram e esperam confirmação, e os concluídos ainda a receber: os mais
 * antigos primeiro, cada lista com o próprio corte e o próprio total.
 */
export async function pendingAttendance(
  db: D1Database,
  tenantId: string,
  config: BotConfig,
  now = Date.now(),
) {
  const list = (condition: string, ...binds: string[]) =>
    db
      .prepare(
        `SELECT a.id,a.patient_name,a.procedure,a.scheduled_at,a.professional_name,a.service_id,
        a.origin_conversation_id,a.status,a.payment_status,${totalColumn} FROM appointments a
        WHERE a.tenant_id=?1 AND ${condition} ORDER BY a.scheduled_at,a.id LIMIT ${pendingListLimit}`,
      )
      .bind(tenantId, ...binds)
      .all<PendingRow & { total: number }>()
      .then(({ results }) => splitTotal(results));
  const [toConfirm, toReceive] = await Promise.all([
    list(
      `a.status IN ${openAppointmentStatuses} AND ${appointmentEndSql}<=?2`,
      agendaLocalMinute(now),
    ),
    list(`a.status='concluido' AND a.payment_status='pending'`),
  ]);
  return {
    to_confirm: toConfirm.items.map((row) => pending(config, row)),
    to_confirm_total: toConfirm.total,
    to_receive: toReceive.items.map((row) => pending(config, row)),
    to_receive_total: toReceive.total,
  };
}

export class AttendanceOutcomeError extends AppError {
  constructor(message: string, status = 400) {
    super(status, undefined, message);
  }
}

type OutcomeInput = {
  tenantId: string;
  config: BotConfig;
  actor: { id: number; name: string };
  id: number;
  outcome: AttendanceOutcome;
  /** Valor confirmado em centavos; sem ele vale o preço do catálogo. */
  valueCents?: number | null;
  now?: number;
};

/** Grava a resposta do negócio. Devolve se uma venda nova entrou, para disparar as integrações. */
export async function recordAttendanceOutcome(db: D1Database, input: OutcomeInput) {
  const row = await db
    .prepare(
      `SELECT a.*,${appointmentEndSql} AS ends FROM appointments a WHERE a.id=?1 AND a.tenant_id=?2`,
    )
    .bind(input.id, input.tenantId)
    .first<PendingRow & { ends: string; origin_channel: string }>();
  if (!row) throw new AttendanceOutcomeError('Agendamento não encontrado.', 404);
  const receiving = input.outcome === 'received';
  const waiting = row.status === 'concluido' && row.payment_status === 'pending';
  const open = ['agendado', 'pre_agendado', 'confirmado'].includes(row.status);
  if (receiving ? !waiting : !open)
    throw new AttendanceOutcomeError('Este atendimento já foi confirmado. Atualize a página.', 409);
  if (!receiving && row.ends > agendaLocalMinute(input.now ?? Date.now()))
    throw new AttendanceOutcomeError('Este atendimento ainda não terminou.', 409);

  // Quem confirmou primeiro vence: cada gravação repete a condição lida acima, e a de quem
  // chegou depois não muda nada e devolve 409.
  const stillOpen = receiving
    ? `status='concluido' AND payment_status='pending'`
    : `status IN ${openAppointmentStatuses}`;
  const alreadyResolved = () =>
    new AttendanceOutcomeError('Este atendimento já foi confirmado. Atualize a página.', 409);

  if (input.outcome === 'no_show') {
    const [marked] = await db.batch([
      db
        .prepare(
          `UPDATE appointments SET status='nao_compareceu',payment_status=NULL
          WHERE id=?1 AND tenant_id=?2 AND ${stillOpen}`,
        )
        .bind(row.id, input.tenantId),
      db
        .prepare(
          `UPDATE conversations SET lost_reason=?3,lost_notes=NULL,stage_updated_at=datetime('now'),
          crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=?2 AND kind='lost' ORDER BY position,id LIMIT 1)
          WHERE id=?1 AND tenant_id=?2 AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=?2)
            AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=?1 AND kind='open')
            AND EXISTS (SELECT 1 FROM appointments WHERE id=?4 AND tenant_id=?2 AND status='nao_compareceu')`,
        )
        .bind(row.origin_conversation_id, input.tenantId, noShowReason, row.id),
    ]);
    if (!marked?.meta.changes) throw alreadyResolved();
    return { sale: false };
  }

  const price = servicePrice(input.config, row.service_id);
  const paid = input.outcome === 'paid' || receiving;
  const cents = input.valueCents ?? price.cents;
  if (paid && !price.free && cents !== null && (!Number.isSafeInteger(cents) || cents <= 0))
    throw new AttendanceOutcomeError('Informe um valor positivo em reais.');
  if (paid && !price.free && cents === null && row.origin_conversation_id)
    throw new AttendanceOutcomeError('Informe o valor recebido para registrar a venda.');
  const paymentStatus = price.free || input.outcome === 'done' ? null : paid ? 'paid' : 'pending';
  const statements = [
    db
      .prepare(
        `UPDATE appointments SET status='concluido',payment_status=?3
        WHERE id=?1 AND tenant_id=?2 AND ${stillOpen}`,
      )
      .bind(row.id, input.tenantId, paymentStatus),
  ];
  const sale = paid && !price.free && cents !== null && row.origin_conversation_id;
  if (sale) {
    statements.push(
      insertSale(db, {
        id: crypto.randomUUID(),
        tenantId: input.tenantId,
        conversationId: row.origin_conversation_id!,
        channel: row.origin_channel,
        actor: input.actor,
        cents,
        notes: `${row.procedure || 'Atendimento'} em ${row.scheduled_at.slice(8, 10)}/${row.scheduled_at.slice(5, 7)}`,
        // Uma venda por agendamento, mesmo com clique repetido.
        key: `appointment:${row.id}`,
        appointmentId: row.id,
      }),
    );
  }
  const results = await db.batch(statements);
  if (!results[0]?.meta.changes) throw alreadyResolved();
  return { sale: Boolean(sale && results[1]?.meta.changes) };
}

export const forgottenAttendanceDays = 14;
export const forgottenAttendanceNote = 'Concluído sem confirmação depois de 14 dias.';

/** Atendimento que ninguém confirmou em 14 dias sai de "Para confirmar" sem virar venda nem falta. */
export async function concludeForgottenAttendance(db: D1Database, now = Date.now()) {
  const cutoff = agendaLocalMinute(now - forgottenAttendanceDays * 86_400_000);
  const result = await db
    .prepare(`UPDATE appointments SET status='concluido',payment_status=NULL,
      notes=CASE WHEN trim(coalesce(notes,''))='' THEN ?2 ELSE notes||char(10)||?2 END
    WHERE id IN (SELECT a.id FROM appointments a
      WHERE a.status IN ${openAppointmentStatuses} AND ${appointmentEndSql}<=?1)`)
    .bind(cutoff, forgottenAttendanceNote)
    .run();
  return { concluded: result.meta.changes ?? 0 };
}
