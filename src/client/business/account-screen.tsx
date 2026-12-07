import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { showFieldErrors, validateField } from '../ui/form-ui';
import { Button, controlClass, cx, FieldShell } from '../components';

const panel = 'flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5';
const inputClass = cx(controlClass, 'h-11');

export type AccountActions = {
  saveEmail: (email: string) => Promise<void>;
  savePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  openAccountTeam?: () => void;
};

export function AccountScreen({
  email,
  canEditEmail,
  actions,
}: {
  email: string;
  canEditEmail: boolean;
  actions: AccountActions;
}) {
  const [emailDraft, setEmailDraft] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailError, setEmailError] = useState('');
  const emailInput = useRef<HTMLInputElement>(null);
  const editingEmail = emailDraft !== null;
  useLayoutEffect(() => {
    if (editingEmail) emailInput.current?.focus();
  }, [editingEmail]);

  const [expanded, setExpanded] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const current = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (expanded) current.current?.focus();
  }, [expanded]);

  async function editEmail() {
    if (!canEditEmail || savingEmail) return;
    if (emailDraft === null) {
      setEmailDraft(email);
      return;
    }
    if (!emailInput.current || !validateField(emailInput.current)) return;
    setEmailError('');
    setSavingEmail(true);
    try {
      await actions.saveEmail(emailDraft);
      setEmailDraft(null);
    } catch (error) {
      setEmailError(error instanceof Error ? error.message : 'Erro ao atualizar e-mail.');
    } finally {
      setSavingEmail(false);
    }
  }

  async function savePassword(form: HTMLFormElement) {
    if (
      !expanded ||
      savingPassword ||
      !current.current ||
      !password.current ||
      !confirmation.current
    )
      return;
    setPasswordError('');
    if (
      ![current.current, password.current, confirmation.current].every((field) =>
        validateField(field),
      )
    )
      return;
    if (password.current.value.length < 8) {
      showFieldErrors([
        {
          field: password.current,
          message: 'A nova senha deve ter pelo menos 8 caracteres.',
          resolved: () => (password.current?.value.length ?? 0) >= 8,
        },
      ]);
      return;
    }
    if (password.current.value !== confirmation.current.value) {
      setMismatch(true);
      confirmation.current.focus();
      return;
    }
    setSavingPassword(true);
    try {
      await actions.savePassword(current.current.value, password.current.value);
      form.reset();
      setExpanded(false);
    } catch (error) {
      setPasswordError(
        error instanceof Error ? error.message : 'Não foi possível alterar a senha.',
      );
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <>
      <section id="accountEmailCard" class={panel}>
        <label for="accountEmail" class="text-base font-semibold text-pz-ink">
          E-mail de acesso
        </label>
        <div class="flex max-w-lg items-start gap-3">
          <div class="min-w-0 flex-1">
            <input
              id="accountEmail"
              type="email"
              required
              disabled={!editingEmail || savingEmail}
              ref={emailInput}
              value={emailDraft ?? email}
              onInput={(event) => setEmailDraft(event.currentTarget.value)}
              class={inputClass}
            />
          </div>
          <Button
            id="accountEmailEdit"
            hidden={!canEditEmail}
            disabled={savingEmail}
            onClick={() => void editEmail()}
          >
            {editingEmail ? 'Salvar' : 'Editar'}
          </Button>
        </div>
        {emailError && (
          <p role="alert" class="m-0 text-sm text-pz-danger">
            {emailError}
          </p>
        )}
      </section>
      <form
        id="ownPasswordForm"
        class={panel}
        onSubmit={(event) => {
          event.preventDefault();
          void savePassword(event.currentTarget);
        }}
      >
        <div class="flex flex-col gap-2">
          <h3 class="m-0 text-base font-semibold text-pz-ink">Senha</h3>
          <div class="flex max-w-lg items-center gap-3">
            <input
              type="password"
              value="password"
              disabled
              aria-label="Senha protegida"
              class={inputClass}
            />
            <Button
              id="togglePasswordFields"
              class="whitespace-nowrap"
              aria-expanded={expanded}
              aria-controls="passwordFields"
              disabled={savingPassword}
              onClick={() => setExpanded(!expanded)}
            >
              Alterar senha
            </Button>
          </div>
        </div>
        <div
          id="passwordFields"
          class="flex max-w-md flex-col gap-4 border-t border-pz-line pt-4"
          hidden={!expanded}
        >
          <FieldShell id="spCurrentPassword" label="Senha atual *">
            <input
              ref={current}
              type="password"
              id="spCurrentPassword"
              required
              autoComplete="off"
              disabled={!expanded || savingPassword}
              placeholder="••••••••"
              class={inputClass}
            />
          </FieldShell>
          <FieldShell id="spNewPassword" label="Nova senha * (mín. 8 caracteres)">
            <input
              ref={password}
              type="password"
              id="spNewPassword"
              required
              minLength={8}
              autoComplete="off"
              disabled={!expanded || savingPassword}
              placeholder="Mínimo 8 caracteres"
              class={inputClass}
              onInput={(event) => {
                if (event.currentTarget.value === confirmation.current?.value) setMismatch(false);
              }}
            />
          </FieldShell>
          <FieldShell id="spConfirmPassword" label="Confirmar nova senha *">
            <input
              ref={confirmation}
              type="password"
              id="spConfirmPassword"
              required
              minLength={8}
              autoComplete="off"
              disabled={!expanded || savingPassword}
              placeholder="Repita a nova senha"
              class={inputClass}
              aria-invalid={mismatch || undefined}
              aria-describedby={mismatch ? 'passwordMismatch' : undefined}
              onInput={(event) => {
                if (event.currentTarget.value === password.current?.value) setMismatch(false);
              }}
            />
            {mismatch && (
              <p id="passwordMismatch" role="alert" class="m-0 text-sm text-pz-danger">
                A confirmação de senha não confere.
              </p>
            )}
          </FieldShell>
          {passwordError && (
            <p role="alert" class="m-0 text-sm text-pz-danger">
              {passwordError}
            </p>
          )}
          <div class="flex justify-end">
            <Button
              type="submit"
              id="btnChangeOwnPassword"
              variant="primary"
              disabled={savingPassword}
            >
              Atualizar minha senha
            </Button>
          </div>
        </div>
      </form>
      {canEditEmail && actions.openAccountTeam && (
        <section id="accountTeamCard" class={panel}>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="m-0 text-base font-semibold text-pz-ink">Equipe da conta</h3>
              <p class="m-0 mt-1 text-[13px] text-pz-muted">
                Convide pessoas para entrar no painel e escolha quais negócios cada uma acessa.
              </p>
            </div>
            <Button id="btnOpenAccountTeam" onClick={actions.openAccountTeam}>
              Gerenciar acessos
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
