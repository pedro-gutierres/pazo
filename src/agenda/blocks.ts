import { tenantConfig } from '../account';
import { validLocalDate } from '../shared/dates';
import { AppError } from '../shared/errors';
import type { Tenant } from '../shared/types';
import type { AgendaBlock, AgendaBlockInput } from './agenda-contract';
import {
  createAppointmentBlock,
  deleteAppointmentBlock,
  listAppointmentBlocks,
} from './blocks-repo';
import { getProfessionalById, listProfessionals } from './professionals-repo';
import { ensureSoloProfessionalId } from './solo';

export async function listAgendaBlocks(
  db: D1Database,
  tenantId: string,
): Promise<{ blocks: AgendaBlock[] }> {
  return { blocks: await listAppointmentBlocks(db, tenantId) };
}

export async function removeAgendaBlock(
  db: D1Database,
  tenant: Tenant,
  canManage: boolean,
  id: number | undefined,
): Promise<{ success: true }> {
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
): Promise<{ success: true; id: number; ids?: number[] }> {
  if (!canManage || tenant.active !== 1) {
    throw new AppError(
      403,
      undefined,
      'Inicie a preparação da agenda com o acesso do responsável.',
    );
  }
  const startsAt = body.startsAt ?? '';
  const endsAt = body.endsAt ?? '';
  const invalid = () =>
    new AppError(
      400,
      undefined,
      'Informe profissional, início e término válidos (horário de Brasília).',
    );
  if (!validLocalDate(startsAt) || !validLocalDate(endsAt) || startsAt >= endsAt) throw invalid();
  const starts = startsAt.replace('T', ' ');
  const ends = endsAt.replace('T', ' ');

  if (body.everyone) {
    // "Todos" na Agenda: um bloqueio para cada profissional ativo (no solo, o próprio dono).
    const soloId =
      tenantConfig(tenant).team_structure === 'solo'
        ? await ensureSoloProfessionalId(db, tenant.id)
        : null;
    const people = soloId ? [{ id: soloId }] : await listProfessionals(db, tenant.id, true);
    if (!people.length) throw new AppError(400, undefined, 'Cadastre quem atende antes.');
    const ids: number[] = [];
    for (const person of people) {
      ids.push(await createAppointmentBlock(db, tenant.id, person.id, starts, ends));
    }
    return { success: true, id: ids[0]!, ids };
  }

  let professionalId = Number(body.professionalId);
  if (
    (!Number.isSafeInteger(professionalId) || professionalId <= 0) &&
    tenantConfig(tenant).team_structure === 'solo'
  ) {
    professionalId = (await ensureSoloProfessionalId(db, tenant.id)) ?? 0;
  }
  if (!Number.isSafeInteger(professionalId) || professionalId <= 0) throw invalid();
  const professional = await getProfessionalById(db, tenant.id, professionalId);
  if (!professional) throw new AppError(404, undefined, 'Profissional não encontrado.');
  if (!professional.active) {
    throw new AppError(400, undefined, 'Profissional não encontrado ou inativo.');
  }
  const id = await createAppointmentBlock(db, tenant.id, professionalId, starts, ends);
  return { success: true, id };
}
