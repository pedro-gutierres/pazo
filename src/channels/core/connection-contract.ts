import * as v from 'valibot';

export const connectionChannelQuery = v.optional(
  v.picklist(['whatsapp', 'instagram'], 'Canal inválido.'),
);

export const channelAccountIdParam = v.pipe(
  v.string('Conexão inválida.'),
  v.transform((value) => Number(value.trim())),
  v.number('Conexão inválida.'),
  v.integer('Conexão inválida.'),
  v.minValue(1, 'Conexão inválida.'),
);

export interface ManagedConnectionBinding {
  attendanceId: string | null;
  profileName: string | null;
  bindingRevision: number | null;
}
