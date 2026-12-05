import { formatProfessionalDailySchedule } from '../../agenda';
import {
  bookableCatalogServices,
  professionalOffers,
  professionalScope,
  selectedCatalogItems,
} from '../../catalog';
import { ruleMeeting, meetingAllowsProfessional, type RuleDefinition } from '../../rules';
import type { BotConfig, CatalogItem, ProfessionalRecord } from '../../shared/types';
import {
  type BusinessOffering,
  type InPersonLocation,
  businessHasAddress,
  offers,
  offersPickup,
  offersServices,
  offersShipping,
} from '../../account';
import type { PromptContext } from './prompt-types';

function formatProfessionalServices(
  professional: ProfessionalRecord,
  catalog: readonly CatalogItem[],
  rule: RuleDefinition | null | undefined,
  allowCatalogActions: boolean,
): string {
  const scope = professionalScope(professional);
  const ruleServices =
    rule && rule.objective_type !== 'sell_link' && rule.objective_type !== 'support_triage'
      ? selectedCatalogItems(catalog, rule)
      : undefined;
  const candidateServices =
    allowCatalogActions || !ruleServices?.length ? bookableCatalogServices(catalog) : ruleServices;
  if (candidateServices.length > 0) {
    const offered = candidateServices
      .filter((service) => professionalOffers(scope, service.id))
      .map((service) => service.name);
    if (offered.length > 0) return offered.join(', ');
  }
  return 'Todos os serviços';
}

const offeringPromptNames: Record<BusinessOffering, string> = {
  in_person_services: 'serviços presenciais',
  online_services: 'serviços online',
  physical_products: 'produtos físicos',
  digital_products: 'produtos digitais',
};

/** "a, b e c" */
function listPt(items: string[]) {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0];
}

const inPersonPromptLines: Record<InPersonLocation, string> = {
  own_place: '- Atendimento presencial: no endereço do negócio.',
  client_place:
    '- Atendimento presencial: no local do cliente (a domicílio ou no lugar combinado). O negócio não recebe clientes num endereço fixo.',
  both: '- Atendimento presencial: no endereço do negócio ou no local do cliente (pergunte a preferência).',
};

function deliveryLines(cfg: BotConfig): string[] {
  if (!offers(cfg, 'physical_products')) return [];
  const shipping = offersShipping(cfg);
  const pickup = offersPickup(cfg);
  if (!shipping && !pickup) return [];
  const lines = [
    `- Entrega dos produtos físicos: ${
      shipping && pickup
        ? 'envio ou retirada no endereço do negócio'
        : shipping
          ? 'envio (não há retirada no local)'
          : 'retirada no endereço do negócio (não há envio)'
    }. Vale para todos os produtos físicos, exceto quando o produto tiver uma condição de entrega própria no catálogo.`,
  ];
  if (shipping && cfg.delivery_details?.trim())
    lines.push(`- Área de entrega, prazo e frete: ${cfg.delivery_details.trim()}`);
  return lines;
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
  const businessName = cfg.business_name || 'nosso negócio';
  const isSolo = cfg.team_structure === 'solo';
  const hoursMode = cfg.hours_mode;
  const hasAddress = businessHasAddress(cfg);
  const offerings = (cfg.offerings ?? []).filter((item) => item in offeringPromptNames);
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
  if (cfg.business_description?.trim())
    lines.push(`- Sobre o negócio: ${cfg.business_description.trim()}`);
  if (offerings.length)
    lines.push(
      `- O que o negócio oferece: ${listPt(offerings.map((item) => offeringPromptNames[item]))} (não prometa outros formatos).`,
    );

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
  if (offers(cfg, 'in_person_services') && cfg.in_person_location)
    lines.push(inPersonPromptLines[cfg.in_person_location]);
  if (offers(cfg, 'online_services') && cfg.online_service_details?.trim())
    lines.push(`- Atendimento online e abrangência: ${cfg.online_service_details.trim()}`);

  if (health && cfg.doctor_name) {
    lines.push(
      `- Responsável Técnico: ${cfg.doctor_name}${cfg.doctor_cro ? ` (${cfg.doctor_cro})` : ''}`,
    );
  }
  if (hasAddress && cfg.address) lines.push(`- Endereço: ${cfg.address}`);
  if (hasAddress && cfg.parking) lines.push(`- Como chegar e estacionar: ${cfg.parking}`);
  lines.push(...deliveryLines(cfg));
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
  if (cfg.delay_tolerance && offersServices(cfg) && !scheduling)
    lines.push(`- Tolerância para atrasos: ${cfg.delay_tolerance}`);
  if (health && cfg.insurance) lines.push(`- Convênios / Planos / Reembolso: ${cfg.insurance}`);

  const allowCatalogActions = context?.allowCatalogActions === true;
  const catalog = context?.catalog ?? [];
  const professionals = (canBookAny ? (context?.professionals ?? []) : []).filter((pro) => {
    if (pro.active === 0) return false;
    if (meeting && !allowCatalogActions) return meetingAllowsProfessional(meeting, pro.id);
    return true;
  });

  if (professionals.length > 0) {
    if (isSolo) {
      const pro = professionals[0];
      if (pro) {
        const scheduleLabel =
          hoursMode === 'always' ? 'Todos os dias, 24 horas' : formatProfessionalDailySchedule(pro);
        const procLabel = formatProfessionalServices(pro, catalog, rule, allowCatalogActions);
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
      }
    } else {
      lines.push('', 'EQUIPE DE PROFISSIONAIS & AGENDAS INDEPENDENTES:');
      for (const pro of professionals) {
        const scheduleLabel = formatProfessionalDailySchedule(pro);
        const procLabel = formatProfessionalServices(pro, catalog, rule, allowCatalogActions);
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
