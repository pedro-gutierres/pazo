import * as v from 'valibot';
import {
  CLOSES_BY,
  CREATION_MAX_TURNS,
  DECISIVE_FIELDS,
  SHEET_CERTAINTIES,
  SHEET_OFFERS,
  type DecisiveField,
} from '../shared/business-sheet';
import { CREATABLE_PRESET_IDS } from '../shared/business-presets';
import { GROWTH_ADDON_IDS } from '../shared/vertical-contract';

// Contratos das perguntas de criação do negócio. Roda no painel e no Worker: não importe nada
// que dependa do Worker.

/** Primeira pergunta, sempre a mesma. As seguintes vêm do servidor. */
export const CREATION_FIRST_QUESTION = 'Com o que você trabalha?';

const creationTurn = v.object({
  question: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  answer: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(600)),
});
export type CreationTurn = v.InferOutput<typeof creationTurn>;

/** Corpo de POST /api/business-creation/step: a conversa inteira até aqui, sem estado no servidor. */
export const creationStepBody = v.object({
  turns: v.pipe(v.array(creationTurn), v.minLength(1), v.maxLength(CREATION_MAX_TURNS)),
});

/** Corpo de POST /api/workspaces e de POST /api/workspace/rebuild: a decisão assinada. */
export const creationDecisionBody = v.object({
  decision: v.pipe(v.string(), v.minLength(10), v.maxLength(4000)),
});

export interface CreationQuestion {
  text: string;
  /** Opções rápidas; o dono sempre pode escrever outra resposta. */
  options: string[];
  field: DecisiveField;
}

export type CreationOutReason = 'closes_elsewhere' | 'unsupported' | 'not_ready';

export type CreationStepResult =
  | { kind: 'ask'; question: CreationQuestion; asked: number; max: number }
  | { kind: 'out'; reason: CreationOutReason }
  | { kind: 'ready'; decision: string; name: string; label: string };

/** Perfil inicial que as respostas já trouxeram (nunca é perguntado de novo). */
export const creationProfileSchema = v.object({
  business_description: v.optional(v.pipe(v.string(), v.maxLength(300))),
  address: v.optional(v.pipe(v.string(), v.maxLength(300))),
  hours: v.optional(v.pipe(v.string(), v.maxLength(300))),
  service_location_details: v.optional(v.pipe(v.string(), v.maxLength(300))),
});
export type CreationProfile = v.InferOutput<typeof creationProfileSchema>;

/** O que a decisão assinada carrega: só o servidor monta, e a criação só aceita assinada. */
export const creationDecisionSchema = v.object({
  v: v.literal(1),
  exp: v.number(),
  preset_id: v.picklist(CREATABLE_PRESET_IDS),
  niche_template: v.nullable(v.string()),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
  team_structure: v.nullable(v.picklist(['solo', 'team'])),
  profile: creationProfileSchema,
  options: v.object({
    delivery: v.nullable(v.boolean()),
    pickup: v.nullable(v.boolean()),
    preorder: v.nullable(v.boolean()),
  }),
  /** Ferramentas de crescimento; sem a lista, valem as padrão do tipo e do vocabulário. */
  addons: v.optional(v.array(v.picklist(GROWTH_ADDON_IDS))),
});
export type CreationDecision = v.InferOutput<typeof creationDecisionSchema>;

function sheetField<T extends v.GenericSchema>(value: T) {
  return v.object({
    value: v.nullable(value),
    certainty: v.picklist(SHEET_CERTAINTIES),
  });
}

const modelQuestion = v.nullable(
  v.object({
    text: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
    options: v.pipe(
      v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
      v.maxLength(6),
    ),
  }),
);

/** Resposta do modelo: a ficha inteira e uma pergunta pronta para cada campo decisivo em aberto. */
export const creationModelOutput = v.object({
  sheet: v.object({
    segment: sheetField(v.pipe(v.string(), v.maxLength(80))),
    niche: sheetField(v.pipe(v.string(), v.maxLength(60))),
    closes_by: sheetField(v.picklist(CLOSES_BY)),
    offer: sheetField(v.picklist(SHEET_OFFERS)),
    fixed_price: sheetField(v.boolean()),
    sells_products: sheetField(v.boolean()),
    health: sheetField(v.boolean()),
    delivery: sheetField(v.boolean()),
    pickup: sheetField(v.boolean()),
    preorder: sheetField(v.boolean()),
    at_customer: sheetField(v.boolean()),
    team: sheetField(v.picklist(['solo', 'team'])),
    name: sheetField(v.pipe(v.string(), v.maxLength(120))),
    city: sheetField(v.pipe(v.string(), v.maxLength(120))),
    address: sheetField(v.pipe(v.string(), v.maxLength(300))),
    hours: sheetField(v.pipe(v.string(), v.maxLength(300))),
  }),
  label: v.pipe(v.string(), v.maxLength(80)),
  questions: v.object(
    Object.fromEntries(DECISIVE_FIELDS.map((field) => [field, modelQuestion])) as Record<
      DecisiveField,
      typeof modelQuestion
    >,
  ),
});
export type CreationModelOutput = v.InferOutput<typeof creationModelOutput>;
