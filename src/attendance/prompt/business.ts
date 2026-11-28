import { formatProfessionalDailySchedule } from '../../agenda/solo';
import {
  bookableCatalogServices,
  catalogServices,
  professionalOffers,
  professionalScope,
  selectedCatalogItems,
} from '../../catalog/catalog';
import { ruleMeeting, meetingAllowsProfessional, type RuleDefinition } from '../../rules/contract';
import type { BotConfig, ProfessionalRecord } from '../../shared/types';
import type { PromptContext } from './types';

const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatWorkingDays(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map((d: number) => DAY_NAMES[Number(d)] ?? '')
        .filter(Boolean)
        .join(', ');
    }
  } catch {}
  return 'Seg a Sex';
}

function formatProfessionalServices(
  professional: ProfessionalRecord,
  cfg: BotConfig,
  rule: RuleDefinition | null | undefined,
  allowCatalogActions: boolean,
): string {
  const allServices = catalogServices(cfg);
  const scope = professionalScope(professional, allServices);
  const ruleServices =
    rule && rule.objective_type !== 'sell_link' && rule.objective_type !== 'support_triage'
      ? selectedCatalogItems(cfg, rule)
      : undefined;
  const candidateServices =
    allowCatalogActions || !ruleServices?.length ? bookableCatalogServices(cfg) : ruleServices;
  if (candidateServices.length > 0) {
    const offered = candidateServices
      .filter((service) => professionalOffers(scope, service.id))
      .map((service) => service.name);
    if (offered.length > 0) return offered.join(', ');
  }
  return 'Todos os serviços';
}

