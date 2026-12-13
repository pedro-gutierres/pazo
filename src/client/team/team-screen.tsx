import { useEffect, useState } from 'preact/hooks';
import { buildWorkspaceAccessSummary, type TeamWorkspaceOption } from '../../account/team-contract';
import { Button, InputField, cx } from '../components';
import { pz } from '../../shared/pz-classes';
import type { TeamRole, TeamMemberSummary } from '../../shared/types';
import { TeamRows, WorkspaceChecks, type TeamPerson, type DirectoryAction } from './team-directory';

export type Access = { role: TeamRole; all_workspaces: boolean; workspace_ids: string[] };
export type InviteDraft = Access & { name: string; email: string };
export const defaultAccess: Access = { role: 'member', all_workspaces: false, workspace_ids: [] };
type Workspace = Pick<TeamWorkspaceOption, 'id' | 'name' | 'preset_id' | 'addons'>;
type Props = {
  active: boolean;
  name: string;
  slug: string;
  suffix: string;
  status: string;
  tone: 'neutral' | 'error' | 'ok';
  url: string;
  invite?: { url: string; message: string };
  preselectedWorkspaceId?: string;
  workspaces: Workspace[];
  members: TeamPerson[];
  invites: TeamPerson[];
  editing?: TeamMemberSummary;
  busy: { portal: boolean; invite: boolean; member: boolean };
  onName: (value: string) => void;
  onSlug: (value: string) => void;
  onPortal: () => void;
  onCopy: (url: string, message: string) => void;
  onInvite: (draft: InviteDraft) => Promise<boolean>;
  onInviteDirty?: (dirty: boolean) => void;
  onEdit: (id: string, access: Access) => void;
  onClose: () => void;
  onAction: (action: DirectoryAction, id: string) => void;
};

