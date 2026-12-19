import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { NicheAnswers } from '../../shared/niche-pack-contract';
import type { SetupHours } from '../../shared/setup-steps';
import type { SupportedChannel } from '../../shared/types';
import type { WorkspaceHome } from './workspace-home-contract';

// Passos de um negócio novo: o que já foi respondido e o que cada passo grava.

export type SetupChannelChoice = SupportedChannel | 'both';

export interface SetupOffer {
  /** Item que já está no catálogo. */
  id?: string;
  /** Sugestão do nicho de onde ele veio. */
  key?: string;
  name: string;
  /** Como o dono digita, em reais; vazio = sem preço definido. */
  price: string;
  /** O preço é o valor inicial ("a partir de"). */
  from?: boolean;
  /** Sem preço de propósito: é de graça ou depende das opções do cardápio. */
  unpriced?: 'free' | 'options';
  /** Venda por link. */
  note?: string;
  link?: string;
  digital?: boolean;
}

export interface SetupDelivery {
  mode: 'delivery' | 'pickup' | 'both';
  zones: { id?: string; name: string; fee: string }[];
  minutes: number;
  pix: boolean;
  pix_key: string;
  on_delivery: boolean;
}

export interface WorkspaceSetup {
  /** Passos na ordem do nicho (`setupSteps`). */
  steps: { id: string; done: boolean }[];
  channels: {
    choice: SetupChannelChoice | null;
    /** Nome da conta conectada; `null` sem conexão. */
    whatsapp: string | null;
    instagram: string | null;
  };
  offers: SetupOffer[];
  /** Todas as do nicho, inclusive as que já entraram em `offers`. */
  suggestions: SetupOffer[];
  /** Como a pessoa recebe depois de pagar (venda por link). */
  fulfillment: string;
  people: { me: string; others: string[] } | null;
  hours: SetupHours | null;
  delivery: SetupDelivery | null;
  answers: NicheAnswers;
  deposit: { percent: number; pix_key: string } | null;
  lead_questions: string[];
}

const invalid = 'Revise esta resposta e tente de novo.';
const text = (max: number) => v.pipe(v.string(invalid), v.trim(), v.maxLength(max, invalid));
const filled = (max: number, message = invalid) => v.pipe(text(max), v.minLength(1, message));
const time = v.pipe(
  v.string(),
  v.regex(/^(?:[01]\d|2[0-3]):[0-5]0$/, 'Escolha um horário válido.'),
);

const hours = v.pipe(
  v.strictObject({
    days: v.pipe(
      v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6))),
      v.minLength(1, 'Escolha pelo menos um dia.'),
      v.maxLength(7, invalid),
    ),
    start: time,
    end: time,
  }),
  v.check(({ start, end }) => start < end, 'O horário de fechar precisa ser depois do de abrir.'),
);

const price = v.pipe(
  text(20),
  v.regex(/^(?:\d+(?:[.,]\d{1,2})?)?$/, 'Escreva o preço só com números.'),
);

export const setupStepBody = v.variant('kind', [
  v.strictObject({
    kind: v.literal('channels'),
    choice: v.picklist(['whatsapp', 'instagram', 'both']),
  }),
  v.strictObject({
    kind: v.literal('offers'),
    offers: v.pipe(
      v.array(
        v.strictObject({
          id: v.optional(v.string()),
          key: v.optional(text(120)),
          name: filled(120, 'Escreva o nome.'),
          price,
          from: v.optional(v.boolean()),
          unpriced: v.optional(v.picklist(['free', 'options'])),
          note: v.optional(text(1000)),
          link: v.optional(text(2048)),
          digital: v.optional(v.boolean()),
        }),
      ),
      v.minLength(1, 'Escolha pelo menos um.'),
      v.maxLength(100, 'Comece com até 100. O resto você cadastra depois.'),
    ),
    fulfillment: v.optional(text(600)),
  }),
  v.strictObject({
    kind: v.literal('schedule'),
    others: v.pipe(v.array(filled(80, 'Escreva o nome.')), v.maxLength(20, invalid)),
    hours,
  }),
  v.strictObject({
    kind: v.literal('delivery'),
    mode: v.picklist(['delivery', 'pickup', 'both']),
    zones: v.pipe(
      v.array(
        v.strictObject({
          id: v.optional(v.string()),
          name: filled(120, 'Escreva o bairro.'),
          fee: price,
        }),
      ),
      v.maxLength(30, invalid),
    ),
    minutes: v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(720)),
    pix: v.boolean(),
    pix_key: text(140),
    on_delivery: v.boolean(),
  }),
  v.strictObject({
    kind: v.literal('lead_questions'),
    questions: v.pipe(
      v.array(filled(300)),
      v.minLength(1, 'Escolha pelo menos uma.'),
      v.maxLength(10, 'Escolha até 10.'),
    ),
  }),
  v.strictObject({
    kind: v.literal('questions'),
    answers: v.record(v.string(), v.union([text(300), v.boolean()])),
    hours: v.optional(hours),
    deposit: v.optional(
      v.strictObject({
        percent: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)),
        pix_key: text(140),
      }),
    ),
  }),
]);
export type SetupStepInput = v.InferOutput<typeof setupStepBody>;

export const workspaceSetupRoutes = {
  /** Grava a resposta de um passo e devolve o Início atualizado. */
  save: defineRoute({
    method: 'PUT',
    path: '/api/workspace/setup',
    body: setupStepBody,
    bodyLimit: 64 * 1024,
    response: responseOf<WorkspaceHome>(),
  }),
  /** Liga a IA nos canais escolhidos. */
  start: defineRoute({
    method: 'POST',
    path: '/api/workspace/setup/start',
    response: responseOf<WorkspaceHome>(),
  }),
};