export function buildBusinessSection(
  cfg: BotConfig,
  context: PromptContext | undefined,
  canBookAny: boolean,
): string[] {
  const health = context?.modules?.health === true;
  const rule = context?.rule;
  const scheduling = rule?.objective_type === 'schedule_service';
  const meeting = ruleMeeting(rule);
  const businessName = cfg.clinic_name || 'nosso negócio';
  const isSolo = cfg.team_structure === 'solo';
  const serviceMode = cfg.service_mode;
  const hoursMode = cfg.hours_mode;
  const includeAddress =
    cfg.has_physical_address === true ||
    (cfg.has_physical_address === undefined && serviceMode !== 'online');
  const includeParking = includeAddress && serviceMode !== 'online';
  const includeOnline = serviceMode === 'online' || serviceMode === 'hybrid';
  const hoursLabel = isSolo
    ? 'Horários em que o responsável pode assumir conversas'
    : 'Horários em que a equipe pode assumir conversas';

  const lines: string[] = [
    'INFORMAÇÕES E POLÍTICAS DO NEGÓCIO',
    'DADOS DO NEGÓCIO',
    isSolo && cfg.solo_identity_mode === 'brand'
      ? `- Nome da marca / negócio: ${businessName}`
      : `- Nome: ${businessName}`,
  ];

  if (isSolo) {
    if (cfg.solo_identity_mode === 'brand' && cfg.solo_profile_name?.trim()) {
      lines.push(
        `- Profissional / responsável pelo atendimento: ${cfg.solo_profile_name.trim()} (atendimento individual sob a marca ${businessName}).`,
      );
    }
    lines.push(
      '- Estrutura de atendimento: Atendimento individual (o responsável trabalha sozinho, sem equipe). Refira-se ao atendimento humano de forma individual, sem dizer "nossa equipe" ou "um de nossos atendentes".',
    );
  }
  if (serviceMode === 'online') {
    lines.push(
      cfg.has_physical_address === true
        ? '- Formato de atendimento: 100% online (o negócio possui endereço físico/sede, mas o atendimento principal é online; informe o endereço abaixo apenas se o cliente perguntar onde o negócio fica).'
        : '- Formato de atendimento: 100% online (sem endereço físico para atendimento).',
    );
  } else if (serviceMode === 'hybrid') {
    lines.push(
      cfg.has_physical_address === false
        ? '- Formato de atendimento: Híbrido (atendimento presencial externo/a domicílio, sem endereço físico fixo, e atendimento online).'
        : '- Formato de atendimento: Híbrido (atendimento presencial e online).',
    );
  } else if (serviceMode === 'in_person') {
    lines.push(
      cfg.has_physical_address === false
        ? '- Formato de atendimento: Presencial sem endereço físico fixo (atendimento externo / a domicílio / no local combinado).'
        : '- Formato de atendimento: Presencial.',
    );
  }

  if (health && cfg.doctor_name) {
    lines.push(
      `- Responsável Técnico: ${cfg.doctor_name}${cfg.doctor_cro ? ` (${cfg.doctor_cro})` : ''}`,
    );
  }
  if (cfg.specialties && cfg.specialties.length > 0) {
    lines.push(`- Especialidades: ${cfg.specialties.join(', ')}`);
  }
  if (includeAddress && cfg.address) lines.push(`- Endereço: ${cfg.address}`);
  if (includeParking && cfg.parking) lines.push(`- Estacionamento: ${cfg.parking}`);
  if (includeOnline && cfg.online_service_details) {
    lines.push(`- Atendimento online e abrangência: ${cfg.online_service_details}`);
  }
  if (cfg.team_structure === 'team') {
    if (cfg.holiday_service !== undefined) {
      lines.push(
        cfg.holiday_service
          ? '- Atendimento em Feriados: O negócio atende em feriados.'
          : '- Feriados: O negócio não atende normalmente em feriados.',
      );
    }
  } else if (hoursMode === 'always') {
    lines.push(
      `- ${hoursLabel}: Todos os dias, 24 horas (atendimento e agendamentos disponíveis em qualquer dia e horário).`,
    );
  } else {
    if (cfg.hours) lines.push(`- ${hoursLabel}: ${cfg.hours}`);
    if (cfg.holiday_service !== undefined) {
      lines.push(
        cfg.holiday_service
          ? '- Atendimento em Feriados: O negócio atende em feriados.'
          : '- Feriados: O negócio não atende normalmente em feriados.',
      );
    }
  }
  if (cfg.delay_tolerance && !scheduling)
    lines.push(`- Tolerância para atrasos: ${cfg.delay_tolerance}`);
  if (cfg.emergency_contact) {
    lines.push(
      `- ${isSolo ? 'Contato do responsável/urgência' : 'Contato da equipe humana/urgência'}: ${cfg.emergency_contact}`,
    );
  }
  if (health && cfg.insurance) lines.push(`- Convênios / Planos / Reembolso: ${cfg.insurance}`);
  if (cfg.extra) lines.push('', 'INFORMAÇÕES ADICIONAIS DO NEGÓCIO:', cfg.extra);

  const allowCatalogActions = context?.allowCatalogActions === true;
  const professionals = (canBookAny ? (context?.professionals ?? []) : []).filter((pro) => {
    if (pro.active === 0) return false;
    if (meeting && !allowCatalogActions) return meetingAllowsProfessional(meeting, pro.id);
    return true;
  });

  if (professionals.length > 0) {
    if (isSolo) {
      const pro = professionals[0];
      const scheduleLabel =
        hoursMode === 'always' ? 'Todos os dias, 24 horas' : formatProfessionalDailySchedule(pro);
      const procLabel = formatProfessionalServices(pro, cfg, rule, allowCatalogActions);
      const breakText =
        hoursMode !== 'always' && pro.break_start && pro.break_end
          ? ` | Intervalo: ${pro.break_start} às ${pro.break_end}`
          : '';
      lines.push(
        '',
        'ATENDIMENTO E AGENDA DO RESPONSÁVEL:',
        `- [ID ${pro.id}] ${pro.name}${health && pro.cro_crm ? ` - ${pro.cro_crm}` : ''}: ` +
          `Atende ${scheduleLabel}${breakText} | Serviços: ${procLabel}`,
      );
    } else {
      lines.push('', 'EQUIPE DE PROFISSIONAIS & AGENDAS INDEPENDENTES:');
      for (const pro of professionals) {
        const scheduleLabel = formatProfessionalDailySchedule(pro);
        const procLabel = formatProfessionalServices(pro, cfg, rule, allowCatalogActions);
        const breakText =
          pro.break_start && pro.break_end
            ? ` | Intervalo: ${pro.break_start} às ${pro.break_end}`
            : '';
        lines.push(
          `- [ID ${pro.id}] ${pro.name}${health && pro.cro_crm ? ` - ${pro.cro_crm}` : ''}: ` +
            `Atende ${scheduleLabel}${breakText} | Serviços: ${procLabel}`,
        );
      }
      lines.push(
        '- IMPORTANTE: Cada profissional possui agenda própria. Horário ocupado de um profissional NÃO bloqueia outro profissional disponível no mesmo horário.',
      );
    }
  }

  return lines;
}
