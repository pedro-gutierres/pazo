import { markStaleLeadsAsLost } from './stale-leads-repo';

// Lead aberto sem resposta do contato há 15 dias sai do funil ativo como "Sem resposta".
// Se o contato voltar a falar, o gatilho crm_reopen_lost_on_inbound reabre o lead.
export const staleLeadDays = 15;
export const staleLeadReason = 'Sem resposta';

export async function expireStaleLeads(db: D1Database, now = Date.now()) {
  const cutoff = new Date(now - staleLeadDays * 86_400_000).toISOString();
  const expired = await markStaleLeadsAsLost(db, cutoff, staleLeadReason);
  return { expired };
}
