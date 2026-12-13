import * as v from 'valibot';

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
