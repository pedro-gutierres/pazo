import type { Env } from '../shared/types';
import { jsonResponse } from '../shared/http';
import { hashPassword, verifyPassword } from '../account/auth';
import { authenticateAccount, workspacePermissions } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { getTenantById, updateClinicProfile, resetUserPassword } from '../db';
import {
  requireActiveClinicUser,
  serializeClinicSummary,
  buildClinicWhatsAppStatus,
} from './clinic-common';

export async function handleClinicRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/clinic/')) {
    return null;
  }

  // 1) DADOS CADASTRAIS & PERFIL DA CLÍNICA
  if (url.pathname === '/api/clinic/profile') {
    if (request.method === 'GET') {
      const check = await requireActiveClinicUser(request, env, true, isSecure, portal);
      if ('response' in check) return check.response;
      const { dbUser, canManageWorkspace, portal: activePortal } = check.auth;

      const tenant = await getTenantById(env.DB, dbUser.tenant_id);
      if (!tenant) {
        return jsonResponse({ error: 'Clínica não encontrada.' }, 404);
      }

      const { canManageBilling: isOwner } = await workspacePermissions(
        env.DB,
        tenant,
        dbUser.id,
        activePortal,
      );

      return jsonResponse({
        clinic: serializeClinicSummary(tenant),
        whatsapp: buildClinicWhatsAppStatus(tenant, env, url.origin),
        canManageWorkspace,
        isOwner,
        workspaceSlug: tenant.slug || tenant.id,
        userSlug: dbUser.slug || undefined,
      });
    }

    if (request.method === 'PATCH') {
      const check = await requireActiveClinicUser(request, env, true, isSecure, portal);
      if ('response' in check) return check.response;
      const { dbUser } = check.auth;

      try {
        const body = (await request.json()) as {
          name?: string;
          legal_name?: string | null;
          cnpj?: string | null;
          admin_phone?: string | null;
          responsible_name?: string | null;
          contact_email?: string | null;
        };

        if (typeof body.name === 'string') {
          const cleanName = body.name.trim();
          if (!cleanName) {
            return jsonResponse({ error: 'O nome da clínica não pode ficar vazio.' }, 400);
          }
          if (cleanName.length > 120) {
            return jsonResponse(
              { error: 'Nome da clínica muito longo (máx. 120 caracteres).' },
              400,
            );
          }
        }

        if (typeof body.contact_email === 'string' && body.contact_email.trim()) {
          const em = body.contact_email.trim();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
            return jsonResponse({ error: 'E-mail administrativo inválido.' }, 400);
          }
        }

        const updated = await updateClinicProfile(env.DB, dbUser.tenant_id, {
          name: body.name,
          legalName: body.legal_name,
          cnpj: body.cnpj,
          adminPhone: body.admin_phone,
          responsibleName: body.responsible_name,
          contactEmail: body.contact_email,
        });

        if (!updated) {
          return jsonResponse({ error: 'Clínica não encontrada ou sem alterações.' }, 404);
        }

        const tenant = await getTenantById(env.DB, dbUser.tenant_id);
        return jsonResponse({
          success: true,
          clinic: tenant ? serializeClinicSummary(tenant) : null,
        });
      } catch (err) {
        console.error('Erro em PATCH /api/clinic/profile:', String(err));
        return jsonResponse({ error: 'Erro ao atualizar dados cadastrais da clínica.' }, 500);
      }
    }

    return jsonResponse({ error: 'Método não permitido' }, 405);
  }

  if (url.pathname === '/api/clinic/email' && request.method === 'PATCH') {
    const account = await authenticateAccount(request, env, portal);
    if ('response' in account) return account.response;
    if (account.portal.kind === 'team') {
      return jsonResponse(
        { error: 'A alteração de e-mail é feita pelo titular ou no painel principal.' },
        403,
      );
    }
    try {
      const body = (await request.json()) as { email?: unknown };
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
      await env.DB.prepare('UPDATE users SET email = ?1 WHERE id = ?2')
        .bind(email, account.user.id)
        .run();
      return jsonResponse({ success: true, email });
    } catch (err) {
      if (String(err).includes('UNIQUE'))
        return jsonResponse({ error: 'Este e-mail já está cadastrado.' }, 409);
      return jsonResponse({ error: 'Não foi possível atualizar o e-mail.' }, 500);
    }
  }

  // 2) ALTERAR PRÓPRIA SENHA (PBKDF2)
  if (url.pathname === '/api/clinic/password' && request.method === 'POST') {
    const account = await authenticateAccount(request, env, portal);
    if ('response' in account) return account.response;
    const dbUser = account.user;

    try {
      const body = (await request.json()) as {
        currentPassword?: string;
        newPassword?: string;
      };
      const currentPassword = body.currentPassword ?? '';
      const newPassword = body.newPassword ?? '';

      if (!currentPassword || !newPassword) {
        return jsonResponse({ error: 'Informe a senha atual e a nova senha.' }, 400);
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return jsonResponse({ error: 'A nova senha deve ter entre 6 e 128 caracteres.' }, 400);
      }

      const validCurrent = await verifyPassword(currentPassword, dbUser.password_hash);
      if (!validCurrent) {
        return jsonResponse({ error: 'Senha atual incorreta.' }, 400);
      }

      const newHash = await hashPassword(newPassword);
      const ok = await resetUserPassword(env.DB, dbUser.id, newHash);
      if (!ok) {
        return jsonResponse({ error: 'Não foi possível atualizar a senha.' }, 500);
      }

      return jsonResponse({ success: true });
    } catch (err) {
      console.error('Erro em POST /api/clinic/password:', String(err));
      return jsonResponse({ error: 'Erro ao alterar senha.' }, 500);
    }
  }

  return null;
}
