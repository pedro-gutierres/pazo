import type { SupportedChannel } from '../channels';

const business = '/api/business/config';
const channelPath = (channel: SupportedChannel) => `/api/channels/${channel}/config`;

const patch = (url: string, value: unknown): Promise<Response> => fetch(url, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(value),
});

export const configApi = {
  business: (): Promise<Response> => fetch(business),
  channel: (channel: SupportedChannel): Promise<Response> => fetch(channelPath(channel)),
  saveBusiness: (value: unknown): Promise<Response> => patch(business, value),
  saveChannel: (channel: SupportedChannel, value: unknown): Promise<Response> => patch(channelPath(channel), value),
};
