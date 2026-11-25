import { bookableCatalogServices, catalogServices, professionalOffers, professionalScope, selectedCatalogItems } from '../../catalog/catalog';
import { funnelMeeting, meetingAllowsProfessional, type FunnelDefinition } from '../../funnels/contract';
import type { BotConfig, ProfessionalRecord } from '../../shared/types';
import type { PromptContext } from './types';

const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatWorkingDays(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((d: number) => DAY_NAMES[Number(d)] ?? '').filter(Boolean).join(', ');
    }
  } catch {}
  return 'Seg a Sex';
}

function formatProfessionalServices(
  professional: ProfessionalRecord,
  cfg: BotConfig,
  funnel: FunnelDefinition | null | undefined,
  allowCatalogActions: boolean,
): string {
  const allServices = catalogServices(cfg);
  const scope = professionalScope(professional, allServices);
  const funnelServices = funnel && funnel.objective_type !== 'sell_link' && funnel.objective_type !== 'support_triage'
    ? selectedCatalogItems(cfg, funnel)
    : undefined;
  const candidateServices = allowCatalogActions || !funnelServices?.length
    ? bookableCatalogServices(cfg)
    : funnelServices;
  if (candidateServices.length > 0) {
    const offered = candidateServices.filter(service => professionalOffers(scope, service.id)).map(service => service.name);
    if (offered.length > 0) return offered.join(', ');
  }
  return 'Todos os serviços';
}

export function buildBusinessSection(cfg: BotConfig, context: PromptContext | undefined, canBookAny: boolean): string[] {
  const health = context?.modules?.health === true;
  const funnel = context?.funnel;
  const scheduling = funnel?.objective_type === 'schedule_service';
  const meeting = funnelMeeting(funnel);
  const businessName = cfg.clinic_name || 'nosso negócio';

  const lines: string[] = [
    'INFORMAÇÕES E POLÍTICAS DO NEGÓCIO',
    'DADOS DO NEGÓCIO',
    `- Nome: ${businessName}`,
  ];

  if (health && cfg.doctor_name) {
    lines.push(`- Responsável Técnico: ${cfg.doctor_name}${cfg.doctor_cro ? ` (${cfg.doctor_cro})` : ''}`);
  }
  if (cfg.specialties && cfg.specialties.length > 0) {
    lines.push(`- Especialidades: ${cfg.specialties.join(', ')}`);
  }
  if (cfg.address) lines.push(`- Endereço: ${cfg.address}`);
  if (cfg.parking) lines.push(`- Estacionamento: ${cfg.parking}`);
  if (cfg.hours) lines.push(`- Horários em que a equipe pode assumir conversas: ${cfg.hours}`);
  if (cfg.holiday_service !== undefined) {
    lines.push(cfg.holiday_service
      ? '- Atendimento em Feriados: O negócio atende em feriados.'
      : '- Feriados: O negócio não atende normalmente em feriados.');
  }
  if (cfg.delay_tolerance && !scheduling) lines.push(`- Tolerância para atrasos: ${cfg.delay_tolerance}`);
  if (cfg.emergency_contact) lines.push(`- Contato da equipe humana/urgência: ${cfg.emergency_contact}`);
  if (health && cfg.insurance) lines.push(`- Convênios / Planos / Reembolso: ${cfg.insurance}`);
  if (cfg.extra) lines.push('', 'INFORMAÇÕES ADICIONAIS DO NEGÓCIO:', cfg.extra);

  const allowCatalogActions = context?.allowCatalogActions === true;
  const professionals = (canBookAny ? context?.professionals ?? [] : []).filter(pro => {
    if (pro.active === 0) return false;
    if (meeting && !allowCatalogActions) return meetingAllowsProfessional(meeting, pro.id);
    return true;
  });

  if (professionals.length > 0) {
    lines.push('', 'EQUIPE DE PROFISSIONAIS & AGENDAS INDEPENDENTES:');
    for (const pro of professionals) {
      const daysLabel = formatWorkingDays(pro.working_days);
      const procLabel = formatProfessionalServices(pro, cfg, funnel, allowCatalogActions);
      const breakText = pro.break_start && pro.break_end ? ` | Intervalo: ${pro.break_start} às ${pro.break_end}` : '';
      lines.push(
        `- [ID ${pro.id}] ${pro.name}${health && pro.cro_crm ? ` - ${pro.cro_crm}` : ''}: `
        + `Atende ${daysLabel} das ${pro.start_hour} às ${pro.end_hour}${breakText} | Serviços: ${procLabel}`,
      );
    }
    lines.push('- IMPORTANTE: Cada profissional possui agenda própria. Horário ocupado de um profissional NÃO bloqueia outro profissional disponível no mesmo horário.');
  }

  return lines;
}
