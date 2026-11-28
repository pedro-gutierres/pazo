import { errorMessage, getInput } from './dom';

interface AuthPageContext {
  teamName?: string;
  inviteToken?: string;
}

function readAuthContext(): AuthPageContext {
  const el = document.getElementById('pazo-auth-context');
  if (!el?.textContent) return {};
  try {
    return JSON.parse(el.textContent) as AuthPageContext;
  } catch {
    return {};
  }
}

function togglePasswordField(inputId: string, buttonId: string) {
  const input = getInput(inputId);
  const button = document.getElementById(buttonId);
  if (!input || !button) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.textContent = show ? 'Ocultar' : 'Mostrar';
  button.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
}

function initLoginPage(context: AuthPageContext) {
  const loginForm = document.getElementById('loginForm');
  const forgotForm = document.getElementById('forgotForm');
  const resetForm = document.getElementById('resetForm');
  if (!loginForm) return;

  const teamName = context.teamName || '';
  const defaultTitle = teamName ? `Entrar em ${teamName}` : 'Entrar no Pazo';
  const defaultSubtitle = teamName
    ? 'Acesse o portal da equipe com seu e-mail e senha.'
    : 'Acompanhe seus canais, regras e conversas em um só lugar.';

  let activeResetToken = '';

  function hideAlerts() {
    document.getElementById('errorAlert')?.classList.add('hidden');
    document.getElementById('successAlert')?.classList.add('hidden');
  }

  function showError(msg: string) {
    hideAlerts();
    const err = document.getElementById('errorMessage');
    if (err) err.textContent = msg;
    document.getElementById('errorAlert')?.classList.remove('hidden');
  }

  function showSuccess(msg: string) {
    hideAlerts();
    const suc = document.getElementById('successMessage');
    if (suc) suc.textContent = msg;
    document.getElementById('successAlert')?.classList.remove('hidden');
  }

  function showLogin() {
    hideAlerts();
    activeResetToken = '';
    loginForm?.classList.remove('hidden');
    forgotForm?.classList.add('hidden');
    resetForm?.classList.add('hidden');
    const title = document.getElementById('authTitle');
    const subtitle = document.getElementById('authSubtitle');
    if (title) title.textContent = defaultTitle;
    if (subtitle) subtitle.textContent = defaultSubtitle;
  }

  function showForgotPassword() {
    hideAlerts();
    activeResetToken = '';
    loginForm?.classList.add('hidden');
    forgotForm?.classList.remove('hidden');
    resetForm?.classList.add('hidden');
    const title = document.getElementById('authTitle');
    const subtitle = document.getElementById('authSubtitle');
    if (title) title.textContent = 'Recuperar senha';
    if (subtitle) subtitle.textContent = 'Enviaremos um código para redefinir seu acesso.';
    const emailVal = (getInput('email')?.value || '').trim();
    const forgotEmail = getInput('forgotEmail');
    if (forgotEmail) {
      if (emailVal) forgotEmail.value = emailVal;
      forgotEmail.focus();
    }
  }

  function showReset(email: string, code: string, token = '') {
    hideAlerts();
    activeResetToken = token.trim();
    loginForm?.classList.add('hidden');
    forgotForm?.classList.add('hidden');
    resetForm?.classList.remove('hidden');
    const title = document.getElementById('authTitle');
    const subtitle = document.getElementById('authSubtitle');
    if (title) title.textContent = 'Definir nova senha';
    const codeField = document.getElementById('resetCodeField');
    const codeInput = getInput('resetCode');
    const resetEmail = getInput('resetEmail');
    if (email && resetEmail) resetEmail.value = email;
    if (activeResetToken) {
      codeField?.classList.add('hidden');
      if (codeInput) {
        codeInput.required = false;
        codeInput.value = '';
      }
      if (subtitle) subtitle.textContent = 'Link verificado. Defina sua nova senha abaixo.';
      getInput('newPassword')?.focus();
    } else {
      codeField?.classList.remove('hidden');
      if (codeInput) {
        codeInput.required = true;
        codeInput.value = code || '';
      }
      if (subtitle) subtitle.textContent = 'Digite o código recebido no e-mail e sua nova senha.';
      if (!code) codeInput?.focus();
      else getInput('newPassword')?.focus();
    }
  }

  async function handleLogin(event: Event) {
    event.preventDefault();
    const button = document.getElementById('submitBtn') as HTMLButtonElement | null;
    hideAlerts();
    if (!button || button.disabled) return;
    button.disabled = true;
    button.textContent = 'Entrando...';
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
        body: JSON.stringify({
          email: (getInput('email')?.value || '').trim(),
          password: getInput('password')?.value || '',
        }),
      });
      const data = (await response.json()) as { error?: string; redirect?: string };
      if (!response.ok) throw new Error(data.error || 'Não foi possível entrar.');
      window.location.href = data.redirect || '/home';
    } catch (error: unknown) {
      showError(errorMessage(error, 'Não foi possível entrar.'));
    } finally {
      button.disabled = false;
      button.textContent = 'Entrar';
    }
  }

  async function handleForgotPassword(event: Event) {
    event.preventDefault();
    const button = document.getElementById('forgotSubmitBtn') as HTMLButtonElement | null;
    const email = (getInput('forgotEmail')?.value || '').trim();
    hideAlerts();
    if (!button || button.disabled) return;
    button.disabled = true;
    button.textContent = 'Enviando...';
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
        body: JSON.stringify({ email }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || 'Não foi possível enviar o código.');
      showReset(email, '');
      showSuccess(
        'Código de recuperação enviado para seu e-mail. Verifique sua caixa de entrada e spam.',
      );
    } catch (error: unknown) {
      showError(errorMessage(error, 'Não foi possível enviar o código.'));
    } finally {
      button.disabled = false;
      button.textContent = 'Enviar código de recuperação';
    }
  }

  async function handleResetPassword(event: Event) {
    event.preventDefault();
    const button = document.getElementById('resetSubmitBtn') as HTMLButtonElement | null;
    const email = (getInput('resetEmail')?.value || '').trim();
    const code = (getInput('resetCode')?.value || '').trim();
    const passwordField = getInput('newPassword');
    const confirmField = getInput('confirmNewPassword');
    if (!button || !passwordField || !confirmField) return;
    const newPassword = passwordField.value;
    hideAlerts();
    if (newPassword.length < 8) {
      window.pazoUI?.showFieldErrors([
        {
          field: passwordField,
          message: 'A senha deve ter no mínimo 8 caracteres.',
          resolved: () => passwordField.value.length >= 8,
        },
      ]);
      return;
    }
    if (newPassword !== confirmField.value) {
      window.pazoUI?.showFieldErrors([
        {
          field: confirmField,
          message: 'As senhas digitadas não coincidem.',
          resolved: () => passwordField.value === confirmField.value,
        },
      ]);
      return;
    }
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Salvando...';
    try {
      const payload = activeResetToken
        ? { email, token: activeResetToken, newPassword }
        : { email, code, newPassword };
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || 'Não foi possível alterar a senha.');
      showLogin();
      const emailInput = getInput('email');
      if (emailInput) emailInput.value = email;
      showSuccess('Senha alterada com sucesso. Entre agora com sua nova senha.');
      getInput('password')?.focus();
    } catch (error: unknown) {
      showError(errorMessage(error, 'Não foi possível alterar a senha.'));
    } finally {
      button.disabled = false;
      button.textContent = 'Salvar nova senha';
    }
  }

  loginForm.addEventListener('submit', (event) => {
    void handleLogin(event);
  });
  forgotForm?.addEventListener('submit', (event) => {
    void handleForgotPassword(event);
  });
  resetForm?.addEventListener('submit', (event) => {
    void handleResetPassword(event);
  });

  document.getElementById('forgotPasswordBtn')?.addEventListener('click', showForgotPassword);
  document.getElementById('togglePassword')?.addEventListener('click', () => {
    togglePasswordField('password', 'togglePassword');
  });
  document.getElementById('toggleNewPassword')?.addEventListener('click', () => {
    togglePasswordField('newPassword', 'toggleNewPassword');
  });
  document.querySelectorAll('[data-auth-action="show-login"]').forEach((btn) => {
    btn.addEventListener('click', showLogin);
  });

  Object.assign(window, {
    togglePasswordVisibility: () => togglePasswordField('password', 'togglePassword'),
    toggleNewPasswordVisibility: () => togglePasswordField('newPassword', 'toggleNewPassword'),
    showLogin,
    showForgotPassword,
    showReset,
    handleLogin,
    handleForgotPassword,
    handleResetPassword,
  });

  try {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const token = params.get('token');
    const code = params.get('code');
    const email = params.get('email');
    if (token || code || action === 'reset') {
      showReset(email || '', code || '', token || '');
    } else if (action === 'forgot') {
      showForgotPassword();
    }
  } catch {
    /* Ignore malformed query strings. */
  }
}

