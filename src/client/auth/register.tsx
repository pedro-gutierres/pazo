import { useSignal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { pub } from '../../shared/public-classes';
import { errorMessage } from '../ui/dom';
import { validateField, showFieldErrors } from '../ui/form-ui';
import { authRequest, type AuthResult } from './auth-api';
import { Password } from './password';

const progress = 'h-1 flex-1 rounded-full bg-pz-line transition-colors [&.is-active]:bg-pz-primary';
const stepStyle =
  'flex flex-col gap-3 [&_h1]:m-0 [&_h1]:text-[22px] [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:outline-none [&_p]:m-0 [&_p]:text-[15px] [&_p]:leading-relaxed [&_p]:text-pz-muted';

export function Register() {
  const step = useSignal(1);
  const busy = useSignal<'next' | 'resend' | 'submit' | null>(null);
  const error = useSignal('');
  const deliveredEmail = useSignal('');
  const token = useRef('');
  const email = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const touched = useRef(false);
  useLayoutEffect(() => {
    if (!touched.current) return;
    (step.value === 1 ? email : step.value === 2 ? code : password).current?.focus();
  }, [step.value]);

  function setStep(next: number) {
    touched.current = true;
    step.value = next;
  }

  async function requestCode() {
    const field = email.current;
    if (!field || !validateField(field)) return false;
    const address = field.value.trim();
    const { response, data } = await authRequest<AuthResult>('/api/auth/register/code', {
      email: address,
    });
    if (!response.ok) throw new Error(data.error || 'Não foi possível enviar o código.');
    deliveredEmail.value = address;
    if (code.current) code.current.value = '';
    token.current = '';
    return true;
  }

  async function resend() {
    if (busy.value) return;
    busy.value = 'resend';
    error.value = '';
    try {
      await requestCode();
    } catch (failure) {
      error.value = errorMessage(failure, 'Não foi possível reenviar o código.');
    } finally {
      busy.value = null;
    }
  }

  async function nextStep() {
    if (busy.value || step.value === 3) return;
    busy.value = 'next';
    error.value = '';
    try {
      if (step.value === 1) {
        if (await requestCode()) setStep(2);
        return;
      }
      const field = code.current;
      if (!field || !email.current || !validateField(field)) return;
      const verificationCode = field.value.trim();
      const { response, data } = await authRequest<AuthResult & { verificationToken?: string }>(
        '/api/auth/register/verify',
        { email: email.current.value.trim(), code: verificationCode },
      );
      if (!response.ok) {
        if (response.status === 400) {
          showFieldErrors([
            {
              field,
              message: data.error || 'Código inválido.',
              resolved: () => field.value.trim() !== verificationCode,
            },
          ]);
          return;
        }
        throw new Error(data.error || 'Não foi possível confirmar o código.');
      }
      token.current = data.verificationToken || '';
      setStep(3);
    } catch (failure) {
      error.value = errorMessage(failure, 'Não foi possível continuar.');
    } finally {
      busy.value = null;
    }
  }

  function previousStep() {
    if (busy.value || step.value === 1) return;
    token.current = '';
    error.value = '';
    setStep(step.value - 1);
  }

  async function register(event: Event) {
    event.preventDefault();
    if (busy.value) return;
    if (step.value < 3) {
      await nextStep();
      return;
    }
    const field = password.current;
    if (!field || !email.current) return;
    const secret = field.value;
    if (secret.length < 8 || secret.length > 256) {
      showFieldErrors([
        {
          field,
          message: 'Use uma senha com 8 a 256 caracteres.',
          resolved: () => field.value.length >= 8 && field.value.length <= 256,
        },
      ]);
      return;
    }
    if (!token.current) {
      error.value = 'Confirme seu e-mail antes de criar a conta.';
      setStep(2);
      return;
    }
    busy.value = 'submit';
    try {
      const { response, data } = await authRequest<AuthResult & { success?: boolean }>(
        '/api/auth/register',
        {
          email: email.current.value.trim(),
          verificationToken: token.current,
          password: secret,
        },
      );
      if (response.status !== 201 || !data.success)
        throw new Error(data.error || 'Não foi possível criar a conta.');
      location.href = data.redirect || '/home';
    } catch (failure) {
      error.value = errorMessage(failure, 'Não foi possível criar a conta.');
      busy.value = null;
    }
  }

  return (
    <>
      <section class={`${pub.card} min-h-[380px] sm:p-8`} aria-label="Cadastro gratuito">
        <div id="errorAlert" role="alert" class={`${pub.error}${error.value ? '' : ' hidden'}`}>
          <span id="errorMessage">{error.value}</span>
        </div>
        <form
          id="registerQuiz"
          autoComplete="off"
          noValidate
          class="flex flex-1 flex-col gap-5"
          onSubmit={register}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              step.value < 3 &&
              event.target instanceof HTMLInputElement
            ) {
              event.preventDefault();
              void nextStep();
            }
          }}
        >
          <div class="flex gap-1.5" aria-hidden="true">
            {[1, 2, 3].map((item) => (
              <span
                key={item}
                data-progress-step={item}
                class={`${progress}${step.value >= item ? ' is-active' : ''}`}
              />
            ))}
          </div>
          <p id="quizStepLabel" class={pub.hint} aria-live="polite">
            Etapa {step.value} de 3
          </p>
          <section data-quiz-step="1" class={stepStyle} hidden={step.value !== 1}>
            <h1 tabIndex={-1}>Qual é o seu e-mail?</h1>
            <p>Enviaremos um código de 6 dígitos para confirmar seu endereço.</p>
            <label for="email" class={pub.field}>
              E-mail de acesso
            </label>
            <input
              ref={email}
              id="email"
              required
              type="email"
              maxLength={254}
              autoComplete="off"
              placeholder="voce@empresa.com"
              class={pub.control}
            />
          </section>
          <section data-quiz-step="2" class={stepStyle} hidden={step.value !== 2}>
            <h1 tabIndex={-1}>Confirme seu e-mail</h1>
            <p>
              Digite o código de 6 dígitos enviado para{' '}
              <strong id="verificationEmail" class="text-pz-ink">
                {deliveredEmail.value}
              </strong>
              .
            </p>
            <label for="verificationCode" class={pub.field}>
              Código de confirmação
            </label>
            <input
              ref={code}
              id="verificationCode"
              required
              type="text"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]{6}"
              data-pattern-message="Informe o código de 6 dígitos."
              data-required-message="Informe o código de confirmação."
              maxLength={6}
              placeholder="000000"
              class={pub.code}
              onInput={(event) => {
                if (/^[0-9]{6}$/.test(event.currentTarget.value)) void nextStep();
              }}
            />
            <button
              type="button"
              id="resendCodeBtn"
              class={`${pub.link} self-start`}
              onClick={resend}
            >
              Reenviar código
            </button>
          </section>
          <section data-quiz-step="3" class={stepStyle} hidden={step.value !== 3}>
            <h1 tabIndex={-1}>Defina sua senha</h1>
            <p>Use pelo menos 8 caracteres para proteger sua conta.</p>
            <label class={pub.field} for="password">
              Senha
            </label>
            <Password
              inputId="password"
              buttonId="togglePassword"
              fieldRef={password}
              required
              minLength={8}
              maxLength={256}
            />
          </section>
          <div id="quizNavigation" class="mt-auto flex items-center justify-between gap-3 pt-2">
            <button
              id="quizBackBtn"
              type="button"
              class={pub.textButton}
              hidden={step.value === 1}
              onClick={previousStep}
            >
              Voltar
            </button>
            <span class="flex-1" />
            <button
              id="quizNextBtn"
              type="button"
              class={pub.action}
              hidden={step.value === 3}
              disabled={busy.value === 'next'}
              onClick={nextStep}
            >
              {step.value === 1 ? 'Enviar código' : 'Confirmar código'}
            </button>
            <button
              id="submitBtn"
              type="submit"
              class={pub.action}
              hidden={step.value !== 3}
              disabled={busy.value === 'submit'}
            >
              {busy.value === 'submit' ? 'Criando sua conta...' : 'Criar conta'}
            </button>
          </div>
        </form>
      </section>
      <p class={pub.footer}>
        Sua conta começa vazia. Você configura seus negócios, catálogo e canais depois.
      </p>
    </>
  );
}
