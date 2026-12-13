import {
  OFFER_PAGE_TABS,
  offerPageVocabulary,
  type OfferPage,
  type PresetId,
} from './business-presets';
import { channelNames, connectionTab } from './dashboard-navigation';
import type { SupportedChannel } from './types';

// Contrato puro de prontidão: uma única fonte entre servidor (validação, revisão, ativação)
// e painel (Início, menu e Atendimento). Roda no Worker e no navegador.

export type ReadinessUse = 'simulate' | 'activate';

export const READINESS_CODES = [
  'identity',
  'offer_missing',
  'offer_incomplete',
  'professional',
  'schedule',
  'selection',
  'operation',
  'connection',
  'review',
  'description',
  'secondary',
  'first_test',
] as const;
export type ReadinessCode = (typeof READINESS_CODES)[number];

export type ReadinessScope = 'business' | 'offer' | 'person' | 'attendance' | 'connection';

export type ReadinessTarget = {
  tab: string;
  section?: string;
  field?: string;
  itemId?: string;
};

export type ReadinessIssue = {
  code: ReadinessCode;
  blocks: ReadinessUse[];
  scope: ReadinessScope;
  target: ReadinessTarget;
  /** Quantidade de itens ativos incompletos (ex.: 7 sugestões sem preço). */
  incompleteCount?: number;
  /** Códigos estáveis dos campos pendentes no item (sem depender de texto traduzido). */
  reasonCodes?: string[];
  attendanceId?: string;
  channelAccountId?: number;
  channel?: SupportedChannel;
};

/** Ordem de prioridade fechada definida no contrato de prontidão. */
export const READINESS_PRIORITY: Record<ReadinessCode, number> = {
  identity: 1,
  offer_missing: 2,
  offer_incomplete: 3,
  professional: 4,
  schedule: 5,
  selection: 6,
  operation: 7,
  connection: 8,
  review: 9,
  description: 10,
  secondary: 11,
  first_test: 12,
};

/** Mapa fechado de abas válidas para destinos de correção. */
export const READINESS_ALLOWED_TABS: ReadonlySet<string> = new Set([
  'workspace-settings',
  'servicos',
  'produtos',
  'cardapio',
  'pessoas',
  'agenda',
  'atendimento',
  'conexoes',
  'conexoes/whatsapp',
  'conexoes/instagram',
]);

export function readinessTarget(
  tab: string,
  extra?: Omit<ReadinessTarget, 'tab'>,
): ReadinessTarget {
  const safeTab = READINESS_ALLOWED_TABS.has(tab) ? tab : 'atendimento';
  return { tab: safeTab, ...extra };
}

export function sortReadinessIssues(issues: readonly ReadinessIssue[]): ReadinessIssue[] {
  return [...issues].sort((a, b) => READINESS_PRIORITY[a.code] - READINESS_PRIORITY[b.code]);
}

export function isBlockingIssue(issue: ReadinessIssue, use?: ReadinessUse): boolean {
  if (use) return issue.blocks.includes(use);
  return issue.blocks.length > 0;
}

export function blockingIssues(
  issues: readonly ReadinessIssue[],
  use?: ReadinessUse,
): ReadinessIssue[] {
  return sortReadinessIssues(issues.filter((issue) => isBlockingIssue(issue, use)));
}

export function recommendationIssues(issues: readonly ReadinessIssue[]): ReadinessIssue[] {
  return sortReadinessIssues(issues.filter((issue) => issue.blocks.length === 0));
}

export function nextReadinessDestination(
  issues: readonly ReadinessIssue[],
  use?: ReadinessUse,
): ReadinessTarget | null {
  const firstBlocking = blockingIssues(issues, use)[0];
  if (firstBlocking) return firstBlocking.target;
  return recommendationIssues(issues)[0]?.target ?? null;
}

export function offerTabForPage(page: OfferPage): string {
  return OFFER_PAGE_TABS[page];
}

export function connectionTarget(channel?: SupportedChannel): ReadinessTarget {
  return readinessTarget(channel ? connectionTab(channel) : 'conexoes');
}

export type ReadinessCopy = {
  title: string;
  action: string;
};

/**
 * Mensagens em português no cliente usando o vocabulário do ramo.
 * Nunca sugere adicionar quando já existem itens incompletos para completar.
 */
export function describeReadinessIssue(
  issue: ReadinessIssue,
  context?: { presetId?: PresetId | null; nicheTemplate?: string | null },
): ReadinessCopy {
  const presetId = context?.presetId;
  const page: OfferPage =
    issue.target.tab === 'cardapio'
      ? 'menu'
      : issue.target.tab === 'produtos'
        ? 'products'
        : 'services';
  const vocab = presetId
    ? offerPageVocabulary(presetId, page, context?.nicheTemplate ?? null)
    : { label: 'Ofertas', singular: 'item', plural: 'itens' };

  switch (issue.code) {
    case 'identity':
      return {
        title: 'Informe o nome público do negócio',
        action: 'Completar identidade',
      };
    case 'offer_missing':
      return {
        title: `Cadastre pelo menos um ${vocab.singular} para atender`,
        action: `Abrir ${vocab.label}`,
      };
    case 'offer_incomplete': {
      const count = issue.incompleteCount ?? 1;
      return {
        title:
          count > 1
            ? `Complete um dos ${count} ${vocab.plural} para usar no atendimento`
            : `Complete o ${vocab.singular} pendente para usar no atendimento`,
        action: `Completar ${vocab.singular}`,
      };
    }
    case 'professional':
      return {
        title: `Vincule quem atende o ${vocab.singular}`,
        action: 'Escolher quem atende',
      };
    case 'schedule':
      return {
        title: 'Confirme os horários disponíveis para agendar',
        action: 'Confirmar horários',
      };
    case 'selection':
      return {
        title: `Escolha quais ${vocab.plural} a IA pode oferecer`,
        action: 'Escolher no Atendimento',
      };
    case 'operation':
      return {
        title: 'Complete os dados de funcionamento do negócio',
        action: 'Abrir Configurações',
      };
    case 'connection': {
      const label = issue.channel ? channelNames[issue.channel] : 'WhatsApp ou Instagram';
      return {
        title: `Conecte ${label} para ligar a IA`,
        action: `Conectar ${label}`,
      };
    }
    case 'review':
      return {
        title: 'Revise as alterações antes de ligar a IA',
        action: 'Revisar atendimento',
      };
    case 'description':
      return {
        title: 'Adicione uma breve descrição do negócio',
        action: 'Completar descrição',
      };
    case 'secondary':
      return {
        title: `Complete também ${vocab.label} quando quiser oferecer`,
        action: `Abrir ${vocab.label}`,
      };
    case 'first_test':
      return {
        title: 'Teste o atendimento como cliente antes de ligar',
        action: 'Testar agora',
      };
  }
}
