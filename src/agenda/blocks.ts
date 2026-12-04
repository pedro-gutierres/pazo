import { validLocalDate } from '../shared/dates';
import type { Env, Tenant } from '../shared/types';
import { commercialAccess, tenantConfig } from '../account/access';
import { getProfessionalById } from '../db';
import { jsonResponse } from '../shared/http';
import { ensureSoloProfessionalId } from './solo';

export async function agendaBlocks(request: Request, env: Env, tenant: Tenant, canManage: boolean) {
  const access = commercialAccess(tenant);
  if (request.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT b.*,p.name AS professional_name FROM appointment_blocks b JOIN professionals p ON p.id=b.professional_id AND p.tenant_id=b.tenant_id WHERE b.tenant_id=?1 ORDER BY b.starts_at',
    )
      .bind(tenant.id)
      .all();
    return jsonResponse({ blocks: results });
  }
  if (!canManage || !access.can_prepare)
    return jsonResponse(
      { error: 'Inicie a preparação da agenda com o acesso do responsável.' },
      403,
    );
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }
  if (!rawBody || typeof rawBody !== 'object')
    return jsonResponse({ error: 'Dados de bloqueio inválidos.' }, 400);
  const body = rawBody as {
    id?: unknown;
    professionalId?: unknown;
    startsAt?: unknown;
    endsAt?: unknown;
  };
  if (request.method === 'DELETE') {
    if (typeof body.id !== 'number' || !Number.isSafeInteger(body.id) || body.id <= 0)
      return jsonResponse({ error: 'Bloqueio inválido.' }, 400);
    const result = await env.DB.prepare(
      'DELETE FROM appointment_blocks WHERE tenant_id=?1 AND id=?2',
    )
      .bind(tenant.id, body.id)
      .run();
    if (!result.meta.changes) return jsonResponse({ error: 'Bloqueio não encontrado.' }, 404);
    return jsonResponse({ success: true });
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  let professionalId = Number(body.professionalId);
  if (
    (!Number.isSafeInteger(professionalId) || professionalId <= 0) &&
    tenantConfig(tenant).team_structure === 'solo'
  ) {
    professionalId = (await ensureSoloProfessionalId(env.DB, tenant.id)) ?? 0;
  }
  const startsAt = typeof body.startsAt === 'string' ? body.startsAt : '';
  const endsAt = typeof body.endsAt === 'string' ? body.endsAt : '';
  if (
    !Number.isSafeInteger(professionalId) ||
    professionalId <= 0 ||
    !validLocalDate(startsAt) ||
    !validLocalDate(endsAt) ||
    startsAt >= endsAt
  )
    return jsonResponse(
      { error: 'Informe profissional, início e término válidos (horário de Brasília).' },
      400,
    );
  const professional = await getProfessionalById(env.DB, tenant.id, professionalId);
  if (!professional) return jsonResponse({ error: 'Profissional não encontrado.' }, 404);
  if (!professional.active)
    return jsonResponse({ error: 'Profissional não encontrado ou inativo.' }, 400);
  const result = await env.DB.prepare(
    'INSERT INTO appointment_blocks (tenant_id,professional_id,starts_at,ends_at) VALUES (?1,?2,?3,?4)',
  )
    .bind(tenant.id, professionalId, startsAt.replace('T', ' '), endsAt.replace('T', ' '))
    .run();
  return jsonResponse({ success: true, id: result.meta.last_row_id }, 201);
}
