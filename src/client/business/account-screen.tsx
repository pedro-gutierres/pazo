import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Avatar, Button, controlClass, cx, FieldShell } from '../components';
import { showFieldErrors, validateForm } from '../ui/form-ui';

const inputClass = cx(controlClass, 'h-11');
const linkClass =
  'w-fit rounded text-sm text-pz-muted underline-offset-4 hover:text-pz-ink hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

export type AccountActions = {
  saveName: (name: string) => Promise<void>;
  /** Confere a senha e manda o código ao e-mail novo. */
  sendEmailCode: (email: string, currentPassword: string) => Promise<void>;
  confirmEmail: (email: string, code: string) => Promise<void>;
  savePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logoutEverywhere: (opener: HTMLElement) => void;
};

type Section = 'name' | 'email' | 'password';

/** Roda a gravação de um formulário, guardando a espera e a recusa explicada. */
function useSaving() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não deu certo. Tente de novo.');
    } finally {
      setSaving(false);
    }
  }
  return { saving, error, setError, run };
}

/** Formulário que abre dentro da linha, já com o primeiro campo pronto para digitar. */
function RowForm({
  id,
  error,
  saving,
  submitId,
  submit,
  secondary,
  onSubmit,
  children,
}: {
  id: string;
  error: string;
  saving: boolean;
  submitId: string;
  submit: string;
  secondary?: ComponentChildren;
  onSubmit: () => void;
  children: ComponentChildren;
}) {
  return (
    <form
      id={id}
      noValidate
      class="flex flex-col gap-4 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!saving && validateForm(event.currentTarget)) onSubmit();
      }}
    >
      {children}
      {error && (
        <p role="alert" class="m-0 text-sm text-pz-danger">
          {error}
        </p>
      )}
      <div class="flex flex-wrap items-center gap-2">
        <Button id={submitId} type="submit" variant="primary" disabled={saving}>
          {submit}
        </Button>
        {secondary}
      </div>
    </form>
  );
}

function NameForm({
  name,
  save,
  done,
}: {
  name: string;
  save: AccountActions['saveName'];
  done: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const { saving, error, setError, run } = useSaving();
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => input.current?.focus(), []);
  return (
    <RowForm
      id="accountNameForm"
      submitId="accountNameSave"
      submit="Salvar"
      saving={saving}
      error={error}
      onSubmit={() => {
        if (draft.trim().length < 2) setError('Escreva seu nome, com 2 a 80 letras.');
        else
          void run(async () => {
            await save(draft);
            done();
          });
      }}
    >
      <input
        ref={input}
        id="accountName"
        type="text"
        aria-label="Nome"
        maxLength={80}
        autoComplete="name"
        placeholder="Como chamamos você?"
        disabled={saving}
        value={draft}
        onInput={(event) => setDraft(event.currentTarget.value)}
        class={inputClass}
      />
    </RowForm>
  );
}

function EmailForm({
  sendCode,
  confirmCode,
  done,
}: {
  sendCode: AccountActions['sendEmailCode'];
  confirmCode: AccountActions['confirmEmail'];
  done: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const { saving, error, setError, run } = useSaving();
  const first = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => first.current?.focus(), [sent]);

  if (sent)
    return (
      <RowForm
        key="code"
        id="accountEmailCodeForm"
        submitId="accountEmailConfirm"
        submit="Confirmar"
        saving={saving}
        error={error}
        onSubmit={() =>
          void run(async () => {
            await confirmCode(email, code);
            done();
          })
        }
        secondary={
          <>
            <Button
              id="accountEmailResend"
              variant="ghost"
              disabled={saving}
              onClick={() => void run(() => sendCode(email, password))}
            >
              Enviar de novo
            </Button>
            <Button
              id="accountEmailBack"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setError('');
                setCode('');
                setSent(false);
              }}
            >
              Corrigir e-mail
            </Button>
          </>
        }
      >
        <FieldShell id="accountEmailCode" label={`Código enviado para ${email}`}>
          <input
            ref={first}
            id="accountEmailCode"
            type="text"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            disabled={saving}
            value={code}
            onInput={(event) => setCode(event.currentTarget.value)}
            class={cx(inputClass, 'max-w-40 tracking-[0.3em]')}
          />
        </FieldShell>
      </RowForm>
    );

  return (
    <RowForm
      key="email"
      id="accountEmailForm"
      submitId="accountEmailSend"
      submit="Enviar código"
      saving={saving}
      error={error}
      onSubmit={() =>
        void run(async () => {
          await sendCode(email.trim(), password);
          setEmail(email.trim());
          setSent(true);
        })
      }
    >
      <FieldShell id="accountEmail" label="Novo e-mail">
        <input
          ref={first}
          id="accountEmail"
          type="email"
          required
          autoComplete="email"
          disabled={saving}
          value={email}
          onInput={(event) => setEmail(event.currentTarget.value)}
          class={inputClass}
        />
      </FieldShell>
      <FieldShell id="accountEmailPassword" label="Sua senha">
        <input
          id="accountEmailPassword"
          type="password"
          required
          autoComplete="current-password"
          disabled={saving}
          value={password}
          onInput={(event) => setPassword(event.currentTarget.value)}
          class={inputClass}
        />
      </FieldShell>
    </RowForm>
  );
}

