import { parseWorkspaceModules } from '../account';
import { catalogReady, catalogSelection, professionalOffersService, serviceIds } from '../catalog';
import { listProfessionals } from '../agenda';
import type { Tenant } from '../shared/types';
import { ruleMeeting, type ResolvedRule } from './contract';
import { RuleInputError } from './rule-validation-contract';

export async function validateEffectiveRule(
  db: D1Database,
  tenant: Tenant,
  rule: ResolvedRule,
  requireAllClosers = true,
) {
  const meeting = ruleMeeting(rule);
  const selected = catalogSelection(rule);
  if (!selected) return;
  const items = tenant.catalog;
  if (selected.some((id) => !items.some((item) => item?.id === id)))
    throw new RuleInputError('Item do catálogo não encontrado.', 404);
  const agenda = Boolean(serviceIds(rule));
  const professionals = agenda ? await listProfessionals(db, tenant.id, !meeting) : undefined;
  if (
    requireAllClosers &&
    meeting?.professional_ids.some((id) => !professionals?.some((pro) => pro.id === id))
  ) {
    throw new RuleInputError('Profissional não encontrado.', 404);
  }
  const closers =
    professionals?.filter(
      (professional) =>
        professional.active === 1 &&
        meeting?.professional_ids.includes(professional.id) &&
        professionalOffersService(professional, meeting.service_id),
    ) ?? [];
  if (
    (requireAllClosers && meeting && closers.length !== meeting.professional_ids.length) ||
    (agenda && !parseWorkspaceModules(tenant).agenda) ||
    !catalogReady(items, rule, professionals)
  ) {
    throw new RuleInputError(
      meeting
        ? 'Escolha um serviço disponível no catálogo e closers ativos vinculados a ele.'
        : 'Selecione somente itens disponíveis do catálogo deste negócio.',
    );
  }
  rule.catalog_ready = true;
  rule.professional_active = Boolean(meeting);
}
