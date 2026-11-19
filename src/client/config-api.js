const business = '/api/business/config';
const whatsapp = '/api/channels/whatsapp/config';
const patch = (url, value) => fetch(url, {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value),
});

export const configApi = {
  business: () => fetch(business),
  whatsapp: () => fetch(whatsapp),
  saveBusiness: value => patch(business, value),
  saveWhatsapp: value => patch(whatsapp, value),
};
