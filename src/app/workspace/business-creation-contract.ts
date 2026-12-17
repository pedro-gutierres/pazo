import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import { READY_NICHE_IDS } from '../../shared/niche-pack-contract';
import type { WorkspaceSummary } from '../../shared/types';

// Contrato da criação curta do negócio pelo nicho: corpo estrito `{ niche, name, requestId }`.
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

/** Hash determinístico do corpo canônico de criação para idempotência por `requestId`. */
export async function canonicalCreationHash(input: {
  niche: string;
  name: string;
}): Promise<string> {
  const payload = JSON.stringify({ niche: input.niche, name: input.name.trim() });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
