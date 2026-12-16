import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { SupportedChannel } from '../../shared/types';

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

export interface ConnectionSummary {
  id: number;
  channel: SupportedChannel;
  externalAccountId: string;
  label: string;
  displayPhone: string | null;
  verifiedName: string | null;
  username: string | null;
  status: 'connected' | 'disconnected' | 'error';
  healthStatus: 'unknown' | 'connected' | 'disconnected' | 'error';
  connectionVersion: number;
  aiEnabled: boolean;
  aiVersion: number;
  connectedAt: string | null;
  healthError?: string | null;
  lastError?: string | null;
  diagnosedAt?: string | null;
  connectionMode?: 'cloud' | 'coexistence' | null;
  wabaId?: string | null;
}

/** Conexão como o painel a recebe; quem administra o negócio vê também o atendimento dela. */
export type ManagedConnection = ConnectionSummary & Partial<ManagedConnectionBinding>;

export const connectionRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/connections',
    query: v.object({ channel: v.optional(v.picklist(['whatsapp', 'instagram'])) }),
    response: responseOf<{ connections: ManagedConnection[] }>(),
  }),
};
