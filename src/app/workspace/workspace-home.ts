// Início do negócio: os primeiros passos até a IA atender e, depois, o dia. Junta Agenda, catálogo,
// Pedidos, Orçamentos, canais e atendimento, por isso mora na camada de composição.

import { BUSINESS_PRESETS, presetVerticals } from '../../shared/business-presets';
import { AppError } from '../../shared/errors';
import { resolveNichePack } from '../../shared/niche-packs';
import type { Env, Tenant } from '../../shared/types';
import { loadHomeCharts } from './home-charts';
import { homeClock } from './home-clock';
import { loadHomeNeeds } from './home-needs';
import { loadHomeOpportunity } from './home-opportunity';
import { loadWorkspaceAccess } from './onboarding';
import type { WorkspaceHome } from './workspace-home-contract';
import { workspaceHomeFacts } from './workspace-home-repo';
import { loadWorkspaceSetup } from './workspace-setup';

export async function loadWorkspaceHome(
  env: Env,
  tenant: Tenant,
  userId: number,
  canManage: boolean,
  now = Date.now(),
): Promise<WorkspaceHome> {
  const presetId = tenant.preset_id;
  if (!presetId) throw new AppError(404, undefined, 'Negócio não encontrado.');
  const db = env.DB;
  const recipe = BUSINESS_PRESETS[presetId];
  const pack = resolveNichePack(presetId, tenant.niche_template ?? null);
  const clock = homeClock(now);
  const [access, facts] = await Promise.all([
    loadWorkspaceAccess(db, tenant),
    workspaceHomeFacts(db, tenant.id),
  ]);
  const moment = access.can_operate ? 'live' : facts.attended ? 'paused' : 'setup';
  const owner = tenant.owner_user_id === userId;
  const base = {
    preset_id: presetId,
    niche_template: tenant.niche_template ?? null,
    moment,
    today: clock.today,
  } as const;
  if (moment === 'setup' && canManage)
    return {
      ...base,
      setup: await loadWorkspaceSetup(db, tenant, presetId, access),
      needs: [],
      opportunity: null,
      day: null,
      charts: [],
    };
  const usesAgenda = presetVerticals(presetId).includes('agenda');
  const [charts, needs, opportunity] = await Promise.all([
    loadHomeCharts(db, tenant.id, pack.home, clock, usesAgenda),
    // Quem só acompanha vê o dia e os gráficos; o que pede ação é de quem cuida.
    canManage
      ? loadHomeNeeds(
          env,
          {
            id: tenant.id,
            presetId,
            funnel: access.modules.crm,
            canGrow: owner && recipe.growsTo.includes('agenda_services_products'),
          },
          facts,
          {
            paused: moment === 'paused',
            connected: Object.values(access.channels).some((channel) => channel.connected),
          },
        )
      : [],
    canManage ? loadHomeOpportunity(db, tenant.id, pack.home.opportunity, clock) : null,
  ]);
  return {
    ...base,
    setup: null,
    needs,
    opportunity,
    ...charts,
  };
}
