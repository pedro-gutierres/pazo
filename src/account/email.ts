import type { Env } from '../shared/types';

export interface SendEmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  idempotencyKey?: string;
}

export interface EmailSendResult {
  success: boolean;
  id?: string;
  error?: string;
}

function resolveApiKey(env: Env): string | undefined {
  return (env.RESEND_API_KEY || env.BILLING_EMAIL_API_KEY)?.trim();
}

function resolveSender(env: Env, customFrom?: string): string {
  if (customFrom?.trim()) return customFrom.trim();
  if (env.EMAIL_FROM?.trim()) return env.EMAIL_FROM.trim();
  if (env.BILLING_EMAIL_FROM?.trim()) return env.BILLING_EMAIL_FROM.trim();
  return 'Pazo <seguranca@pazo.dev>';
}

/**
 * Envia um e-mail transacional genérico usando a API do Resend.
 */
export async function sendTransactionalEmail(
  env: Env,
  options: SendEmailOptions,
): Promise<EmailSendResult> {
  const apiKey = resolveApiKey(env);
  if (!apiKey) {
    return { success: false, error: 'RESEND_API_KEY_NOT_CONFIGURED' };
  }

  const from = resolveSender(env, options.from);
  const recipients = Array.isArray(options.to) ? options.to : [options.to];

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        from,
        to: recipients,
        subject: options.subject,
        html: options.html,
        ...(options.text ? { text: options.text } : {}),
        ...(options.replyTo ? { reply_to: options.replyTo } : {}),
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[RESEND_HTTP_ERROR] status=${response.status} error=${errorText}`);
      return { success: false, error: `RESEND_ERROR_${response.status}: ${errorText}` };
    }

    const data = (await response.json()) as { id?: string };
    return { success: true, id: data.id };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[RESEND_REQUEST_FAILED] ${message}`);
    return { success: false, error: `REQUEST_FAILED: ${message}` };
  }
}

/**
 * Template base profissional do Pazo para e-mails institucionais e transacionais.
 */
function renderEmailLayout(title: string, contentHtml: string, badgeLabel = 'Segurança'): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0c0d0e; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111;">
  <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #0c0d0e; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width: 520px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.25);">
          <!-- Header com a marca Pazo -->
          <tr>
            <td style="padding: 32px 32px 24px 32px; border-bottom: 1px solid #f0f0f2;">
              <table width="100%" border="0" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <span style="font-size: 22px; font-weight: 800; letter-spacing: -0.5px; color: #0c0d0e;">pazo</span>
                  </td>
                  <td align="right">
                    <span style="font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px; color: #888;">${badgeLabel}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Conteúdo -->
          <tr>
            <td style="padding: 32px;">
              ${contentHtml}
            </td>
          </tr>
          <!-- Rodapé de segurança -->
          <tr>
            <td style="padding: 24px 32px; background-color: #fafafc; border-top: 1px solid #f0f0f2;">
              <p style="margin: 0 0 6px 0; font-size: 12px; color: #666; line-height: 1.5;">
                Este é um e-mail de segurança do <strong>Pazo</strong>. Se você não fez essa solicitação, por favor desconsidere ou acesse sua conta para revisar a segurança.
              </p>
              <p style="margin: 0; font-size: 11px; color: #999;">
                Pazo · Atendimento e Agendamento com Inteligência Artificial · <a href="https://pazo.dev" style="color: #666; text-decoration: underline;">pazo.dev</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Envia um código de confirmação/autenticação de 6 dígitos.
 */
export async function sendVerificationEmail(
  env: Env,
  toEmail: string,
  code: string,
): Promise<EmailSendResult> {
  const content = `
    <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0c0d0e;">Código de confirmação</h1>
    <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #333;">
      Utilize o código de verificação abaixo para continuar seu acesso com segurança:
    </p>
    <div style="background-color: #f3f4f6; border-radius: 12px; padding: 20px; text-align: center; margin: 0 0 24px 0;">
      <span style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0c0d0e;">${code}</span>
    </div>
    <p style="margin: 0; font-size: 13px; color: #666; line-height: 1.5;">
      Este código é de uso único e expira em <strong>15 minutos</strong>. Não compartilhe este código com ninguém.
    </p>
  `;

  return sendTransactionalEmail(env, {
    to: toEmail,
    subject: `Seu código de confirmação Pazo: ${code}`,
    html: renderEmailLayout('Código de confirmação', content),
    text: `Seu código de confirmação do Pazo é: ${code}. Válido por 15 minutos.`,
  });
}

/**
 * Envia instruções de alteração ou recuperação de senha.
 */
