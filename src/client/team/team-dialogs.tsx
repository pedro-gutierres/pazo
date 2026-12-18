import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { pz } from '../../shared/pz-classes';
import { TEAM_ROLE_CHOICES, TEAM_ROLES } from '../../shared/team-roles';
import { Button, cx, InputField } from '../components';
import type {
  Access,
  AccessDialogState,
  AddressDialogState,
  InviteDialogState,
  TeamActions,
  TeamBusiness,
} from './team-view';

/** Janela da tela: abre quando há conteúdo, e Esc pede para fechar em vez de fechar sozinho. */
function TeamDialog({
  id,
  title,
  hint,
  open,
  onClose,
  onSubmit,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  open: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: ComponentChildren;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      id={id}
      class="pz-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5"
      aria-labelledby={id + 'Title'}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {open && (
        <form
          class="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div class="flex flex-col gap-1">
            <h2 id={id + 'Title'} class="m-0 text-base font-semibold text-pz-ink">
              {title}
            </h2>
            {hint && <p class={cx(pz.hint, 'break-words')}>{hint}</p>}
          </div>
          {children}
        </form>
      )}
    </dialog>
  );
}

function DialogFoot({ error, children }: { error?: string; children: ComponentChildren }) {
  return (
    <>
      <p role="alert" class="m-0 text-[13px] text-pz-danger empty:hidden">
        {error}
      </p>
      <div class="flex flex-wrap justify-end gap-2">{children}</div>
    </>
  );
}

