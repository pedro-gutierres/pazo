import { tenantConfig } from '../account';
import {
  bookableCatalogServices,
  catalogServices,
  type ProfessionalScope,
  professionalOffersService,
} from '../catalog';
import { AppError } from '../shared/errors';
import type { ProfessionalRecord, Tenant } from '../shared/types';
import type { CreateProfessionalInput, UpdateProfessionalInput } from './agenda-contract';
import {
  createProfessional,
  deleteProfessional,
  getProfessionalById,
  listProfessionals,
  updateProfessional,
} from './professionals-repo';

const professionalTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;

const soloModeErrors = {
  create:
    'Este negócio está configurado como atendimento individual. Altere seus dados em Configurações do Negócio ou mude para equipe.',
  update:
    'Este negócio está configurado como atendimento individual. Altere seus dados e horários em Configurações do Negócio.',
  delete:
    'Este negócio está configurado como atendimento individual. Mude para equipe em Configurações do Negócio para gerenciar profissionais.',
} as const;

export function normalizeProfessionalTime(value: string | null | undefined) {
  return typeof value === 'string' ? value.trim() || null : value;
}

export function professionalHoursError(
  start: unknown,
  end: unknown,
  breakStart: unknown,
  breakEnd: unknown,
) {
  if (
    typeof start !== 'string' ||
    typeof end !== 'string' ||
    !professionalTime.test(start) ||
    !professionalTime.test(end) ||
    start >= end
  ) {
    return 'Informe um horário de atendimento válido, com início anterior ao fim.';
  }
  if (breakStart === null && breakEnd === null) return;
  if (breakStart === null || breakEnd === null) return 'Informe o início e o fim do almoço.';
  if (
    typeof breakStart !== 'string' ||
    typeof breakEnd !== 'string' ||
    !professionalTime.test(breakStart) ||
    !professionalTime.test(breakEnd) ||
    breakStart >= breakEnd
  ) {
    return 'Informe um intervalo de almoço válido, com início anterior ao fim.';
  }
  if (breakStart < start || breakEnd > end)
    return 'O intervalo de almoço deve ficar dentro do horário de atendimento.';
}

export function resolveCatalogScope(
  scope: ProfessionalScope | undefined,
  services: ReturnType<typeof catalogServices>,
): ProfessionalScope | undefined {
  if (!scope) return;
  const { mode, ids } = scope;
  if (ids.some((id) => !services.some((service) => service.id === id))) {
    throw new AppError(404, undefined, 'Selecione apenas serviços deste negócio.');
  }
  return { mode, ids: [...new Set(ids)] };
}

export function assertTeamProfessionalsAllowed(
  tenant: Tenant,
  action: keyof typeof soloModeErrors,
) {
  if (tenantConfig(tenant).team_structure === 'solo') {
    throw new AppError(409, undefined, soloModeErrors[action]);
  }
}

export async function listProfessionalsDirectory(
  db: D1Database,
  tenant: Tenant,
  activeOnly: boolean,
) {
  const professionals = await listProfessionals(db, tenant.id, activeOnly);
  if (activeOnly) return { professionals };
  const config = tenantConfig(tenant);
  const services = bookableCatalogServices(config).map(({ id, name, duration }) => ({
    id,
    name,
    duration,
    professionalIds: professionals
      .filter(
        (professional) =>
          professional.active && professionalOffersService(professional, config, id),
      )
      .map((professional) => professional.id),
  }));
  return { professionals, services };
}