export async function sendPasswordResetEmail(
  env: Env,
  toEmail: string,
  resetUrlOrCode: string,
  code?: string,
): Promise<EmailSendResult> {
  const isUrl = resetUrlOrCode.startsWith('http');
  let actionBlock = '';
  if (code && isUrl) {
    actionBlock = `
      <p style="margin: 0 0 10px 0; font-size: 14px; font-weight: 600; color: #0c0d0e;">Código de verificação de 6 dígitos:</p>
      <div style="background-color: #f3f4f6; border-radius: 12px; padding: 18px; text-align: center; margin: 0 0 20px 0;">
        <span style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0c0d0e;">${code}</span>
      </div>
      <p style="margin: 0 0 12px 0; font-size: 14px; color: #555; text-align: center;">Ou se preferir, redefina diretamente com um clique no botão abaixo:</p>
      <div style="text-align: center; margin: 0 0 24px 0;">
        <a href="${resetUrlOrCode}" style="display: inline-block; background-color: #0c0d0e; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 14px 28px; border-radius: 10px;">
          Redefinir minha senha &rarr;
        </a>
      </div>
    `;
  } else if (isUrl) {
    actionBlock = `<div style="text-align: center; margin: 28px 0;">
        <a href="${resetUrlOrCode}" style="display: inline-block; background-color: #0c0d0e; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 14px 28px; border-radius: 10px;">
          Redefinir minha senha &rarr;
        </a>
       </div>`;
  } else {
    actionBlock = `<div style="background-color: #f3f4f6; border-radius: 12px; padding: 20px; text-align: center; margin: 0 0 24px 0;">
        <span style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0c0d0e;">${resetUrlOrCode}</span>
       </div>`;
  }

  const content = `
    <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0c0d0e;">Redefinição de senha</h1>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #333;">
      Recebemos um pedido para alterar a senha da sua conta no <strong>Pazo</strong>.
    </p>
    ${actionBlock}
    <p style="margin: 0; font-size: 13px; color: #666; line-height: 1.5;">
      Este link e código expiram em <strong>15 minutos</strong>. Se você não solicitou a redefinição de senha, nenhuma alteração foi realizada e sua conta continua em segurança.
    </p>
  `;

  return sendTransactionalEmail(env, {
    to: toEmail,
    subject: code
      ? `Código de recuperação Pazo: ${code}`
      : 'Redefinição de senha da sua conta Pazo',
    html: renderEmailLayout('Redefinição de senha', content),
    text: `Recebemos um pedido de redefinição de senha para sua conta Pazo.${code ? ` Código: ${code}.` : ''} Link: ${resetUrlOrCode}`,
  });
}

/**
 * Envia e-mail de boas-vindas na criação de uma nova conta.
 */
export async function sendWelcomeEmail(
  env: Env,
  toEmail: string,
  name: string,
): Promise<EmailSendResult> {
  const content = `
    <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0c0d0e;">Bem-vindo(a) ao Pazo, ${name}!</h1>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #333;">
      Sua conta foi criada com sucesso. Agora você conta com atendimento e agendamento com IA no WhatsApp e Instagram.
    </p>
    <div style="text-align: center; margin: 28px 0;">
      <a href="https://pazo.dev/login" style="display: inline-block; background-color: #0c0d0e; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 14px 28px; border-radius: 10px;">
        Acessar meu painel &rarr;
      </a>
    </div>
    <p style="margin: 0; font-size: 13px; color: #666; line-height: 1.5;">
      Você pode simular conversas antes de conectar o WhatsApp em <strong>Regras</strong>.
    </p>
  `;

  return sendTransactionalEmail(env, {
    to: toEmail,
    subject: 'Bem-vindo(a) ao Pazo',
    html: renderEmailLayout('Bem-vindo(a) ao Pazo', content),
    text: `Olá ${name}! Sua conta no Pazo foi criada com sucesso. Agora você conta com atendimento e agendamento com IA no WhatsApp e Instagram. Acesse: https://pazo.dev/login`,
  });
}

export interface SubscriptionEmailOptions {
  to: string;
  name: string;
  planName: string;
  cycle: string;
  endsAt?: string;
}

/**
 * Envia e-mail de confirmação de assinatura/pagamento aprovado no checkout.
 */
