import { useSignal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { authRoutes, type TeamEntry } from '../../account/auth-contract';
import { pub } from '../../shared/public-classes';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { errorMessage } from '../ui/dom';
import { showFieldErrors } from '../ui/form-ui';
import { Password } from './password';

type Mode = 'login' | 'forgot' | 'reset';
type Alert = { tone: 'error' | 'success'; message: string };

/** Equipes que o servidor devolve quando a pessoa entra só pelo endereço delas. */
function teamEntries(error: unknown): TeamEntry[] {
  if (!(error instanceof ApiError) || error.code !== 'TEAM_ONLY_ACCOUNT') return [];
  return (error.payload as { teams?: TeamEntry[] } | undefined)?.teams ?? [];
}

export function Login({ teamName }: { teamName: string }) {
  const query = new URLSearchParams(location.search);
  const token = (query.get('token') || '').trim();
  const resetCode = query.get('code') || '';
  const startReset = Boolean(token || resetCode || query.get('action') === 'reset');
  const mode = useSignal<Mode>(
    startReset ? 'reset' : query.get('action') === 'forgot' ? 'forgot' : 'login',
  );
  const activeToken = useSignal(startReset ? token : '');
  const recoveryEmail = useSignal(startReset ? query.get('email') || '' : '');
  const alert = useSignal<Alert | null>(null);
  const teams = useSignal<TeamEntry[]>([]);
  const busy = useSignal<Mode | null>(null);
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const forgotEmail = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const nextPassword = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (mode.value === 'forgot') forgotEmail.current?.focus();
    if (mode.value === 'reset') {
      if (activeToken.value || code.current?.value) nextPassword.current?.focus();
      else code.current?.focus();
    }
  }, [mode.value]);

  function showLogin() {
    alert.value = null;
    activeToken.value = '';
    mode.value = 'login';
  }

  function showForgot() {
    teams.value = [];
    alert.value = null;
    activeToken.value = '';
    if (email.current?.value.trim() && forgotEmail.current)
      forgotEmail.current.value = email.current.value.trim();
    mode.value = 'forgot';
  }

  async function login(event: Event) {
    event.preventDefault();
    if (busy.value) return;
    alert.value = null;
    teams.value = [];
    busy.value = 'login';
    try {
      const { redirect } = await callApi(authRoutes.login, {
        body: {
          email: email.current?.value.trim() || '',
          password: password.current?.value || '',
        },
        fallbackError: 'Não foi possível entrar.',
      });
      location.href = redirect;
    } catch (error) {
      teams.value = teamEntries(error);
      alert.value = { tone: 'error', message: errorMessage(error, 'Não foi possível entrar.') };
    } finally {
      busy.value = null;
    }
  }

  async function requestRecovery(event: Event) {
    event.preventDefault();
    if (busy.value) return;
    alert.value = null;
    busy.value = 'forgot';
    const address = forgotEmail.current?.value.trim() || '';
    try {
      await callApi(authRoutes.requestPasswordReset, {
        body: { email: address },
        fallbackError: 'Não foi possível enviar o código.',
      });
      recoveryEmail.value = address;
      activeToken.value = '';
      if (code.current) code.current.value = '';
      mode.value = 'reset';
      alert.value = {
        tone: 'success',
        message:
          'Código de recuperação enviado para seu e-mail. Verifique sua caixa de entrada e spam.',
      };
    } catch (error) {
      alert.value = {
        tone: 'error',
        message: errorMessage(error, 'Não foi possível enviar o código.'),
      };
    } finally {
      busy.value = null;
    }
  }

  async function resetPassword(event: Event) {
    event.preventDefault();
    const field = nextPassword.current;
    const confirm = confirmation.current;
    if (!field || !confirm || busy.value) return;
    alert.value = null;
    const newPassword = field.value;
    if (newPassword.length < 8) {
      showFieldErrors([
        {
          field,
          message: 'A senha deve ter no mínimo 8 caracteres.',
          resolved: () => field.value.length >= 8,
        },
      ]);
      return;
    }
    if (newPassword !== confirm.value) {
      showFieldErrors([
        {
          field: confirm,
          message: 'As senhas digitadas não coincidem.',
          resolved: () => field.value === confirm.value,
        },
      ]);
      return;
    }
    const address = recoveryEmail.value.trim();
    const payload = activeToken.value
      ? { email: address, token: activeToken.value, newPassword }
      : { email: address, code: code.current?.value.trim() || '', newPassword };
    busy.value = 'reset';
    try {
      await callApi(authRoutes.resetPassword, {
        body: payload,
        fallbackError: 'Não foi possível alterar a senha.',
      });
      showLogin();
      if (email.current) email.current.value = address;
      alert.value = {
        tone: 'success',
        message: 'Senha alterada com sucesso. Entre agora com sua nova senha.',
      };
      requestAnimationFrame(() => password.current?.focus());
    } catch (error) {
      alert.value = {
        tone: 'error',
        message: errorMessage(error, 'Não foi possível alterar a senha.'),
      };
    } finally {
      busy.value = null;
    }
  }

  const headings = {
    login: {
      title: teamName ? `Entrar em ${teamName}` : 'Entrar no Pazo',
      subtitle: teamName
        ? 'Use seu e-mail e senha do Pazo.'
        : 'Acompanhe seus canais, atendimento e conversas em um só lugar.',
    },
    forgot: {
      title: 'Recuperar senha',
      subtitle: 'Enviaremos um código para redefinir seu acesso.',
    },
    reset: {
      title: 'Definir nova senha',
      subtitle: activeToken.value
        ? 'Link verificado. Defina sua nova senha abaixo.'
        : 'Digite o código recebido no e-mail e sua nova senha.',
    },
  };
  const heading = headings[mode.value];
  const visible = (step: Mode) => `${pub.form}${mode.value === step ? '' : ' hidden'}`;
  const back = (
    <p class={pub.back}>
      <button type="button" data-auth-action="show-login" class={pub.link} onClick={showLogin}>
        Voltar para o login
      </button>
    </p>
  );
  return (
    <>
      <div class={pub.intro}>
        <h1 id="authTitle" class={pub.title}>
          {heading.title}
        </h1>
        <p id="authSubtitle" class={pub.lead}>
          {heading.subtitle}
        </p>
      </div>
      <section class={pub.card}>
        <div
          id="errorAlert"
          class={`${pub.error}${alert.value?.tone === 'error' ? '' : ' hidden'}`}
          role="alert"
        >
          <span id="errorMessage">{alert.value?.tone === 'error' ? alert.value.message : ''}</span>
        </div>
        <div
          id="successAlert"
          class={`${pub.success}${alert.value?.tone === 'success' ? '' : ' hidden'}`}
          role="status"
        >
          <span id="successMessage">
            {alert.value?.tone === 'success' ? alert.value.message : ''}
          </span>
        </div>
        {teams.value.length > 0 && (
          <div id="teamEntries" class="flex flex-col gap-2">
            {teams.value.map((team) => (
              <a key={team.url} href={team.url} class={`${pub.secondary} w-full justify-center`}>
                Entrar em {team.name}
              </a>
            ))}
          </div>
        )}
        <form
          id="loginForm"
          autoComplete="off"
          noValidate
          class={visible('login')}
          onSubmit={login}
        >
          <label class={pub.field} for="email">
            E-mail
            <input
              ref={email}
              id="email"
              type="email"
              autoComplete="off"
              required
              placeholder="voce@empresa.com"
              class={pub.control}
            />
          </label>
          <div class={pub.field}>
            <div class={pub.fieldRow}>
              <label for="password">Senha</label>
              <button type="button" class={pub.link} id="forgotPasswordBtn" onClick={showForgot}>
                Esqueci minha senha
              </button>
            </div>
            <Password inputId="password" buttonId="togglePassword" fieldRef={password} required />
          </div>
          <button
            id="submitBtn"
            type="submit"
            class={pub.primary}
            disabled={busy.value === 'login'}
          >
            {busy.value === 'login' ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
        <form
          id="forgotForm"
          autoComplete="off"
          noValidate
          class={visible('forgot')}
          onSubmit={requestRecovery}
        >
          <label class={pub.field} for="forgotEmail">
            E-mail cadastrado
            <input
              ref={forgotEmail}
              id="forgotEmail"
              type="email"
              autoComplete="off"
              required
              placeholder="voce@empresa.com"
              class={pub.control}
            />
          </label>
          <button
            id="forgotSubmitBtn"
            type="submit"
            class={pub.primary}
            disabled={busy.value === 'forgot'}
          >
            {busy.value === 'forgot' ? 'Enviando...' : 'Enviar código de recuperação'}
          </button>
          {back}
        </form>
        <form
          id="resetForm"
          autoComplete="off"
          noValidate
          class={visible('reset')}
          onSubmit={resetPassword}
        >
          <label class={pub.field} for="resetEmail">
            E-mail cadastrado
            <input
              id="resetEmail"
              type="email"
              autoComplete="off"
              readOnly
              class={pub.readonly}
              value={recoveryEmail.value}
            />
          </label>
          <label
            id="resetCodeField"
            class={`${pub.field}${activeToken.value ? ' hidden' : ''}`}
            for="resetCode"
          >
            Código de 6 dígitos
            <input
              ref={code}
              id="resetCode"
              type="text"
              autoComplete="off"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              required={!activeToken.value}
              defaultValue={activeToken.value ? '' : resetCode}
              data-required-message="Informe o código de recuperação."
              data-pattern-message="Informe um código de 6 dígitos."
              placeholder="000000"
              class={pub.code}
            />
          </label>
          <div class={pub.field}>
            <label for="newPassword">Nova senha</label>
            <Password
              inputId="newPassword"
              buttonId="toggleNewPassword"
              fieldRef={nextPassword}
              required
              minLength={8}
              placeholder="No mínimo 8 caracteres"
            />
          </div>
          <label class={pub.field} for="confirmNewPassword">
            Confirmar nova senha
            <input
              ref={confirmation}
              id="confirmNewPassword"
              type="password"
              autoComplete="off"
              required
              minLength={8}
              placeholder="Repita a nova senha"
              class={pub.control}
            />
          </label>
          <button
            id="resetSubmitBtn"
            type="submit"
            class={pub.primary}
            disabled={busy.value === 'reset'}
          >
            {busy.value === 'reset' ? 'Salvando...' : 'Salvar nova senha'}
          </button>
          <p class={pub.back}>
            <button
              type="button"
              data-auth-action="show-login"
              class={pub.link}
              onClick={showLogin}
            >
              Cancelar e voltar
            </button>
          </p>
        </form>
        {!teamName && (
          <p id="authFooter" class={pub.footer}>
            Ainda não tem conta? <a href="/cadastro">Crie sua conta grátis</a>.
          </p>
        )}
      </section>
    </>
  );
}
