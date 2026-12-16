import * as v from 'valibot';
import type { WorkspaceAccess } from '../../account/workspace-contract';
import { channelAccountIdParam } from '../../channels/core/connection-contract';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { SupportedChannel } from '../../shared/types';

/** Corpo de POST /api/workspace/operational: liga ou desliga a IA de uma conexão específica. */
export const attendanceActivationBody = v.strictObject({
  channelAccountId: v.pipe(
    v.number('Conexão inválida.'),
    v.integer('Conexão inválida.'),
    v.minValue(1, 'Conexão inválida.'),
  ),
  enabled: v.boolean('Informe uma ação válida.'),
  expectedConnectionVersion: v.pipe(
    v.number('Versão da conexão inválida.'),
    v.integer('Versão da conexão inválida.'),
    v.minValue(0, 'Versão da conexão inválida.'),
  ),
  expectedAiVersion: v.pipe(
    v.number('Versão da IA inválida.'),
    v.integer('Versão da IA inválida.'),
    v.minValue(0, 'Versão da IA inválida.'),
  ),
  reviewId: v.optional(
    v.pipe(v.string('Revisão inválida.'), v.trim(), v.minLength(1, 'Revisão inválida.')),
  ),
});
export type AttendanceActivationInput = v.InferOutput<typeof attendanceActivationBody>;

/** O que o dono confere antes de ligar a IA de uma conexão. */
export interface AttendanceActivationReview {
  channelAccountId: number;
  channel: SupportedChannel;
  label: string;
  connectionVersion: number;
  aiVersion: number;
  aiEnabled: boolean;
  profile: { id: string; name: string | null; revision: number };
  validOfferIds: string[];
  review: { channel: SupportedChannel; channelAccountId: number; id: string };
  access: WorkspaceAccess;
}

export interface AttendanceActivationResult {
  success: true;
  account: {
    channelAccountId: number;
    channel: SupportedChannel;
    aiEnabled: boolean;
    aiVersion: number;
    connectionVersion: number;
  } | null;
  access: WorkspaceAccess;
}

/** A recusa 409 traz o acesso atualizado, para a tela mostrar o que mudou. */
export interface AttendanceActivationConflict {
  error: string;
  access?: WorkspaceAccess;
}

export const attendanceActivationRoutes = {
  review: defineRoute({
    method: 'GET',
    path: '/api/workspace/operational',
    query: v.object({ channelAccountId: channelAccountIdParam }),
    response: responseOf<AttendanceActivationReview>(),
  }),
  toggle: defineRoute({
    method: 'POST',
    path: '/api/workspace/operational',
    body: attendanceActivationBody,
    response: responseOf<AttendanceActivationResult>(),
  }),
};
