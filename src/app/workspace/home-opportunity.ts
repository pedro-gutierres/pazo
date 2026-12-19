// "Vale chamar": a oportunidade do nicho. Só existe quando há alguém para chamar.
import type { HomeOpportunityId } from '../../shared/business-presets';
import { type HomeClock, isoFromDb } from './home-clock';
import {
  lapsedBuyers,
  lapsedVisitors,
  type OpportunityRow,
  returnsDue,
  silentConversations,
  stalledQuotes,
} from './home-opportunity-repo';
import type { HomeOpportunity } from './workspace-home-contract';

/** Quantas pessoas vão para a tela; `total` conta todas. */
const LISTED = 30;

function loadPeople(
  db: D1Database,
  tenantId: string,
  kind: HomeOpportunityId,
  clock: HomeClock,
): Promise<OpportunityRow[]> {
  const moment = { now: new Date(clock.now).toISOString(), minute: clock.minute.replace('T', ' ') };
  switch (kind) {
    case 'returns':
      return returnsDue(db, tenantId, moment, LISTED);
    case 'lapsed_visits':
      return lapsedVisitors(db, tenantId, moment, LISTED);
    case 'lapsed_orders':
      return lapsedBuyers(db, tenantId, moment, LISTED);
    case 'unsold':
      return silentConversations(db, tenantId, moment, { from: 1, to: 7 }, LISTED);
    case 'cooling':
      // Depois de 15 dias calado, o contato já sai do Funil como "Sem resposta".
      return silentConversations(db, tenantId, moment, { from: 3, to: 15 }, LISTED);
    case 'stalled_quotes':
      return stalledQuotes(db, tenantId, moment, LISTED);
  }
}

export async function loadHomeOpportunity(
  db: D1Database,
  tenantId: string,
  kind: HomeOpportunityId,
  clock: HomeClock,
): Promise<HomeOpportunity | null> {
  const rows = await loadPeople(db, tenantId, kind, clock);
  if (!rows.length) return null;
  return {
    kind,
    total: rows[0]!.total,
    people: rows.map((row) => ({
      id: row.id,
      name: row.name,
      since: isoFromDb(row.since) ?? row.since,
      ...(row.phone ? { phone: row.phone } : {}),
      ...(row.username ? { username: row.username } : {}),
      ...(row.about ? { about: row.about } : {}),
      ...(row.conversation_id && row.channel
        ? { conversation: { id: row.conversation_id, channel: row.channel } }
        : {}),
    })),
  };
}
