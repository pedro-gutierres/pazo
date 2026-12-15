import * as v from 'valibot';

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
