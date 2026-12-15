// A cobrança foi resolvida: leva o resultado ao dono do assunto. Pedido e orçamento são de
// verticais (alcançadas pelo registro); o agendamento é da Agenda compartilhada.
import { settleAppointmentDeposit } from '../../agenda';
import type { ChargeSubjectType } from '../../payments';
import { ordersOperations, quotesOperations } from '../runtime/verticals-registry';

export type ChargeOutcome = 'paid' | 'pending' | 'expired';

export async function settleChargeSubject(
  db: D1Database,
  tenantId: string,
  subjectType: ChargeSubjectType,
  subjectId: string,
  outcome: ChargeOutcome,
): Promise<boolean> {
  if (subjectType === 'order')
    return ordersOperations.settleOrderCharge(db, tenantId, subjectId, outcome);
  if (subjectType === 'quote')
    return quotesOperations.settleCharge(db, tenantId, subjectId, outcome);
  if (subjectType === 'appointment') {
    const id = Number(subjectId);
    return Number.isSafeInteger(id) && id > 0
      ? settleAppointmentDeposit(db, tenantId, id, outcome)
      : false;
  }
  return false;
}
