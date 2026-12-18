import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import type { PortalContextSummary, WorkspaceRole } from '../shared/types';
import type { WorkspaceAccess } from './workspace-contract';

const optionalText = v.optional(v.string());

export const loginBody = v.object({ email: optionalText, password: optionalText });
export type LoginInput = v.InferOutput<typeof loginBody>;

/** Vai junto do erro `TEAM_ONLY_ACCOUNT`: por onde a pessoa entra. */
export type TeamEntry = { name: string; url: string };

export const authEmailBody = v.object({ email: optionalText });
export type AuthEmailInput = v.InferOutput<typeof authEmailBody>;

export const passwordResetBody = v.object({
  email: optionalText,
  code: optionalText,
  token: optionalText,
  newPassword: optionalText,
});
export type PasswordResetInput = v.InferOutput<typeof passwordResetBody>;

export const registrationVerifyBody = v.object({ email: optionalText, code: optionalText });
export type RegistrationVerificationInput = v.InferOutput<typeof registrationVerifyBody>;

export const registrationBody = v.object({
  email: optionalText,
  password: optionalText,
  confirmPassword: optionalText,
  verificationToken: optionalText,
});
export type RegistrationInput = v.InferOutput<typeof registrationBody>;

/** Entrada aceita: a sessão vai no cookie e a página segue para `redirect`. */
export interface LoginResponse {
  success: true;
  redirect: string;
  user: {
    name: string;
    email: string;
    role: string;
    slug: string | undefined;
    tenantId: string;
  };
}

/** Quem está na sessão e o que pode fazer no negócio aberto. */
export interface SessionResponse {
  authenticated: true;
  portal: PortalContextSummary;
  user: {
    userId: number;
    slug: string | undefined;
    tenantId: string;
    name: string;
    email: string;
    role: string;
    accountKind: string;
    /** Quando a conta foi criada. */
    createdAt: string;
    isSuperAdmin: boolean;
    workspaceRole: WorkspaceRole | null;
    canManageWorkspace: boolean;
    canManageBilling: boolean;
  };
  access: WorkspaceAccess | null;
}

interface DoneWithMessage {
  success: true;
  message: string;
}

export const authRoutes = {
  login: defineRoute({
    method: 'POST',
    path: '/api/auth/login',
    body: loginBody,
    response: responseOf<LoginResponse>(),
  }),
  logout: defineRoute({
    method: 'POST',
    path: '/api/auth/logout',
    response: responseOf<{ success: true }>(),
  }),
  logoutAll: defineRoute({
    method: 'POST',
    path: '/api/auth/logout-all',
    response: responseOf<{ success: true }>(),
  }),
  requestPasswordReset: defineRoute({
    method: 'POST',
    path: '/api/auth/forgot-password',
    body: authEmailBody,
    response: responseOf<DoneWithMessage>(),
  }),
  resetPassword: defineRoute({
    method: 'POST',
    path: '/api/auth/reset-password',
    body: passwordResetBody,
    response: responseOf<DoneWithMessage>(),
  }),
  session: defineRoute({
    method: 'GET',
    path: '/api/auth/me',
    response: responseOf<SessionResponse>(),
  }),
};

/** Cadastro: só no endereço principal, nunca no da equipe. */
export const registrationRoutes = {
  requestCode: defineRoute({
    method: 'POST',
    path: '/api/auth/register/code',
    body: authEmailBody,
    response: responseOf<DoneWithMessage>(),
  }),
  confirmCode: defineRoute({
    method: 'POST',
    path: '/api/auth/register/verify',
    body: registrationVerifyBody,
    response: responseOf<{ success: true; verificationToken: string }>(),
  }),
  register: defineRoute({
    method: 'POST',
    path: '/api/auth/register',
    body: registrationBody,
    response: responseOf<LoginResponse & { userSlug: string }>(),
  }),
};