function AccessFields({
  edit,
  access,
  workspaces,
  onChange,
}: {
  edit?: boolean;
  access: Access;
  workspaces: Workspace[];
  onChange: (value: Access) => void;
}) {
  const prefix = edit ? 'teamEdit' : 'teamInvite';
  return (
    <>
      <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
        <legend class="float-left mb-3 w-full text-sm font-semibold">
          {edit ? 'Papel' : 'Papel na equipe *'}
        </legend>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(['member', 'admin'] as const).map((role) => (
            <label key={role} class={pz.choice}>
              <input
                type="radio"
                name={prefix + 'Role'}
                value={role}
                checked={access.role === role}
                class={pz.checkbox}
                onChange={() => onChange({ ...access, role })}
              />
              <span>
                <strong class="block">{role === 'member' ? 'Atendente' : 'Gestor'}</strong>
                <span class={pz.hint}>
                  {role === 'member'
                    ? edit
                      ? 'Conversas, Funil e Agenda'
                      : 'Acessa apenas Conversas, Funil e Agenda dos negócios liberados.'
                    : edit
                      ? 'Gestão dos negócios liberados'
                      : 'Configura e opera os negócios liberados. Sem Acessos nem Plano.'}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset class="m-0 flex flex-col gap-3 border-0 border-t border-pz-line p-0 pt-4">
        <legend class="float-left mb-3 w-full text-sm font-semibold">
          Negócios liberados{edit ? '' : ' *'}
        </legend>
        <label class="inline-flex items-center gap-2 text-sm">
          <input
            id={prefix + 'AllWorkspaces'}
            type="checkbox"
            checked={access.all_workspaces}
            class={pz.checkbox}
            onChange={(e) => onChange({ ...access, all_workspaces: e.currentTarget.checked })}
          />
          {edit
            ? 'Todos os negócios (inclui futuros)'
            : 'Todos os negócios (inclui novos negócios criados no futuro)'}
        </label>
        <div
          id={prefix + 'WorkspacesList'}
          class={cx('grid grid-cols-1 gap-2 sm:grid-cols-2', access.all_workspaces && 'hidden')}
        >
          <WorkspaceChecks
            workspaces={workspaces}
            name={prefix + 'WorkspaceIds'}
            selected={access.workspace_ids}
            onChange={(workspace_ids) => onChange({ ...access, workspace_ids })}
          />
        </div>
        {access.all_workspaces && (
          <p class="m-0 rounded-lg border border-pz-line bg-pz-soft px-3 py-2 text-[13px] text-pz-ink">
            Este acesso libera todos os negócios da conta, inclusive novos negócios criados depois.
          </p>
        )}
        {(() => {
          const selectedWorkspaces = access.all_workspaces
            ? workspaces
            : workspaces.filter((ws) => access.workspace_ids.includes(ws.id));
          if (selectedWorkspaces.length === 0) return null;
          return (
            <div
              id={prefix + 'CapabilitiesSummary'}
              class="rounded-lg border border-pz-line bg-pz-soft/60 p-3 text-[13px]"
            >
              <p class="m-0 mb-1.5 font-medium text-pz-ink">O que esta pessoa poderá fazer:</p>
              <ul class="m-0 flex list-none flex-col gap-1 p-0 text-pz-muted">
                {selectedWorkspaces.map((ws) => (
                  <li key={ws.id}>
                    <strong class="font-medium text-pz-ink">{ws.name}:</strong>{' '}
                    {buildWorkspaceAccessSummary(ws, access.role).join(' · ')}
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
      </fieldset>
    </>
  );
}

function Directory({
  kind,
  people,
  onAction,
}: {
  kind: 'member' | 'invite';
  people: TeamPerson[];
  onAction: Props['onAction'];
}) {
  const members = kind === 'member';
  const prefix = members ? 'teamMembers' : 'teamInvites';
  return (
    <div
      id={members ? undefined : 'teamInvitesSection'}
      class={cx('flex flex-col gap-3', !members && !people.length && 'hidden')}
    >
      <h3 class="m-0 flex items-center gap-2 border-b border-pz-line pb-3 text-base font-semibold">
        {members ? 'Membros da equipe' : 'Convites pendentes'}
        <span id={prefix + 'Count'} class="rounded bg-pz-soft px-2 text-xs text-pz-muted">
          {people.length}
        </span>
      </h3>
      <div class="custom-scroll overflow-x-auto rounded-lg border border-pz-line">
        <table class="w-full border-collapse text-left text-[13px]">
          <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted">
            <tr>
              {[members ? 'Membro' : 'Convidado', 'Papel', 'Negócios liberados', 'Ações'].map(
                (label) => (
                  <th key={label} class="px-4 py-2.5 font-medium last:text-right">
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody id={prefix + 'TableBody'} class="divide-y divide-pz-line">
            <TeamRows kind={kind} people={people} onAction={onAction} />
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EditMember({
  member,
  workspaces,
  onClose,
  onEdit,
  busy,
}: {
  member: TeamMemberSummary;
  workspaces: Workspace[];
  onClose: Props['onClose'];
  onEdit: Props['onEdit'];
  busy: boolean;
}) {
  const [access, setAccess] = useState<Access>({
    role: member.role,
    all_workspaces: member.all_workspaces,
    workspace_ids: member.workspace_ids,
  });
  return (
    <div
      id="teamEditMemberModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="teamEditMemberTitle"
      class="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div class={cx(pz.dialogCard, 'max-w-lg')}>
        <div class={pz.dialogHead}>
          <div>
            <h3 id="teamEditMemberTitle" class={pz.dialogTitle}>
              Editar acesso do membro
            </h3>
            <p id="teamEditMemberSubtitle" class={pz.hint}>
              {member.name} · {member.email}
            </p>
          </div>
          <Button data-close-team-edit-modal aria-label="Fechar" onClick={onClose}>
            ×
          </Button>
        </div>
        <form
          id="teamEditMemberForm"
          class={pz.dialogBody}
          onSubmit={(e) => {
            e.preventDefault();
            onEdit(member.id, access);
          }}
        >
          <input type="hidden" id="teamEditMemberId" value={member.id} />
          <AccessFields edit access={access} workspaces={workspaces} onChange={setAccess} />
          <div class={pz.dialogFoot}>
            <Button data-close-team-edit-modal onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" id="btnSaveTeamMemberEdit" disabled={busy}>
              Salvar alterações
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function TeamScreen(p: Props) {
  const initialIds =
    p.preselectedWorkspaceId && p.workspaces.some((w) => w.id === p.preselectedWorkspaceId)
      ? [p.preselectedWorkspaceId]
      : [];
  const [draft, setDraft] = useState<InviteDraft>({
    ...defaultAccess,
    workspace_ids: initialIds,
    name: '',
    email: '',
  });
  useEffect(() => {
    if (
      p.preselectedWorkspaceId &&
      p.workspaces.some((w) => w.id === p.preselectedWorkspaceId) &&
      !draft.all_workspaces &&
      draft.workspace_ids.length === 0 &&
      !draft.name &&
      !draft.email
    ) {
      setDraft((current) => ({ ...current, workspace_ids: [p.preselectedWorkspaceId!] }));
    }
  }, [p.preselectedWorkspaceId, p.workspaces]);
  useEffect(() => {
    p.onInviteDirty?.(Boolean(draft.name.trim() || draft.email.trim()));
  }, [draft.name, draft.email]);
  const submitInvite = async () => {
    if (await p.onInvite(draft))
      setDraft({ ...defaultAccess, workspace_ids: initialIds, name: '', email: '' });
  };
  return (
    <>
      <section id="teamPortalCard" class={cx(pz.panel, 'flex flex-col gap-5 p-5')}>
        <div class="border-b border-pz-line pb-3">
          <h3 class={pz.dialogTitle}>Portal da equipe</h3>
          <p class={pz.hint}>
            Defina o nome da equipe e o endereço exclusivo onde seus atendentes e gestores farão
            login.
          </p>
        </div>
        <form
          id="teamPortalForm"
          class="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            p.onPortal();
          }}
        >
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <InputField
              label="Nome da equipe *"
              id="teamNameInput"
              required
              minLength={2}
              maxLength={80}
              placeholder="Ex: Equipe Viva"
              value={p.name}
              onInput={(e) => p.onName(e.currentTarget.value)}
            />
            <div class={pz.field}>
              <label for="teamSlugInput">Endereço do portal *</label>
              <div class="flex items-center overflow-hidden rounded-lg border border-pz-control">
                <input
                  id="teamSlugInput"
                  required
                  minLength={3}
                  maxLength={40}
                  pattern="[a-z0-9-]+"
                  placeholder="equipe-viva"
                  autoComplete="off"
                  spellcheck={false}
                  class={pz.control}
                  value={p.slug}
                  onInput={(e) => p.onSlug(e.currentTarget.value)}
                />
                <span id="teamDomainSuffix" class="px-3 text-sm text-pz-muted">
                  {p.suffix}
                </span>
              </div>
              <p
                id="teamSlugStatus"
                role="status"
                aria-live="polite"
                class={cx(
                  'm-0 text-[13px]',
                  p.tone === 'ok'
                    ? 'text-pz-success'
                    : p.tone === 'error'
                      ? 'text-pz-danger'
                      : 'text-pz-muted',
                )}
              >
                {p.status}
              </p>
            </div>
          </div>
          <div>
            <Button id="btnSaveTeamPortal" type="submit" disabled={p.busy.portal} variant="primary">
              <span id="btnSaveTeamPortalText">
                {p.active ? 'Salvar alterações' : 'Criar portal da equipe'}
              </span>
            </Button>
          </div>
        </form>
        <div
          id="teamPortalLinkBar"
          class={cx(
            'flex flex-wrap items-center gap-3 rounded-lg bg-pz-soft p-3.5',
            !p.active && 'hidden',
          )}
        >
          <div class="min-w-0 flex-1">
            <p class={pz.hint}>Endereço de acesso da equipe</p>
            <p id="teamPortalUrlText" class="m-0 truncate font-semibold">
              {p.url}
            </p>
          </div>
          <Button
            id="btnCopyTeamPortalUrl"
            onClick={() => p.onCopy(p.url, 'Link do portal copiado!')}
          >
            Copiar link
          </Button>
          <a
            id="teamPortalOpenLink"
            href={p.url || '#'}
            target="_blank"
            rel="noopener noreferrer"
            class={pz.secondary}
          >
            Abrir
          </a>
        </div>
      </section>
      <section id="teamInviteCard" class={cx(pz.panel, 'flex flex-col gap-5 p-5')}>
        <div class="border-b border-pz-line pb-3">
          <h3 class={pz.dialogTitle}>Convidar membro</h3>
          <p class={pz.hint}>
            Enviaremos um link de convite por e-mail para o convidado criar sua senha e acessar
            apenas o que você liberar.
          </p>
        </div>
        <div
          id="teamInviteLockNotice"
          class={cx('rounded-lg bg-pz-soft p-3.5 text-sm', p.active && 'hidden')}
        >
          Configure e salve o <strong>Portal da equipe</strong> acima para começar a enviar
          convites.
        </div>
        <form
          id="teamInviteForm"
          class={cx('flex flex-col gap-5', !p.active && 'hidden')}
          onSubmit={(e) => {
            e.preventDefault();
            void submitInvite();
          }}
        >
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <InputField
              id="teamInviteName"
              label="Nome *"
              required
              minLength={2}
              maxLength={80}
              placeholder="Ex: Marina Costa"
              value={draft.name}
              onInput={(e) => {
                const name = e.currentTarget.value;
                setDraft((current) => ({ ...current, name }));
              }}
            />
            <InputField
              id="teamInviteEmail"
              label="E-mail *"
              type="email"
              required
              placeholder="marina@empresa.com"
              value={draft.email}
              onInput={(e) => {
                const email = e.currentTarget.value;
                setDraft((current) => ({ ...current, email }));
              }}
            />
          </div>
          <AccessFields
            access={draft}
            workspaces={p.workspaces}
            onChange={(access) => setDraft((current) => ({ ...current, ...access }))}
          />
          <div>
            <Button id="btnSendTeamInvite" type="submit" variant="primary" disabled={p.busy.invite}>
              Enviar convite
            </Button>
          </div>
        </form>
        <div
          id="teamInviteLinkBanner"
          role="status"
          aria-live="polite"
          class={cx('rounded-lg bg-pz-soft p-3.5', !p.invite && 'hidden')}
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p id="teamInviteLinkMessage" class="m-0 font-semibold">
              {p.invite?.message}
            </p>
            <Button
              id="btnCopyLastInviteLink"
              onClick={() => p.invite && p.onCopy(p.invite.url, 'Link do convite copiado!')}
            >
              Copiar link do convite
            </Button>
          </div>
          <p id="teamInviteLinkValue" class="break-all text-xs text-pz-muted">
            {p.invite?.url}
          </p>
        </div>
      </section>
      <section id="teamDirectoryCard" class={cx(pz.panel, 'flex flex-col gap-6 p-5')}>
        <Directory kind="member" people={p.members} onAction={p.onAction} />
        <Directory kind="invite" people={p.invites} onAction={p.onAction} />
      </section>
      {p.editing && (
        <EditMember
          key={p.editing.id}
          member={p.editing}
          workspaces={p.workspaces}
          onClose={p.onClose}
          onEdit={p.onEdit}
          busy={p.busy.member}
        />
      )}
    </>
  );
}
