// Meus negócios (a Conta): junta negócios, métricas do dia e cota de todos os domínios, por isso
// mora na camada de composição. As rotas importam daqui; a consulta fica em overview-repo.ts.
import {
  listArchivedWorkspaces,
  listJoinedTeams,
  type RequestPortalContext,
  teamPortalOrigin,
} from '../../account';
import type { Env } from '../../shared/types';
import type { Overview, OverviewPeriod, OverviewPeriodId } from './overview-contract';

export { accountOverview } from './overview-repo';

const saoPaulo = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function civilDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const millis = Date.parse(value + 'T03:00:00Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === value
    ? millis
    : null;
}

/** Converte o período pedido pela tela em datas no fuso de Brasília. */
export function periodRange(period: OverviewPeriodId, now = Date.now()): OverviewPeriod {
  const day = saoPaulo.format(now);
  const today = civilDay(day)!;
  const month = civilDay(day.slice(0, 7) + '-01')!;
  const lastMonth = new Date(month);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  const starts: Record<OverviewPeriodId, number> = {
    today,
    '7d': today - 6 * 86_400_000,
    '30d': today - 29 * 86_400_000,
    this_month: month,
    last_month: lastMonth.getTime(),
  };
  return {
    start: new Date(starts[period]).toISOString(),
    end: new Date(period === 'last_month' ? month : today + 86_400_000).toISOString(),
  };
}

/** Negócios arquivados e equipes de outras contas: só em pazo.dev, nunca no endereço da equipe. */
export async function accountShelves(
  env: Env,
  url: URL,
  userId: number,
  portal: RequestPortalContext,
): Promise<Pick<Overview, 'archived' | 'other_accounts'>> {
  if (portal.kind !== 'main') return {};
  const [archived, teams] = await Promise.all([
    listArchivedWorkspaces(env.DB, userId),
    listJoinedTeams(env.DB, userId),
  ]);
  return {
    archived,
    other_accounts: teams.map((team) => ({
      name: team.name,
      url: teamPortalOrigin(url, env, team.slug),
      workspaces: team.workspaces,
    })),
  };
}