export async function sendSubscriptionConfirmedEmail(
  env: Env,
  options: SubscriptionEmailOptions,
): Promise<EmailSendResult> {
  const endsText = options.endsAt
    ? `<p style="margin: 0; font-size: 13px; color: #666;">Válido até: <strong>${options.endsAt}</strong></p>`
    : '';

  const content = `
    <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0c0d0e;">Assinatura confirmada!</h1>
    <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #333;">
      Olá, <strong>${options.name}</strong>! O pagamento da sua assinatura foi confirmado com sucesso. Todos os recursos do seu plano já estão ativos e liberados.
    </p>

    <div style="background-color: #f3f4f6; border-radius: 12px; padding: 20px; margin: 0 0 24px 0;">
      <table width="100%" border="0" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <span style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: #888;">Plano contratado</span>
            <p style="margin: 4px 0 0 0; font-size: 18px; font-weight: 800; color: #0c0d0e;">${options.planName} · ${options.cycle}</p>
          </td>
          <td align="right" valign="top">
            <span style="display: inline-block; background-color: #10b981; color: #ffffff; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 20px;">Ativo</span>
          </td>
        </tr>
      </table>
      ${endsText ? `<div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid #e5e7eb;">${endsText}</div>` : ''}
    </div>

    <h2 style="margin: 0 0 12px 0; font-size: 14px; font-weight: 700; color: #0c0d0e; text-transform: uppercase; letter-spacing: 0.5px;">O que está liberado:</h2>
    <ul style="margin: 0 0 24px 0; padding-left: 20px; font-size: 14px; line-height: 1.8; color: #444;">
      <li>Atendimento com IA no WhatsApp e Instagram</li>
      <li>Agenda inteligente</li>
      <li>Compreensão de texto, áudio e imagem</li>
      <li>Transbordo com um clique para sua equipe</li>
    </ul>

    <div style="text-align: center; margin: 28px 0;">
      <a href="https://pazo.dev/home" style="display: inline-block; background-color: #0c0d0e; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 14px 28px; border-radius: 10px;">
        Acessar painel do Pazo &rarr;
      </a>
    </div>

    <p style="margin: 0; font-size: 12px; color: #888; text-align: center;">
      Você pode gerenciar sua assinatura, ver faturas ou alterar seu plano a qualquer momento no menu <strong>Conta ➔ Plano</strong>.
    </p>
  `;

  return sendTransactionalEmail(env, {
    to: options.to,
    subject: `Assinatura confirmada: ${options.planName} · Pazo`,
    html: renderEmailLayout('Assinatura confirmada', content),
    text: `Olá ${options.name}! Sua assinatura do ${options.planName} (${options.cycle}) foi confirmada com sucesso. Recursos: atendimento com IA no WhatsApp e Instagram, Agenda inteligente, compreensão de texto, áudio e imagem, e transbordo com um clique para sua equipe. Acesse: https://pazo.dev/home`,
  });
}

export interface TeamInviteEmailOptions {
  to: string;
  inviteeName: string;
  teamName: string;
  inviterName: string;
  roleLabel: string;
  inviteUrl: string;
  portalUrl: string;
}

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Envia e-mail de convite para o portal exclusivo de uma equipe (<slug>.pazo.dev).
 */
export async function sendTeamInviteEmail(
  env: Env,
  options: TeamInviteEmailOptions,
): Promise<EmailSendResult> {
  const safeInvitee = escapeEmailHtml(options.inviteeName);
  const safeTeam = escapeEmailHtml(options.teamName);
  const safeInviter = escapeEmailHtml(options.inviterName);
  const safeRole = escapeEmailHtml(options.roleLabel);
  const safeInviteUrl = escapeEmailHtml(options.inviteUrl);
  const safePortalUrl = escapeEmailHtml(options.portalUrl);

  const content = `
    <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0c0d0e;">Convite para a equipe ${safeTeam}</h1>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #333;">
      Olá, <strong>${safeInvitee}</strong>! <strong>${safeInviter}</strong> convidou você para acessar o portal da equipe <strong>${safeTeam}</strong> como <strong>${safeRole}</strong>.
    </p>
    <div style="text-align: center; margin: 28px 0;">
      <a href="${safeInviteUrl}" style="display: inline-block; background-color: #0c0d0e; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 14px 28px; border-radius: 10px;">
        Aceitar convite e acessar &rarr;
      </a>
    </div>
    <p style="margin: 0 0 12px 0; font-size: 13px; color: #666; line-height: 1.5;">
      Depois de aceitar, seus próximos acessos serão sempre pelo portal exclusivo da equipe: <a href="${safePortalUrl}" style="color: #0c0d0e; font-weight: 600;">${safePortalUrl}</a>.
    </p>
    <p style="margin: 0; font-size: 12px; color: #888; line-height: 1.5;">
      Este convite expira em <strong>7 dias</strong>. Se você não esperava este convite, basta ignorar este e-mail.
    </p>
  `;

  return sendTransactionalEmail(env, {
    to: options.to,
    subject: `Convite para a equipe ${options.teamName} · Pazo`,
    html: renderEmailLayout(`Convite para ${safeTeam}`, content, 'Convite'),
    text: `Olá ${options.inviteeName}! ${options.inviterName} convidou você para a equipe ${options.teamName} como ${options.roleLabel}. Aceite seu convite em: ${options.inviteUrl} (válido por 7 dias).`,
  });
}
