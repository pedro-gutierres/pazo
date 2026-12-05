import { validLocalDate } from '../shared/dates';
import type { Env, Tenant } from '../shared/types';
import { commercialAccess, tenantConfig } from '../account';
import { getProfessionalById } from './professionals-repo';
import { jsonResponse, readJsonBody } from '../shared/http';
import { agendaBlockBody, agendaDeleteBody } from './agenda-contract';
import {
  createAppointmentBlock,
  deleteAppointmentBlock,
  listAppointmentBlocks,
} from './blocks-repo';
import { ensureSoloProfessionalId } from './solo';

const blockBodyLimit = 32 * 1024;

export async function agendaBlocks(request: Request, env: Env, tenant: Tenant, canManage: boolean) {
  const access = commercialAccess(tenant);
  if (request.method === 'GET') {
    const blocks = await listAppointmentBlocks(env.DB, tenant.id);
    return jsonResponse({ blocks });
  }
  if (!canManage || !access.can_prepare)
    return jsonResponse(
      { error: 'Inicie a preparação da agenda com o acesso do responsável.' },
      403,
    );
  if (request.method === 'DELETE') {
    const body = await readJsonBody(request, agendaDeleteBody, blockBodyLimit);
    if (body.id === undefined) return jsonResponse({ error: 'Bloqueio inválido.' }, 400);
    const deleted = await deleteAppointmentBlock(env.DB, tenant.id, body.id);
    if (!deleted) return jsonResponse({ error: 'Bloqueio não encontrado.' }, 404);
    return jsonResponse({ success: true });
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const body = await readJsonBody(request, agendaBlockBody, blockBodyLimit);
  let professionalId = Number(body.professionalId);
  if (
    (!Number.isSafeInteger(professionalId) || professionalId <= 0) &&
    tenantConfig(tenant).team_structure === 'solo'
  ) {
    professionalId = (await ensureSoloProfessionalId(env.DB, tenant.id)) ?? 0;
  }
  const startsAt = body.startsAt ?? '';
  const endsAt = body.endsAt ?? '';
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
  const id = await createAppointmentBlock(
    env.DB,
    tenant.id,
    professionalId,
    startsAt.replace('T', ' '),
    endsAt.replace('T', ' '),
  );
  return jsonResponse({ success: true, id }, 201);
}