function PasswordForm({ save, done }: { save: AccountActions['savePassword']; done: () => void }) {
  const { saving, error, run } = useSaving();
  const current = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => current.current?.focus(), []);

  function submit() {
    if (!current.current || !next.current || !confirmation.current) return;
    const password = next.current;
    const repeated = confirmation.current;
    if (password.value.length < 8) {
      showFieldErrors([
        {
          field: password,
          message: 'A nova senha deve ter pelo menos 8 caracteres.',
          resolved: () => password.value.length >= 8,
        },
      ]);
      return;
    }
    if (password.value !== repeated.value) {
      showFieldErrors([
        {
          field: repeated,
          message: 'As duas senhas novas precisam ser iguais.',
          resolved: () => password.value === repeated.value,
        },
      ]);
      return;
    }
    const values = [current.current.value, password.value] as const;
    void run(async () => {
      await save(...values);
      done();
    });
  }

  return (
    <RowForm
      id="ownPasswordForm"
      submitId="btnChangeOwnPassword"
      submit="Salvar nova senha"
      saving={saving}
      error={error}
      onSubmit={submit}
    >
      <FieldShell id="spCurrentPassword" label="Senha atual">
        <input
          ref={current}
          id="spCurrentPassword"
          type="password"
          required
          autoComplete="current-password"
          disabled={saving}
          class={inputClass}
        />
      </FieldShell>
      <FieldShell id="spNewPassword" label="Nova senha">
        <input
          ref={next}
          id="spNewPassword"
          type="password"
          required
          autoComplete="new-password"
          placeholder="Mínimo de 8 caracteres"
          disabled={saving}
          class={inputClass}
        />
      </FieldShell>
      <FieldShell id="spConfirmPassword" label="Repita a nova senha">
        <input
          ref={confirmation}
          id="spConfirmPassword"
          type="password"
          required
          autoComplete="new-password"
          disabled={saving}
          class={inputClass}
        />
      </FieldShell>
    </RowForm>
  );
}

function Row({
  label,
  value,
  buttonId,
  action,
  open,
  onToggle,
  children,
}: {
  label: string;
  value: string;
  buttonId: string;
  /** Sem ação, a linha só mostra o dado. */
  action?: string;
  open: boolean;
  onToggle: () => void;
  children: ComponentChildren;
}) {
  return (
    <div class="border-t border-pz-line px-5 first:border-t-0">
      <div class="flex min-h-16 items-center gap-4">
        <span class="w-14 shrink-0 text-sm text-pz-muted">{label}</span>
        <span class="min-w-0 flex-1 truncate text-[15px] text-pz-ink" title={value}>
          {value}
        </span>
        {action && (
          <Button
            id={buttonId}
            variant="ghost"
            class="-mr-3 px-3"
            aria-expanded={open}
            aria-label={`${open ? 'Cancelar' : action} ${label.toLocaleLowerCase('pt-BR')}`}
            onClick={onToggle}
          >
            {open ? 'Cancelar' : action}
          </Button>
        )}
      </div>
      {open && children}
    </div>
  );
}

export function AccountScreen({
  name,
  email,
  since,
  ownAccount,
  actions,
}: {
  name: string;
  email: string;
  /** Mês em que a conta foi criada, por extenso. */
  since: string;
  /** Falso no endereço da equipe: ali o e-mail e a conta são cuidados por pazo.dev. */
  ownAccount: boolean;
  actions: AccountActions;
}) {
  const [section, setSection] = useState<Section | null>(null);
  const close = () => setSection(null);
  const row = (id: Section) => ({
    open: section === id,
    onToggle: () => setSection(section === id ? null : id),
  });
  return (
    <div class="mx-auto flex w-full max-w-xl flex-col gap-6">
      <div class="flex items-center gap-5 px-2 pt-2">
        <Avatar name={name || email} tone="panel" size={44} />
        <div class="min-w-0">
          <p class="m-0 truncate text-lg font-semibold text-pz-ink">{name || email}</p>
          {since && <p class="m-0 text-sm text-pz-muted">No Pazo desde {since}</p>}
        </div>
      </div>
      <div class="rounded-xl border border-pz-line bg-pz-panel">
        <Row
          label="Nome"
          value={name || 'Como chamamos você?'}
          buttonId="accountNameEdit"
          action="Editar"
          {...row('name')}
        >
          <NameForm name={name} save={actions.saveName} done={close} />
        </Row>
        <Row
          label="E-mail"
          value={email}
          buttonId="accountEmailEdit"
          action={ownAccount ? 'Trocar' : undefined}
          {...row('email')}
        >
          <EmailForm
            sendCode={actions.sendEmailCode}
            confirmCode={actions.confirmEmail}
            done={close}
          />
        </Row>
        <Row
          label="Senha"
          value="••••••••"
          buttonId="togglePasswordFields"
          action="Trocar"
          {...row('password')}
        >
          <PasswordForm save={actions.savePassword} done={close} />
        </Row>
      </div>
      <div class="flex flex-col gap-3 px-5">
        <button
          id="accountLogoutEverywhere"
          type="button"
          class={linkClass}
          onClick={(event) => actions.logoutEverywhere(event.currentTarget)}
        >
          Sair de todos os aparelhos
        </button>
        {ownAccount && (
          <a
            id="accountDelete"
            href="/exclusao-de-dados"
            target="_blank"
            rel="noopener"
            class={linkClass}
          >
            Excluir minha conta
          </a>
        )}
      </div>
    </div>
  );
}
