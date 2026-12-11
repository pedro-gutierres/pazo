import type { HomeNumberId, PresetId } from './business-presets';
import type { IconName } from './icons';
import type { CatalogPriceType } from './vertical-contract';

// Pacote de ramo: tudo o que é próprio de um ramo (dentista, salão, estética) fica aqui como
// dado. O modelo (`preset_id`) continua sendo o motor; o ramo fica acima dele e é resolvido
// pelo `niche_template` do negócio. Módulo puro: roda no Worker e no painel.

export const READY_NICHE_IDS = ['dentist', 'salon', 'aesthetics'] as const;
export type ReadyNicheId = (typeof READY_NICHE_IDS)[number];

export type NicheAnswerValue = string | boolean;
export type NicheAnswers = Record<string, NicheAnswerValue>;

export interface NicheQuestion {
  /** Chave em `NicheAnswers`, em snake_case. */
  id: string;
  /** Pergunta na voz do Pazo. */
  text: string;
  kind: 'yes_no' | 'choice' | 'text';
  options?: readonly { value: string; label: string }[];
  showIf?: { question: string; equals: NicheAnswerValue };
  /** Frase que a IA lê; `{value}` recebe a resposta (sim/não, o rótulo da opção ou o texto). */
  fact: string;
  required?: boolean;
}

export interface NicheSettingsSection {
  id: string;
  title: string;
  questions: readonly string[];
}

export interface SuggestedOffer {
  name: string;
  category: string;
  duration?: string;
  price_type: CatalogPriceType;
  return_after_days?: number;
}

export interface NicheTestConversation {
  message: string;
  grave?: boolean;
}

export interface NichePack {
  /** `ReadyNicheId` ou `base:<PresetId>`. */
  id: string;
  ready: boolean;
  label: string;
  icon: IconName;
  health: boolean;
  /** Modelos possíveis; o primeiro é o padrão. */
  presets: readonly PresetId[];
  presetFor(answers: NicheAnswers): PresetId;
  questions: readonly NicheQuestion[];
  settingsSections: readonly NicheSettingsSection[];
  suggestedOffers: readonly SuggestedOffer[];
  aiInstructions: readonly string[];
  graveCases: readonly string[];
  homeNumbers: readonly HomeNumberId[];
  testConversations: readonly NicheTestConversation[];
}

export function isReadyNicheId(value: unknown): value is ReadyNicheId {
  return typeof value === 'string' && (READY_NICHE_IDS as readonly string[]).includes(value);
}

/** Perguntas que fazem sentido com as respostas atuais (respeita `showIf`). */
export function visibleNicheQuestions(
  pack: NichePack,
  answers: NicheAnswers,
): readonly NicheQuestion[] {
  return pack.questions.filter((q) => !q.showIf || answers[q.showIf.question] === q.showIf.equals);
}

function answerText(question: NicheQuestion, value: NicheAnswerValue): string | null {
  if (question.kind === 'yes_no')
    return typeof value === 'boolean' ? (value ? 'sim' : 'não') : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  if (question.kind === 'choice')
    return question.options?.find((option) => option.value === value)?.label ?? null;
  return value.trim();
}

/** Frases para a IA a partir das respostas visíveis e preenchidas. */
export function nicheFacts(pack: NichePack, answers: NicheAnswers): string[] {
  return visibleNicheQuestions(pack, answers).flatMap((question) => {
    const value = answers[question.id];
    if (value === undefined) return [];
    const text = answerText(question, value);
    return text === null ? [] : [question.fact.replace('{value}', text)];
  });
}

/** Mantém só as respostas de perguntas visíveis e com o tipo certo. */
export function cleanNicheAnswers(pack: NichePack, answers: NicheAnswers): NicheAnswers {
  const clean: NicheAnswers = {};
  for (const question of pack.questions) {
    const value = answers[question.id];
    if (value === undefined) continue;
    if (question.kind === 'yes_no' && typeof value === 'boolean') clean[question.id] = value;
    if (question.kind === 'choice' && question.options?.some((option) => option.value === value))
      clean[question.id] = value;
    if (question.kind === 'text' && typeof value === 'string' && value.trim())
      clean[question.id] = value.trim().slice(0, 300);
  }
  const visible = new Set(visibleNicheQuestions(pack, clean).map((q) => q.id));
  return Object.fromEntries(Object.entries(clean).filter(([id]) => visible.has(id)));
}
