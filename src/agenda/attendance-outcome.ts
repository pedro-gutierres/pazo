import { parseRequiredChannel } from '../channels';
// Confirmação de atendimento: depois do horário, o negócio diz se o atendimento aconteceu e se foi
// pago. O Pazo registra a venda com o preço do catálogo, conclui o agendamento e move o lead.
import { catalogItems, catalogPriceCents } from '../catalog';
import { insertSale } from '../crm';
import { AppError } from '../shared/errors';
import type { CatalogItem } from '../shared/types';
import {
  completeAppointmentWithOptionalSale,
  concludeForgottenAppointments,
  findAppointmentForOutcome,
  listPendingAttendanceRows,
  markAppointmentNoShow,
  type PendingAttendanceRow,
  pendingListLimit,
} from './attendance-outcome-repo';
import { agendaLocalMinute } from './availability';

export { pendingListLimit };

export const attendanceOutcomes = ['paid', 'unpaid', 'done', 'no_show', 'received'] as const;
export type AttendanceOutcome = (typeof attendanceOutcomes)[number];

export const noShowReason = 'Não compareceu';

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
export function servicePrice(catalog: readonly CatalogItem[], serviceId: string | null) {
  const item = serviceId
    ? catalogItems(catalog).find((entry) => entry.id === serviceId)
    : undefined;
  if (item?.pricing === 'free') return { free: true, cents: null };
  return { free: false, cents: item ? catalogPriceCents(item) : null };
}

function pending(catalog: readonly CatalogItem[], row: PendingAttendanceRow): PendingAttendance {
  const price = servicePrice(catalog, row.service_id);
  return {
    id: row.id,
    name: row.contact_name,
    service: row.service_name || 'Atendimento',
    scheduled_at: row.scheduled_at,
    professional: row.professional_name,
    value_cents: price.cents,
    free: price.free,
    has_conversation: Boolean(row.origin_conversation_id),
  };
}

/**
 * Atendimentos que já terminaram e esperam confirmação, e os concluídos ainda a receber: os mais
 * antigos primeiro, cada lista com o próprio corte e o próprio total.
 */
export async function pendingAttendance(
  db: D1Database,
  tenantId: string,
  catalog: readonly CatalogItem[],
  now = Date.now(),
) {
  const { toConfirm, toReceive } = await listPendingAttendanceRows(
    db,
    tenantId,
    agendaLocalMinute(now),
  );
  return {
    to_confirm: toConfirm.items.map((row) => pending(catalog, row)),
    to_confirm_total: toConfirm.total,
    to_receive: toReceive.items.map((row) => pending(catalog, row)),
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
  catalog: readonly CatalogItem[];
  actor: { id: number; name: string };
  id: number;
  outcome: AttendanceOutcome;
  /** Valor confirmado em centavos; sem ele vale o preço do catálogo. */
  valueCents?: number | null;
  now?: number;
};

/** Grava a resposta do negócio. Devolve se uma venda nova entrou, para disparar as integrações. */
export async function recordAttendanceOutcome(db: D1Database, input: OutcomeInput) {
  const row = await findAppointmentForOutcome(db, input.tenantId, input.id);
  if (!row) throw new AttendanceOutcomeError('Agendamento não encontrado.', 404);
  const receiving = input.outcome === 'received';
  const waiting = row.status === 'completed' && row.payment_status === 'pending';
  const open = ['scheduled', 'confirmed'].includes(row.status);
  if (receiving ? !waiting : !open)
    throw new AttendanceOutcomeError('Este atendimento já foi confirmado. Atualize a página.', 409);
  if (!receiving && row.ends > agendaLocalMinute(input.now ?? Date.now()))
    throw new AttendanceOutcomeError('Este atendimento ainda não terminou.', 409);

  // Quem confirmou primeiro vence: cada gravação repete a condição lida acima, e a de quem
  // chegou depois não muda nada e devolve 409.
  const alreadyResolved = () =>
    new AttendanceOutcomeError('Este atendimento já foi confirmado. Atualize a página.', 409);

  if (input.outcome === 'no_show') {
    const marked = await markAppointmentNoShow(db, {
      tenantId: input.tenantId,
      appointmentId: row.id,
      conversationId: row.origin_conversation_id,
      reason: noShowReason,
      receiving,
    });
    if (!marked) throw alreadyResolved();
    return { sale: false };
  }

  const price = servicePrice(input.catalog, row.service_id);
  const paid = input.outcome === 'paid' || receiving;
  const cents = input.valueCents ?? price.cents;
  if (paid && !price.free && cents !== null && (!Number.isSafeInteger(cents) || cents <= 0))
    throw new AttendanceOutcomeError('Informe um valor positivo em reais.');
  if (paid && !price.free && cents === null && row.origin_conversation_id)
    throw new AttendanceOutcomeError('Informe o valor recebido para registrar a venda.');
  const paymentStatus = price.free || input.outcome === 'done' ? null : paid ? 'paid' : 'pending';
  const saleConversationId =
    paid && !price.free && cents !== null ? row.origin_conversation_id : null;
  const saleStatement = saleConversationId
    ? insertSale(db, {
        id: crypto.randomUUID(),
        tenantId: input.tenantId,
        conversationId: saleConversationId,
        channel: parseRequiredChannel(row.origin_channel),
        actor: input.actor,
        cents: cents as number,
        notes: `${row.service_name || 'Atendimento'} em ${row.scheduled_at.slice(8, 10)}/${row.scheduled_at.slice(5, 7)}`,
        // Uma venda por agendamento, mesmo com clique repetido.
        key: `appointment:${row.id}`,
        appointmentId: row.id,
      })
    : undefined;
  const { updated, saleInserted } = await completeAppointmentWithOptionalSale(db, {
    tenantId: input.tenantId,
    appointmentId: row.id,
    paymentStatus,
    receiving,
    saleStatement,
  });
  if (!updated) throw alreadyResolved();
  return { sale: saleInserted };
}

export const forgottenAttendanceDays = 14;
export const forgottenAttendanceNote = 'Concluído sem confirmação depois de 14 dias.';

/** Atendimento que ninguém confirmou em 14 dias sai de "Para confirmar" sem virar venda nem falta. */
export async function concludeForgottenAttendance(db: D1Database, now = Date.now()) {
  const cutoff = agendaLocalMinute(now - forgottenAttendanceDays * 86_400_000);
  const concluded = await concludeForgottenAppointments(db, cutoff, forgottenAttendanceNote);
  return { concluded };
}
