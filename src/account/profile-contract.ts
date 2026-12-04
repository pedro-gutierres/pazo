import * as v from 'valibot';

const optionalText = v.optional(v.string());
const optionalNullableText = v.optional(v.nullable(v.string()));

export const businessProfileBody = v.object({
  name: optionalText,
  legal_name: optionalNullableText,
  cnpj: optionalNullableText,
  admin_phone: optionalNullableText,
  responsible_name: optionalNullableText,
  contact_email: optionalNullableText,
});

export const accountEmailBody = v.object({ email: optionalText });

export const accountPasswordBody = v.object({
  currentPassword: optionalText,
  newPassword: optionalText,
});