function AccessFields({
  access,
  businesses,
  focusChosen,
  onChange,
}: {
  /** A janela abre com o foco no acesso atual, e não na primeira opção. */
  focusChosen?: boolean;
  access: Access;
  businesses: TeamBusiness[];
  onChange: (access: Access) => void;
}) {
  const ids = access.workspace_ids;
  return (
    <>
      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-2 p-0 text-sm font-medium">O que a pessoa pode fazer?</legend>
        {TEAM_ROLES.map((role) => (
          <label key={role} class={pz.choice}>
            <input
              type="radio"
              name="teamRole"
              value={role}
              checked={access.role === role}
              autofocus={focusChosen && access.role === role}
              class={pz.checkbox}
              onChange={() => onChange({ ...access, role })}
            />
            <span>
              <span class="block font-medium">{TEAM_ROLE_CHOICES[role].label}</span>
              <span class={pz.hint}>{TEAM_ROLE_CHOICES[role].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-2 p-0 text-sm font-medium">Em quais negócios?</legend>
        <label class="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            name="teamAllBusinesses"
            checked={access.all_workspaces}
            class={pz.checkbox}
            onChange={(event) =>
              onChange({ ...access, all_workspaces: event.currentTarget.checked })
            }
          />
          Todos, inclusive os que você criar depois
        </label>
        {!access.all_workspaces && (
          <div class="custom-scroll flex max-h-48 flex-col overflow-y-auto border-t border-pz-line pt-2">
            {businesses.map((business) => (
              <label
                key={business.id}
                class="flex min-h-9 shrink-0 cursor-pointer items-center gap-2.5 text-sm"
              >
                <input
                  type="checkbox"
                  name="teamBusiness"
                  value={business.id}
                  checked={ids.includes(business.id)}
                  class={pz.checkbox}
                  onChange={(event) =>
                    onChange({
                      ...access,
                      workspace_ids: event.currentTarget.checked
                        ? [...ids, business.id]
                        : ids.filter((id) => id !== business.id),
                    })
                  }
                />
                <span class="min-w-0 truncate">{business.name}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </>
  );
}

/** Convidar alguém; com o convite pronto, a mesma janela entrega o link. */
export function InviteDialog({
  dialog,
  businesses,
  actions,
}: {
  dialog?: InviteDialogState;
  businesses: TeamBusiness[];
  actions: TeamActions;
}) {
  const sent = dialog?.sent;
  return (
    <TeamDialog
      id="teamInviteDialog"
      title={
        sent ? (sent.emailSent ? 'Convite enviado' : 'Falta mandar o link') : 'Convidar pessoa'
      }
      hint={
        sent
          ? sent.emailSent
            ? `Foi para ${sent.email}. Se preferir, mande você o link:`
            : `O e-mail para ${sent.email} não saiu. Copie o link e mande para a pessoa:`
          : undefined
      }
      open={Boolean(dialog)}
      onClose={actions.onInviteClose}
      onSubmit={sent ? actions.onInviteClose : actions.onInviteSubmit}
    >
      {sent ? (
        <>
          <p id="teamInviteLink" class="m-0 break-all rounded-lg bg-pz-soft p-3 text-[13px]">
            {sent.url}
          </p>
          <DialogFoot>
            <Button id="btnCopyInviteLink" onClick={actions.onInviteCopy}>
              {sent.copied ? 'Link copiado' : 'Copiar link'}
            </Button>
            <Button type="submit" variant="primary">
              Pronto
            </Button>
          </DialogFoot>
        </>
      ) : (
        dialog && (
          <>
            <InputField
              id="teamInviteName"
              label="Nome"
              required
              minLength={2}
              maxLength={80}
              autoComplete="off"
              value={dialog.draft.name}
              onInput={(event) => actions.onInviteChange({ name: event.currentTarget.value })}
            />
            <InputField
              id="teamInviteEmail"
              label="E-mail"
              type="email"
              required
              autoComplete="off"
              value={dialog.draft.email}
              onInput={(event) => actions.onInviteChange({ email: event.currentTarget.value })}
            />
            <AccessFields
              access={dialog.draft}
              businesses={businesses}
              onChange={({ role, all_workspaces, workspace_ids }) =>
                actions.onInviteChange({ role, all_workspaces, workspace_ids })
              }
            />
            <DialogFoot error={dialog.error}>
              <Button onClick={actions.onInviteClose}>Cancelar</Button>
              <Button
                id="btnSendTeamInvite"
                type="submit"
                variant="primary"
                disabled={dialog.saving}
              >
                {dialog.saving ? 'Enviando…' : 'Enviar convite'}
              </Button>
            </DialogFoot>
          </>
        )
      )}
    </TeamDialog>
  );
}

/** Mudar o que alguém que já entrou pode fazer, e onde. */
export function AccessDialog({
  dialog,
  businesses,
  actions,
}: {
  dialog?: AccessDialogState;
  businesses: TeamBusiness[];
  actions: TeamActions;
}) {
  return (
    <TeamDialog
      id="teamAccessDialog"
      title={`Mudar o acesso de ${dialog?.name || dialog?.email || ''}`}
      hint={dialog?.name ? dialog.email : undefined}
      open={Boolean(dialog)}
      onClose={actions.onAccessClose}
      onSubmit={actions.onAccessSubmit}
    >
      {dialog && (
        <>
          <AccessFields
            focusChosen
            access={dialog.access}
            businesses={businesses}
            onChange={actions.onAccessChange}
          />
          <DialogFoot error={dialog.error}>
            <Button onClick={actions.onAccessClose}>Cancelar</Button>
            <Button id="btnSaveTeamAccess" type="submit" variant="primary" disabled={dialog.saving}>
              {dialog.saving ? 'Salvando…' : 'Salvar'}
            </Button>
          </DialogFoot>
        </>
      )}
    </TeamDialog>
  );
}

const statusTones = {
  neutral: 'text-pz-muted',
  ok: 'text-pz-success',
  error: 'text-pz-danger',
};

/** Trocar o nome e o endereço por onde a equipe entra. */
export function AddressDialog({
  dialog,
  suffix,
  actions,
}: {
  dialog?: AddressDialogState;
  suffix: string;
  actions: TeamActions;
}) {
  return (
    <TeamDialog
      id="teamAddressDialog"
      title="Por onde a equipe entra?"
      open={Boolean(dialog)}
      onClose={actions.onAddressClose}
      onSubmit={actions.onAddressSubmit}
    >
      {dialog && (
        <>
          <InputField
            id="teamNameInput"
            label="Nome da equipe"
            required
            minLength={2}
            maxLength={80}
            value={dialog.name}
            onInput={(event) => actions.onAddressChange({ name: event.currentTarget.value })}
          />
          <div class={pz.field}>
            <label for="teamSlugInput">Endereço</label>
            <div class="flex items-center gap-2">
              <input
                id="teamSlugInput"
                required
                minLength={3}
                maxLength={40}
                pattern="[a-z0-9\-]+"
                autoComplete="off"
                spellcheck={false}
                aria-describedby="teamSlugStatus"
                class={cx(pz.control, 'min-w-0')}
                value={dialog.slug}
                onInput={(event) => actions.onAddressChange({ slug: event.currentTarget.value })}
              />
              <span class="shrink-0 text-sm font-normal text-pz-muted">{suffix}</span>
            </div>
            <p
              id="teamSlugStatus"
              role="status"
              class={cx(
                'm-0 text-[13px] font-normal empty:hidden',
                statusTones[dialog.status?.tone ?? 'neutral'],
              )}
            >
              {dialog.status?.text}
            </p>
          </div>
          {dialog.slug !== dialog.current && (
            <p id="teamAddressWarning" class={pz.notice + ' m-0'}>
              {dialog.current + suffix} para de funcionar na hora. Avise a equipe e reenvie os
              convites que ainda não foram aceitos.
            </p>
          )}
          <DialogFoot error={dialog.error}>
            <Button onClick={actions.onAddressClose}>Cancelar</Button>
            <Button
              id="btnSaveTeamAddress"
              type="submit"
              variant="primary"
              disabled={dialog.saving}
            >
              {dialog.saving ? 'Salvando…' : 'Salvar'}
            </Button>
          </DialogFoot>
        </>
      )}
    </TeamDialog>
  );
}
