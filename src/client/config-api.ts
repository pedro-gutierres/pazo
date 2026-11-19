const business = '/api/business/config';
const whatsapp = '/api/channels/whatsapp/config';

const patch = (url: string, value: unknown): Promise<Response> => fetch(url, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(value),
});

export const configApi = {
  business: (): Promise<Response> => fetch(business),
  whatsapp: (): Promise<Response> => fetch(whatsapp),
  saveBusiness: (value: unknown): Promise<Response> => patch(business, value),
  saveWhatsapp: (value: unknown): Promise<Response> => patch(whatsapp, value),
};