export async function registerProfessional(
  db: D1Database,
  tenant: Tenant,
  input: CreateProfessionalInput,
) {
  assertTeamProfessionalsAllowed(tenant, 'create');
  const name = input.name?.trim();
  if (!name) {
    throw new AppError(400, undefined, 'Nome do profissional é obrigatório.');
  }

  const startHour = normalizeProfessionalTime(input.startHour) ?? '08:00';
  const endHour = normalizeProfessionalTime(input.endHour) ?? '18:00';
  const breakStart = normalizeProfessionalTime(input.breakStart) ?? null;
  const breakEnd = normalizeProfessionalTime(input.breakEnd) ?? null;
  const hoursError = professionalHoursError(startHour, endHour, breakStart, breakEnd);
  if (hoursError) throw new AppError(400, undefined, hoursError);

  const workingDays = input.workingDays
    ? input.workingDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    : [1, 2, 3, 4, 5];
  if (workingDays.length === 0) {
    throw new AppError(400, undefined, 'Selecione pelo menos 1 dia de atendimento.');
  }

  const catalogScope = resolveCatalogScope(
    input.catalogScope,
    catalogServices(tenantConfig(tenant)),
  );
  const id = await createProfessional(db, tenant.id, {
    name,
    croCrm: input.croCrm,
    workingDays,
    startHour,
    endHour,
    breakStart,
    breakEnd,
    catalogScope,
    color: input.color,
    active: input.active,
  });
  return { success: true, id };
}

export async function modifyProfessional(
  db: D1Database,
  tenant: Tenant,
  input: UpdateProfessionalInput,
) {
  assertTeamProfessionalsAllowed(tenant, 'update');
  const { id, ...fields } = input;
  if (!id) {
    throw new AppError(400, undefined, 'id obrigatório');
  }

  if (fields.workingDays?.length === 0) {
    throw new AppError(400, undefined, 'Selecione pelo menos 1 dia de atendimento.');
  }

  const catalogScope = resolveCatalogScope(
    fields.catalogScope,
    catalogServices(tenantConfig(tenant)),
  );
  const expected = fields.expectedCatalogScope;
  const startHour = fields.startHour?.trim();
  const endHour = fields.endHour?.trim();
  const breakStart = normalizeProfessionalTime(fields.breakStart);
  const breakEnd = normalizeProfessionalTime(fields.breakEnd);
  let expectedHours: ProfessionalRecord | null = null;
  if ([startHour, endHour, breakStart, breakEnd].some((value) => value !== undefined)) {
    expectedHours = await getProfessionalById(db, tenant.id, id);
    if (!expectedHours) throw new AppError(404, undefined, 'Profissional não encontrado.');
    const hoursError = professionalHoursError(
      startHour === undefined ? expectedHours.start_hour : startHour,
      endHour === undefined ? expectedHours.end_hour : endHour,
      breakStart === undefined ? expectedHours.break_start : breakStart,
      breakEnd === undefined ? expectedHours.break_end : breakEnd,
    );
    if (hoursError) throw new AppError(400, undefined, hoursError);
  }

  const updated = await updateProfessional(db, tenant.id, id, {
    ...fields,
    startHour,
    endHour,
    breakStart,
    breakEnd,
    catalogScope,
    expectedHours: expectedHours ?? undefined,
  });
  if (!updated) {
    if ((expected || expectedHours) && (await getProfessionalById(db, tenant.id, id))) {
      throw new AppError(
        409,
        undefined,
        'O cadastro deste profissional mudou. Reabra o cadastro antes de salvar.',
      );
    }
    throw new AppError(404, undefined, 'Profissional não encontrado.');
  }
  return { success: true };
}

export async function removeProfessional(db: D1Database, tenant: Tenant, id: number) {
  assertTeamProfessionalsAllowed(tenant, 'delete');
  try {
    if (!(await deleteProfessional(db, tenant.id, id))) {
      throw new AppError(404, undefined, 'Profissional não encontrado.');
    }
    return { success: true };
  } catch (err) {
    if (String(err).includes('PROFESSIONAL_IN_USE')) {
      throw new AppError(
        409,
        undefined,
        'Este profissional possui consultas ou bloqueios. Reorganize os horários antes de remover; você também pode pausá-lo.',
      );
    }
    throw err;
  }
}
