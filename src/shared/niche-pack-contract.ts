import type { HomePieces, PresetId } from './business-presets';
import type { IconName } from './icons';
import type { CatalogPriceType } from './vertical-contract';

// Pacote de nicho: tudo o que é próprio de um nicho (dentista, salão, estética) fica aqui como
// dado. O modelo (`preset_id`) continua sendo o motor; o nicho fica acima dele e é resolvido
// pelo `niche_template` do negócio. Módulo puro: roda no Worker e no painel.

export const READY_NICHE_IDS = [
  'dentist',
  'salon',
  'aesthetics',
  'restaurant',
  'clothing_store',
  'online_sales',
  'phone_repair',
  'real_estate',
] as const;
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
}

export interface NicheSettingsSection {
  id: string;
  title: string;
  questions: readonly string[];
}

export interface SuggestedOffer {
  name: string;
  category: string;
  offerKind?: 'service' | 'product' | 'order_item' | 'quote_service';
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
  /** Exemplo exibido no campo "Que nome seus clientes conhecem?". */
  nameExample?: string;
  questions: readonly NicheQuestion[];
  settingsSections: readonly NicheSettingsSection[];
  suggestedOffers: readonly SuggestedOffer[];
  aiInstructions: readonly string[];
  graveCases: readonly string[];
  /** O dia, os gráficos e a conversa de exemplo do Início. */
  home: HomePieces;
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

function normalizeOfferSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

/** Chave estável para rastrear adoção de uma oferta sugerida pelo pacote de nicho. */
export function suggestedOfferKey(packId: string, offer: Pick<SuggestedOffer, 'name'>): string {
  return `${packId}:${normalizeOfferSlug(offer.name)}`;
}

/** Sugestões do pacote ainda não adotadas (por chave estável ou nome normalizado sem chave). */
export function unadoptedSuggestedOffers(
  pack: NichePack,
  existingItems: ReadonlyArray<{ name?: string; suggestion_key?: string }>,
): Array<SuggestedOffer & { key: string }> {
  const usedKeys = new Set(
    existingItems.map((item) => item.suggestion_key?.trim()).filter(Boolean) as string[],
  );
  const usedNames = new Set(
    existingItems
      .filter((item) => !item.suggestion_key?.trim() && item.name?.trim())
      .map((item) => normalizeOfferSlug(item.name!)),
  );
  return pack.suggestedOffers
    .map((offer) => ({ ...offer, key: suggestedOfferKey(pack.id, offer) }))
    .filter((offer) => !usedKeys.has(offer.key) && !usedNames.has(normalizeOfferSlug(offer.name)));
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
