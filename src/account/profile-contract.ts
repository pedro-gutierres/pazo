import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import type { WhatsAppConnectionStatus } from '../shared/types';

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

export const accountNameBody = v.object({ name: optionalText });

export const accountEmailCodeBody = v.object({
  email: optionalText,
  currentPassword: optionalText,
});
export type AccountEmailCodeInput = v.InferOutput<typeof accountEmailCodeBody>;

export const accountEmailBody = v.object({ email: optionalText, code: optionalText });
export type AccountEmailInput = v.InferOutput<typeof accountEmailBody>;

export const accountPasswordBody = v.object({
  currentPassword: optionalText,
  newPassword: optionalText,
});

export interface BusinessRegistrationSummary {
  id: string;
  name: string;
  legal_name: string | null;
  cnpj: string | null;
  admin_phone: string | null;
  responsible_name: string | null;
  contact_email: string | null;
  active: boolean;
  created_at: string | null;
}

export const profileRoutes = {
  business: defineRoute({
    method: 'GET',
    path: '/api/business/profile',
    response: responseOf<{
      business: BusinessRegistrationSummary;
      whatsapp: WhatsAppConnectionStatus;
      canManageWorkspace: boolean;
      isOwner: boolean;
      workspaceSlug: string;
      userSlug?: string;
    }>(),
  }),
  updateBusiness: defineRoute({
    method: 'PATCH',
    path: '/api/business/profile',
    body: businessProfileBody,
    response: responseOf<{ success: true; business: BusinessRegistrationSummary }>(),
  }),
  updateName: defineRoute({
    method: 'PATCH',
    path: '/api/account/name',
    body: accountNameBody,
    response: responseOf<{ success: true; name: string }>(),
  }),
  /** Confere a senha e manda o código ao e-mail novo. */
  requestEmailCode: defineRoute({
    method: 'POST',
    path: '/api/account/email/code',
    body: accountEmailCodeBody,
    response: responseOf<{ success: true; email: string }>(),
  }),
  updateEmail: defineRoute({
    method: 'PATCH',
    path: '/api/account/email',
    body: accountEmailBody,
    response: responseOf<{ success: true; email: string }>(),
  }),
  updatePassword: defineRoute({
    method: 'POST',
    path: '/api/account/password',
    body: accountPasswordBody,
    response: responseOf<{ success: true }>(),
  }),
};
