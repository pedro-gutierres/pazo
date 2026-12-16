import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import { AppError } from '../../shared/errors';
import {
  cleanNicheAnswers,
  creationNicheQuestions,
  READY_NICHE_IDS,
  type NicheAnswers,
  type NichePack,
} from '../../shared/niche-pack-contract';
import type { WorkspaceSummary } from '../../shared/types';

// Contrato da criação curta do negócio pelo ramo: corpo estrito `{ niche, name, answers, requestId }`.
// Roda no painel e no Worker: não importe nada que dependa do Worker.

/** Corpo estrito de POST /api/workspaces e de POST /api/workspace/rebuild. */
export const creationBody = v.strictObject({
  niche: v.picklist(READY_NICHE_IDS, 'Escolha um dos tipos de negócio da lista.'),
  name: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(2, 'Conte como seus clientes conhecem o negócio (pelo menos 2 letras).'),
    v.maxLength(120, 'Use até 120 caracteres no nome do negócio.'),
  ),
  answers: v.optional(
    v.pipe(
      v.record(
        v.pipe(v.string(), v.maxLength(60)),
        v.union([v.pipe(v.string(), v.maxLength(600)), v.boolean()]),
      ),
      v.check((answers) => Object.keys(answers).length <= 40),
    ),
    {},
  ),
  requestId: v.pipe(v.string(), v.uuid('Identificador de criação inválido.')),
});
export type CreationBody = v.InferOutput<typeof creationBody>;

export const businessCreationRoutes = {
  create: defineRoute({
    method: 'POST',
    path: '/api/workspaces',
    body: creationBody,
    response: responseOf<{ success: true; workspace: WorkspaceSummary }>(),
  }),
  /** Remonta no lugar um negócio que ainda está vazio. */
  rebuild: defineRoute({
    method: 'POST',
    path: '/api/workspace/rebuild',
    body: creationBody,
    response: responseOf<{
      success: true;
      workspace: Pick<WorkspaceSummary, 'id' | 'slug' | 'name'>;
    }>(),
  }),
};

/** Valida escolhas obrigatórias de criação e devolve as respostas limpas pelo pacote. */
export function validateCreationAnswers(pack: NichePack, rawAnswers: NicheAnswers): NicheAnswers {
  const cleaned = cleanNicheAnswers(pack, rawAnswers);
  const required = creationNicheQuestions(pack, cleaned).filter((q) => q.required);
  for (const question of required) {
    if (cleaned[question.id] === undefined) {
      throw new AppError(400, 'CREATION_ANSWER_REQUIRED', `Responda: ${question.text}`);
    }
  }
  return cleaned;
}

/** Hash determinístico do corpo canônico de criação para idempotência por `requestId`. */
export async function canonicalCreationHash(input: {
  niche: string;
  name: string;
  answers: NicheAnswers;
}): Promise<string> {
  const sortedAnswers = Object.fromEntries(
    Object.entries(input.answers).sort(([a], [b]) => a.localeCompare(b)),
  );
  const payload = JSON.stringify({
    niche: input.niche,
    name: input.name.trim(),
    answers: sortedAnswers,
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
