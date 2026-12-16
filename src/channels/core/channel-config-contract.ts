import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { ChannelAccountSettings } from '../../shared/types';
import { channelAccountIdParam } from './connection-contract';

/**
 * Corpo do PATCH de /api/channels/{canal}/config: exclusivamente opções de transporte
 * de uma conta específica (`channelAccountId`), protegidas por `expectedRevision`.
 */
export const channelConfigPatchBody = v.strictObject({
  channelAccountId: v.pipe(
    v.number('Conexão inválida.'),
    v.integer('Conexão inválida.'),
    v.minValue(1, 'Conexão inválida.'),
  ),
  expectedRevision: v.nullable(
    v.pipe(
      v.number('Revisão inválida.'),
      v.integer('Revisão inválida.'),
      v.minValue(1, 'Revisão inválida.'),
    ),
  ),
  typing_indicator: v.boolean('Informe se o WhatsApp deve mostrar o indicador de digitação.'),
});

export type ChannelConfigPatchInput = v.InferOutput<typeof channelConfigPatchBody>;

export const channelConfigRoutes = {
  read: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/config',
    query: v.object({ channelAccountId: channelAccountIdParam }),
    response: responseOf<{ config: ChannelAccountSettings }>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/channels/:channel/config',
    body: channelConfigPatchBody,
    response: responseOf<{ success: true; config: ChannelAccountSettings }>(),
  }),
};
