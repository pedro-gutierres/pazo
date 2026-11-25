import { catalogReady, catalogSelection, professionalOffersService, serviceIds } from '../catalog';
import { listProfessionals } from '../repositories/agenda';
import { parseWorkspaceModules } from '../workspace-modules';
import { tenantConfig } from '../access';
import { requireSession } from '../api-auth';
import { channelConfig } from '../channel-config';
import { attendanceChannels, attendanceSnapshot, liveFunnelImpact, funnelConfirmation, sameAttendanceSnapshot } from '../funnel-changes';
import { funnelMeeting, type FunnelChannel, type ResolvedFunnel } from '../funnel-contract';
import { expectFields, FunnelInputError, inputObject, validateFunnelBehavior, validateFunnelDefinition, validFunnelName } from '../funnel-validation';
import { jsonResponse, readBounded } from '../http';
import { allFunnelClosersActiveSql, createFunnel, findFunnel, funnelVersion, hasFunnelProfessional, listFunnels } from '../repositories/funnels';
import { instagramAccountForWorkspace } from '../repositories/instagram-accounts';
import type { Env } from '../types';

export async function handleFunnelRoutes(request: Request, env: Env, url: URL) {
  const match = url.pathname.match(/^\/api\/funnels(?:\/([a-zA-Z0-9_-]{1,80}))?$/);
  if (!match) return null;
  const auth = await requireSession(request, env);
  if ('response' in auth) return auth.response;
  if (!auth.canManageWorkspace) return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

  const { tenant } = auth;
  const db = env.DB;
  const id = match[1];
  const method = request.method;
  if (!(id ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST']).includes(method)) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  const previous = id ? await findFunnel(db, tenant.id, id) : null;
  if (id && !previous) return jsonResponse({ error: 'Funil não encontrado.' }, 404);

  const config = tenantConfig(tenant);
  const instagram = await instagramAccountForWorkspace(db, tenant.id);
  function uses(funnelId: string): FunnelChannel[] {
    return attendanceChannels.filter(channel => channelConfig(config, channel).funnel_id === funnelId).map(channel => ({
      channel, enabled: channel === 'whatsapp' ? tenant.whatsapp_ai_enabled === 1
        : instagram?.status === 'connected' && instagram.ai_enabled === 1,
    }));
  }
  const detail = ({ professional_active: _, ...funnel }: ResolvedFunnel) => ({ ...funnel, channels: uses(funnel.id) });
  if (method === 'GET') {
    if (previous) return jsonResponse({ funnel: detail(previous) });
    const funnels = await listFunnels(db, tenant.id);
    return jsonResponse({ funnels: funnels.map(funnel => ({ ...funnel, channels: uses(funnel.id) })) });
  }

  const conflict = () => jsonResponse({ error: 'O funil ou os canais mudaram. Atualize os dados antes de salvar.' }, 409);
  const inUse = (channels: FunnelChannel[]) => jsonResponse({
    error: 'Troque ou remova o funil nos canais vinculados antes de continuar.', code: 'FUNNEL_IN_USE', channels,
  }, 409);

  try {
    let payload: unknown;
    try { payload = JSON.parse(new TextDecoder().decode(await readBounded(request.body, 600_000))); }
    catch { throw new FunnelInputError('Configuração inválida ou maior que o limite permitido.'); }
    const input = inputObject(payload, 'Configuração');
    if (method === 'DELETE' && previous) {
      expectFields(input, ['updated_at', 'confirmation']);
      if (input.updated_at !== previous.updated_at) return conflict();
      const channels = uses(previous.id);
      const snapshot = attendanceSnapshot(tenant, instagram);
      const confirmation = channels.length ? await funnelConfirmation(['delete', previous.id, previous.updated_at, snapshot, channels]) : null;
      if (confirmation && input.confirmation !== confirmation) return jsonResponse({
        error: 'A exclusão vai desvincular o funil e pausar o atendimento automático.',
        code: 'FUNNEL_DELETE_CONFIRMATION', confirmation, channels,
      }, 409);
      if (!confirmation && input.confirmation) return conflict();
      const whatsapp = channels.some(item => item.channel === 'whatsapp');
      const ig = channels.some(item => item.channel === 'instagram');
      const deleted = db.prepare(`DELETE FROM funnels WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(4)})`)
        .bind(tenant.id, previous.id, previous.updated_at, ...snapshot);
      const paths = [whatsapp && "'$.channels.whatsapp.funnel_id'", ig && "'$.channels.instagram.funnel_id'"].filter(Boolean);
      const configUpdate = paths.length ? `json_remove(bot_config,${paths.join(',')})` : 'bot_config';
      const update = db.prepare(`UPDATE tenants SET bot_config=${configUpdate},
        whatsapp_ai_enabled=CASE WHEN ?2 THEN 0 ELSE whatsapp_ai_enabled END,
        whatsapp_ai_version=whatsapp_ai_version + CASE WHEN ?2 THEN 1 ELSE 0 END
        WHERE id=?1 AND changes()=1`).bind(tenant.id, whatsapp ? 1 : 0);
      const statements = [deleted, update];
      if (ig) statements.push(db.prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
        WHERE tenant_id=?1 AND channel='instagram' AND changes()=1`).bind(tenant.id));
      const [result] = await db.batch(statements);
      return result.meta.changes ? jsonResponse({ success: true }) : conflict();
    }

    expectFields(input, ['name', 'objective_type', 'steps', 'behavior', 'updated_at', 'confirmation']);
    if (previous && input.updated_at !== previous.updated_at) return conflict();
    const definition = validateFunnelDefinition(input.objective_type ?? previous?.objective_type, input.steps ?? previous?.steps);
    if (definition.objective_type === 'schedule_paid' && !definition.steps.service_ids
      && (previous?.objective_type !== 'schedule_paid' || definition.steps.price !== previous.steps.price)) {
      throw new FunnelInputError('Selecione os serviços deste funil no catálogo.');
    }
    const funnel: ResolvedFunnel = {
      ...definition, behavior: input.behavior === undefined ? previous?.behavior : validateFunnelBehavior(input.behavior),
      id: previous?.id ?? crypto.randomUUID(),
      name: validFunnelName(input.name ?? previous?.name),
      updated_at: funnelVersion(previous?.updated_at), professional_active: false,
    };
    const meeting = funnelMeeting(funnel);
    if (catalogSelection(funnel)) {
      const agenda = Boolean(serviceIds(funnel));
      const professionals = agenda ? await listProfessionals(db, tenant.id, true) : undefined;
      const meetingServiceId = meeting?.service_id;
      const invalidCloser = input.steps !== undefined && meetingServiceId && meeting?.professional_ids?.some(id =>
        !professionals?.some(professional => professional.id === id && professionalOffersService(professional, config, meetingServiceId)));
      if (invalidCloser || agenda && !parseWorkspaceModules(tenant).agenda || !catalogReady(config, funnel, professionals)) {
        throw new FunnelInputError(meeting?.professional_ids
          ? 'Escolha um serviço disponível no catálogo e closers ativos vinculados a ele.' : meeting
          ? 'Escolha um serviço disponível em Serviços e um profissional habilitado para realizá-lo.'
          : 'Selecione somente itens disponíveis do catálogo deste negócio.');
      }
      funnel.catalog_ready = true;
    }
    const unchangedMeeting = Boolean(meeting && previous && funnelMeeting(previous)?.professional_id === meeting.professional_id
      && input.steps === undefined);
    funnel.professional_active = meeting?.professional_id === null ? funnel.catalog_ready === true
      : meeting ? await hasFunnelProfessional(db, tenant.id, funnel) : false;
    if (meeting && !funnel.professional_active && !unchangedMeeting) {
      throw new FunnelInputError('Escolha um profissional ativo deste negócio.');
    }
    if (!previous) {
      await createFunnel(db, tenant.id, funnel, catalogSelection(funnel) ? tenant.bot_config : undefined);
      return jsonResponse({ funnel: detail(funnel) }, 201);
    }

    const channels = uses(previous.id);
    if (funnel.name === previous.name
      && funnel.objective_type === previous.objective_type && JSON.stringify(funnel.steps) === JSON.stringify(previous.steps)
      && JSON.stringify(funnel.behavior ?? {}) === JSON.stringify(previous.behavior ?? {})) {
      return jsonResponse({ funnel: detail(previous) });
    }
    const impact = channels.flatMap(({ channel }) => liveFunnelImpact(tenant, instagram, channel, funnel));
    const snapshot = attendanceSnapshot(tenant, instagram);
    const confirmation = impact.length ? await funnelConfirmation([previous.id, previous.updated_at, snapshot,
      funnel.name, funnel.objective_type, funnel.steps, funnel.behavior, impact]) : null;
    if (input.confirmation && !confirmation) return conflict();
    if (confirmation && input.confirmation !== confirmation) return jsonResponse({
      error: 'Revise os canais afetados antes de salvar.', code: 'FUNNEL_CONFIRMATION', confirmation, impact,
    }, 409);

    const pauseWhatsApp = impact.some(item => item.channel === 'whatsapp' && item.pauses);
    const pauseInstagram = impact.some(item => item.channel === 'instagram' && item.pauses);
    const statements = [db.prepare(`UPDATE funnels SET name=?4,objective_type=?5,steps_json=?6,active=?7,updated_at=?8,behavior_json=?10
      WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
      AND (?9 IS NULL OR EXISTS (SELECT 1 FROM professionals p WHERE p.tenant_id=?1 AND p.id=?9 AND p.active=1))
      ${input.steps !== undefined ? `AND ${allFunnelClosersActiveSql('?6', '?1')}` : ''}
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(11)}
)`).bind(tenant.id, previous.id, previous.updated_at,
        funnel.name, funnel.objective_type, JSON.stringify(funnel.steps), 1, funnel.updated_at,
        unchangedMeeting ? null : meeting?.professional_id ?? null, JSON.stringify(funnel.behavior ?? {}), ...snapshot)];
    if (pauseWhatsApp) statements.push(db.prepare(`UPDATE tenants SET whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1
      WHERE id=?1 AND changes()=1`).bind(tenant.id));
    if (pauseInstagram) statements.push(db.prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
      WHERE tenant_id=?1 AND id=?2 AND changes()=1`).bind(tenant.id, instagram?.id ?? null));
    const [result] = await db.batch(statements);
    if (!result.meta.changes) return conflict();
    return jsonResponse({ funnel: { ...detail(funnel), channels: channels.map(item => ({
      ...item, enabled: item.enabled && !impact.some(change => change.channel === item.channel && change.pauses),
    })) } });
  } catch (error) {
    if (error instanceof FunnelInputError) return jsonResponse({ error: error.message }, error.status);
    throw error;
  }
}