function initRegisterPage() {
  const form = document.getElementById('registerQuiz');
  if (!form) return;

  let quizStep = 1;
  let registrationBusy = false;
  let verificationToken = '';

  const byId = (id: string) => document.getElementById(id);

  function quizError(message: string) {
    const errMsg = byId('errorMessage');
    if (errMsg) errMsg.textContent = message;
    byId('errorAlert')?.classList.toggle('hidden', !message);
  }

  function showQuizStep(step: number) {
    quizStep = step;
    document.querySelectorAll<HTMLElement>('[data-quiz-step]').forEach((el) => {
      el.hidden = Number(el.dataset.quizStep) !== step;
    });
    document.querySelectorAll<HTMLElement>('[data-progress-step]').forEach((el) => {
      el.classList.toggle('is-active', Number(el.dataset.progressStep) <= step);
    });
    const label = byId('quizStepLabel');
    if (label) label.textContent = 'Etapa ' + step + ' de 3';
    const backBtn = byId('quizBackBtn');
    const nextBtn = byId('quizNextBtn');
    const submitBtn = byId('submitBtn');
    if (backBtn) backBtn.hidden = step === 1;
    if (nextBtn) {
      nextBtn.hidden = step === 3;
      nextBtn.textContent = step === 1 ? 'Enviar código' : 'Confirmar código';
    }
    if (submitBtn) submitBtn.hidden = step !== 3;
    byId(step === 1 ? 'email' : step === 2 ? 'verificationCode' : 'password')?.focus();
  }

  async function requestCode() {
    const emailInput = getInput('email');
    if (!emailInput) return false;
    const email = emailInput.value.trim();
    if (!window.pazoUI?.validateField(emailInput)) return false;
    const response = await fetch('/api/auth/register/code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
      body: JSON.stringify({ email }),
    });
    const data = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(data.error || 'Não foi possível enviar o código.');
    const verEmail = byId('verificationEmail');
    if (verEmail) verEmail.textContent = email;
    const verCode = getInput('verificationCode');
    if (verCode) verCode.value = '';
    verificationToken = '';
    return true;
  }

  async function resendCode() {
    if (registrationBusy) return;
    registrationBusy = true;
    quizError('');
    try {
      await requestCode();
      quizError('');
    } catch (error: unknown) {
      quizError(errorMessage(error, 'Não foi possível reenviar o código.'));
    } finally {
      registrationBusy = false;
    }
  }

  async function nextQuizStep() {
    if (registrationBusy || quizStep === 3) return;
    registrationBusy = true;
    quizError('');
    const button = byId('quizNextBtn') as HTMLButtonElement | null;
    if (button) button.disabled = true;
    try {
      if (quizStep === 1) {
        if (await requestCode()) showQuizStep(2);
      } else {
        const codeInput = getInput('verificationCode');
        const emailInput = getInput('email');
        if (!codeInput || !emailInput) return;
        const code = codeInput.value.trim();
        if (!window.pazoUI?.validateField(codeInput)) return;
        const response = await fetch('/api/auth/register/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
          body: JSON.stringify({ email: emailInput.value.trim(), code }),
        });
        const data = (await response.json()) as { error?: string; verificationToken?: string };
        if (!response.ok) {
          if (response.status === 400) {
            window.pazoUI?.showFieldErrors([
              {
                field: codeInput,
                message: data.error || 'Código inválido.',
                resolved: () => codeInput.value.trim() !== code,
              },
            ]);
            return;
          }
          throw new Error(data.error || 'Não foi possível confirmar o código.');
        }
        verificationToken = data.verificationToken || '';
        showQuizStep(3);
      }
    } catch (error: unknown) {
      quizError(errorMessage(error, 'Não foi possível continuar.'));
    } finally {
      registrationBusy = false;
      if (button) button.disabled = false;
    }
  }

  function previousQuizStep() {
    if (registrationBusy || quizStep === 1) return;
    verificationToken = '';
    quizError('');
    showQuizStep(quizStep - 1);
  }

  async function handleRegister(event: Event) {
    event.preventDefault();
    if (registrationBusy) return;
    if (quizStep < 3) {
      await nextQuizStep();
      return;
    }
    const passwordField = getInput('password');
    const emailField = getInput('email');
    if (!passwordField || !emailField) return;
    const password = passwordField.value;
    if (password.length < 8 || password.length > 256) {
      window.pazoUI?.showFieldErrors([
        {
          field: passwordField,
          message: 'Use uma senha com 8 a 256 caracteres.',
          resolved: () => passwordField.value.length >= 8 && passwordField.value.length <= 256,
        },
      ]);
      return;
    }
    if (!verificationToken) {
      quizError('Confirme seu e-mail antes de criar a conta.');
      showQuizStep(2);
      return;
    }
    registrationBusy = true;
    const button = byId('submitBtn') as HTMLButtonElement | null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Criando sua conta...';
    }
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
        body: JSON.stringify({
          email: emailField.value.trim(),
          verificationToken,
          password,
        }),
      });
      const data = (await response.json()) as {
        success?: boolean;
        error?: string;
        redirect?: string;
      };
      if (response.status !== 201 || !data.success) {
        throw new Error(data.error || 'Não foi possível criar a conta.');
      }
      window.location.href = data.redirect || '/home';
    } catch (error: unknown) {
      quizError(errorMessage(error, 'Não foi possível criar a conta.'));
      registrationBusy = false;
      if (button) {
        button.disabled = false;
        button.textContent = 'Criar conta';
      }
    }
  }

  form.addEventListener('submit', (event) => {
    void handleRegister(event);
  });
  form.addEventListener('keydown', (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (event.key === 'Enter' && quizStep < 3 && target?.tagName === 'INPUT') {
      event.preventDefault();
      void nextQuizStep();
    }
  });
  getInput('verificationCode')?.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (/^[0-9]{6}$/.test(input.value)) void nextQuizStep();
  });
  byId('resendCodeBtn')?.addEventListener('click', () => {
    void resendCode();
  });
  byId('togglePassword')?.addEventListener('click', () => {
    togglePasswordField('password', 'togglePassword');
  });
  byId('quizBackBtn')?.addEventListener('click', previousQuizStep);
  byId('quizNextBtn')?.addEventListener('click', () => {
    void nextQuizStep();
  });

  Object.assign(window, {
    togglePasswordVisibility: (id = 'password', buttonId = 'togglePassword') =>
      togglePasswordField(id, buttonId),
    resendCode,
    nextQuizStep,
    previousQuizStep,
    handleRegister,
  });
}

