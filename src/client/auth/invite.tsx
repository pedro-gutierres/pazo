import { useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { teamInviteRoutes, type TeamInviteInspection } from '../../account/team-contract';
import { pub } from '../../shared/public-classes';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { errorMessage } from '../ui/dom';
import { Password } from './password';

type ValidInvite = Extract<TeamInviteInspection, { valid: true }>;

function invalidInviteMessage(reason?: string): string {
  if (reason === 'expired')
    return 'Este convite expirou. Peça ao administrador da equipe para reenviar o convite.';
  if (reason === 'scope_empty')
    return 'Os negócios deste convite não estão mais disponíveis. Peça um novo convite.';
  return 'Este convite não foi encontrado ou já foi utilizado.';
}

export function Invite({ teamName, inviteToken }: { teamName: string; inviteToken: string }) {
  const invite = useSignal<ValidInvite | null>(null);
  const loading = useSignal(true);
  const busy = useSignal(false);
  const invalid = useSignal('');
  const error = useSignal('');
  const name = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);

  useEffect(() => {
    async function loadInvite() {
      try {
        const inspection = await callApi(teamInviteRoutes.inspect, {
          params: { token: inviteToken },
        });
        if (inspection.valid) invite.value = inspection;
        else invalid.value = invalidInviteMessage(inspection.reason);
      } catch (failure) {
        if (failure instanceof ApiError && failure.payload) {
          invalid.value = invalidInviteMessage((failure.payload as { reason?: string }).reason);
        } else error.value = 'Erro de conexão ao validar o convite. Recarregue a página.';
      } finally {
        loading.value = false;
      }
    }
    void loadInvite();
  }, [inviteToken]);
  useLayoutEffect(() => {
    if (invite.value && !loading.value) {
      if (name.current) name.current.value = invite.value.invite.name;
      password.current?.focus();
    }
  }, [invite.value, loading.value]);

  const existing = Boolean(invite.value?.hasExistingAccount);
  async function accept(event: Event) {
    event.preventDefault();
    if (!invite.value || busy.value) return;
    error.value = '';
    const secret = password.current?.value || '';
    if (!existing && secret.length < 8) {
      error.value = 'A senha deve ter no mínimo 8 caracteres.';
      return;
    }
    if (!existing && secret !== confirmation.current?.value) {
      error.value = 'As senhas digitadas não coincidem.';
      return;
    }
    if (existing && !secret) {
      error.value = 'Informe sua senha atual para confirmar o vínculo.';
      return;
    }
    busy.value = true;
    try {
      const { redirect } = await callApi(teamInviteRoutes.accept, {
        params: { token: inviteToken },
        body: {
          password: secret,
          ...(existing ? {} : { name: name.current?.value.trim() || '' }),
        },
        fallbackError: 'Não foi possível aceitar o convite.',
      });
      location.href = redirect;
    } catch (failure) {
      error.value = errorMessage(failure, 'Erro ao aceitar convite.');
      busy.value = false;
    }
  }
  const role =
    invite.value?.invite.role === 'admin'
      ? 'Gestor (opera e configura os negócios liberados)'
      : 'Atendente (acesso a Conversas, Funil e Agenda)';
  const subtitle = invalid.value
    ? 'Não foi possível validar este convite.'
    : !invite.value
      ? 'Validando seu convite...'
      : existing
        ? 'Confirme com sua senha atual para vincular seu acesso a esta equipe.'
        : 'Defina sua senha para começar a usar o portal da equipe.';
  return (
    <>
      <div class={pub.intro}>
        <h1 id="inviteTitle" class={pub.title}>
          Convite para {teamName}
        </h1>
        <p id="inviteSubtitle" class={pub.lead}>
          {subtitle}
        </p>
      </div>
      <section class={pub.card}>
        <div id="inviteError" class={`${pub.error}${error.value ? '' : ' hidden'}`} role="alert">
          <span id="inviteErrorMsg">{error.value}</span>
        </div>
        <div
          id="inviteLoading"
          class={`${pub.hint} py-4 text-center${loading.value ? '' : ' hidden'}`}
        >
          Verificando detalhes do convite…
        </div>
        <div
          id="inviteInvalidBox"
          class={`flex-col items-center gap-4 py-2 text-center [&:not(.hidden)]:flex${invalid.value ? '' : ' hidden'}`}
        >
          <p id="inviteInvalidText" class={pub.hint}>
            {invalid.value}
          </p>
          <a href="/login" class={pub.secondary}>
            Ir para o login da equipe
          </a>
        </div>
        <form
          id="inviteAcceptForm"
          autoComplete="off"
          noValidate
          class={`${pub.form}${invite.value ? '' : ' hidden'}`}
          onSubmit={accept}
        >
          <div id="inviteSummaryBox" class={pub.note}>
            {invite.value && (
              <>
                <p class="m-0">
                  {invite.value.inviterName} convidou você como {role}.
                </p>
                {invite.value.invite.all_workspaces && (
                  <p class="m-0 mt-1 text-xs">
                    Inclui todos os negócios da equipe, atuais e futuros.
                  </p>
                )}
                {invite.value.invite.workspaces.length > 0 && (
                  <ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0 text-xs">
                    {invite.value.invite.workspaces.map((ws) => (
                      <li key={ws.id}>
                        <strong>{ws.name}:</strong> {ws.capabilities.join(' · ')}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
          <label class={pub.field} for="inviteEmail">
            E-mail convidado
            <input
              id="inviteEmail"
              type="email"
              readOnly
              class={pub.readonly}
              value={invite.value?.invite.email || ''}
            />
          </label>
          <label
            class={`${pub.field}${existing ? ' hidden' : ''}`}
            id="inviteNameWrap"
            for="inviteName"
          >
            Seu nome
            <input
              ref={name}
              id="inviteName"
              type="text"
              maxLength={80}
              placeholder="Seu nome completo"
              class={pub.control}
            />
          </label>
          <div class={pub.field}>
            <label id="invitePasswordLabel" for="invitePassword">
              {existing ? 'Sua senha atual do Pazo' : 'Criar senha'}
            </label>
            <Password
              inputId="invitePassword"
              buttonId="toggleInvitePassword"
              fieldRef={password}
              required
              minLength={existing ? undefined : 8}
              placeholder={existing ? 'Digite sua senha atual' : 'No mínimo 8 caracteres'}
            />
          </div>
          <label
            class={`${pub.field}${existing ? ' hidden' : ''}`}
            id="inviteConfirmWrap"
            for="inviteConfirmPassword"
          >
            Confirmar senha
            <input
              ref={confirmation}
              id="inviteConfirmPassword"
              type="password"
              autoComplete="off"
              minLength={8}
              placeholder="Repita sua senha"
              class={pub.control}
            />
          </label>
          <button id="inviteSubmitBtn" type="submit" class={pub.primary} disabled={busy.value}>
            {busy.value
              ? 'Entrando...'
              : existing
                ? 'Confirmar e entrar na equipe'
                : 'Criar acesso e entrar'}
          </button>
        </form>
      </section>
    </>
  );
}
