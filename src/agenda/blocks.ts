import { tenantConfig } from '../account';
import { validLocalDate } from '../shared/dates';
import { AppError } from '../shared/errors';
import type { Tenant } from '../shared/types';
import type { AgendaBlockInput } from './agenda-contract';
import {
  createAppointmentBlock,
  deleteAppointmentBlock,
  listAppointmentBlocks,
} from './blocks-repo';
import { getProfessionalById } from './professionals-repo';
import { ensureSoloProfessionalId } from './solo';

export async function listAgendaBlocks(db: D1Database, tenantId: string) {
  return { blocks: await listAppointmentBlocks(db, tenantId) };
}

export async function removeAgendaBlock(
  db: D1Database,
  tenant: Tenant,
  canManage: boolean,
  id: number | undefined,
) {
  if (!canManage || tenant.active !== 1) {
    throw new AppError(
      403,
      undefined,
      'Inicie a preparação da agenda com o acesso do responsável.',
    );
  }
  if (id === undefined) throw new AppError(400, undefined, 'Bloqueio inválido.');
  const deleted = await deleteAppointmentBlock(db, tenant.id, id);
  if (!deleted) throw new AppError(404, undefined, 'Bloqueio não encontrado.');
  return { success: true };
}

export async function createAgendaBlock(
  db: D1Database,
  tenant: Tenant,
  canManage: boolean,
  body: AgendaBlockInput,
) {
  if (!canManage || tenant.active !== 1) {
    throw new AppError(
      403,
      undefined,
      'Inicie a preparação da agenda com o acesso do responsável.',
    );
  }
  let professionalId = Number(body.professionalId);
  if (
    (!Number.isSafeInteger(professionalId) || professionalId <= 0) &&
    tenantConfig(tenant).team_structure === 'solo'
  ) {
    professionalId = (await ensureSoloProfessionalId(db, tenant.id)) ?? 0;
  }
  const startsAt = body.startsAt ?? '';
  const endsAt = body.endsAt ?? '';
  if (
    !Number.isSafeInteger(professionalId) ||
    professionalId <= 0 ||
    !validLocalDate(startsAt) ||
    !validLocalDate(endsAt) ||
    startsAt >= endsAt
  ) {
    throw new AppError(
      400,
      undefined,
      'Informe profissional, início e término válidos (horário de Brasília).',
    );
  }
  const professional = await getProfessionalById(db, tenant.id, professionalId);
  if (!professional) throw new AppError(404, undefined, 'Profissional não encontrado.');
  if (!professional.active) {
    throw new AppError(400, undefined, 'Profissional não encontrado ou inativo.');
  }
  const id = await createAppointmentBlock(
    db,
    tenant.id,
    professionalId,
    startsAt.replace('T', ' '),
    endsAt.replace('T', ' '),
  );
  return { success: true, id };
}