function initTeamInvitePage(context: AuthPageContext) {
  const form = document.getElementById('inviteAcceptForm');
  if (!form) return;

  const inviteToken = context.inviteToken || '';
  let inviteHasExistingAccount = false;

  function showInviteError(msg: string) {
    const span = document.getElementById('inviteErrorMsg');
    if (span) span.textContent = msg;
    document.getElementById('inviteError')?.classList.remove('hidden');
  }

  function hideInviteError() {
    document.getElementById('inviteError')?.classList.add('hidden');
  }

  async function loadInvite() {
    const loading = document.getElementById('inviteLoading');
    const invalidBox = document.getElementById('inviteInvalidBox');
    const invalidText = document.getElementById('inviteInvalidText');
    const subtitle = document.getElementById('inviteSubtitle');
    try {
      const res = await fetch('/api/team/invite/' + encodeURIComponent(inviteToken));
      const data = (await res.json()) as {
        valid?: boolean;
        reason?: string;
        hasExistingAccount?: boolean;
        inviterName?: string;
        invite?: { role?: string; email?: string; name?: string };
      };
      loading?.classList.add('hidden');
      if (!res.ok || !data.valid || !data.invite) {
        if (subtitle) subtitle.textContent = 'Não foi possível validar este convite.';
        if (invalidText) {
          invalidText.textContent =
            data.reason === 'expired'
              ? 'Este convite expirou. Peça ao administrador da equipe para reenviar o convite.'
              : 'Este convite não foi encontrado ou já foi utilizado.';
        }
        invalidBox?.classList.remove('hidden');
        return;
      }

      inviteHasExistingAccount = Boolean(data.hasExistingAccount);
      if (subtitle) {
        subtitle.textContent = inviteHasExistingAccount
          ? 'Confirme com sua senha atual para vincular seu acesso a esta equipe.'
          : 'Defina sua senha para começar a usar o portal da equipe.';
      }
      const summary = document.getElementById('inviteSummaryBox');
      if (summary) {
        const roleDesc =
          data.invite.role === 'admin'
            ? 'Gestor (opera e configura os negócios liberados)'
            : 'Atendente (acesso a Conversas, Funil e Agenda)';
        summary.textContent =
          (data.inviterName || 'O titular') + ' convidou você como ' + roleDesc + '.';
      }
      const emailInput = getInput('inviteEmail');
      const nameInput = getInput('inviteName');
      if (emailInput) emailInput.value = data.invite.email || '';
      if (nameInput) nameInput.value = data.invite.name || '';

      const nameWrap = document.getElementById('inviteNameWrap');
      const confirmWrap = document.getElementById('inviteConfirmWrap');
      const pwdLabel = document.getElementById('invitePasswordLabel');
      const pwdInput = getInput('invitePassword');
      const submitBtn = document.getElementById('inviteSubmitBtn');

      if (inviteHasExistingAccount) {
        nameWrap?.classList.add('hidden');
        confirmWrap?.classList.add('hidden');
        if (pwdLabel) pwdLabel.textContent = 'Sua senha atual do Pazo';
        if (pwdInput) {
          pwdInput.placeholder = 'Digite sua senha atual';
          pwdInput.removeAttribute('minlength');
        }
        if (submitBtn) submitBtn.textContent = 'Confirmar e entrar na equipe';
      } else {
        nameWrap?.classList.remove('hidden');
        confirmWrap?.classList.remove('hidden');
        if (pwdLabel) pwdLabel.textContent = 'Criar senha';
        if (pwdInput) pwdInput.placeholder = 'No mínimo 8 caracteres';
        if (submitBtn) submitBtn.textContent = 'Criar acesso e entrar';
      }
      form?.classList.remove('hidden');
      pwdInput?.focus();
    } catch {
      loading?.classList.add('hidden');
      showInviteError('Erro de conexão ao validar o convite. Recarregue a página.');
    }
  }

  async function handleAcceptInvite(event: Event) {
    event.preventDefault();
    hideInviteError();
    const btn = document.getElementById('inviteSubmitBtn') as HTMLButtonElement | null;
    const password = getInput('invitePassword')?.value || '';
    const confirmPassword = getInput('inviteConfirmPassword')?.value || '';
    const name = (getInput('inviteName')?.value || '').trim();

    if (!inviteHasExistingAccount) {
      if (password.length < 8) {
        showInviteError('A senha deve ter no mínimo 8 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        showInviteError('As senhas digitadas não coincidem.');
        return;
      }
    } else if (!password) {
      showInviteError('Informe sua senha atual para confirmar o vínculo.');
      return;
    }

    if (!btn || btn.disabled) return;
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    try {
      const res = await fetch('/api/team/invite/' + encodeURIComponent(inviteToken) + '/accept', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
        body: JSON.stringify({ password, ...(inviteHasExistingAccount ? {} : { name }) }),
      });
      const data = (await res.json()) as { error?: string; redirect?: string };
      if (!res.ok) throw new Error(data.error || 'Não foi possível aceitar o convite.');
      window.location.href = data.redirect || '/home';
    } catch (err: unknown) {
      showInviteError(errorMessage(err, 'Erro ao aceitar convite.'));
      btn.disabled = false;
      btn.textContent = inviteHasExistingAccount
        ? 'Confirmar e entrar na equipe'
        : 'Criar acesso e entrar';
    }
  }

  form.addEventListener('submit', (event) => {
    void handleAcceptInvite(event);
  });
  document.getElementById('toggleInvitePassword')?.addEventListener('click', () => {
    togglePasswordField('invitePassword', 'toggleInvitePassword');
  });

  void loadInvite();
}

function initAuthPages() {
  const context = readAuthContext();
  initLoginPage(context);
  initRegisterPage();
  initTeamInvitePage(context);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAuthPages);
} else {
  initAuthPages();
}
