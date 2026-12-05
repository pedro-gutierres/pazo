import { apiFetch } from './core/fetch';
import type { SupportedChannel } from '../channels/core/channels';

const business = '/api/business/config';
const channelPath = (channel: SupportedChannel) => `/api/channels/${channel}/config`;

const patch = (url: string, value: unknown, workspace?: string): Promise<Response> =>
  apiFetch(url, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      ...(workspace ? { 'X-Workspace-Slug': workspace } : {}),
    },
    body: JSON.stringify(value),
  });

export const configApi = {
  business: (): Promise<Response> => apiFetch(business),
  channel: (channel: SupportedChannel, workspace: string): Promise<Response> =>
    apiFetch(channelPath(channel), { headers: { 'X-Workspace-Slug': workspace } }),
  saveBusiness: (value: unknown): Promise<Response> => patch(business, value),
  saveChannel: (channel: SupportedChannel, value: unknown, workspace: string): Promise<Response> =>
    patch(channelPath(channel), value, workspace),
};
