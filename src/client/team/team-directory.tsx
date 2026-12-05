import { Badge, cx } from '../components';
import type { TeamRole } from '../../shared/types';

export type TeamPerson = {
  id: string;
  name: string;
  email: string;
  role: TeamRole;
  /** Workspaces liberados, já resumidos em texto. */
  workspaces: string;
  expired?: boolean;
};

const action =
  'inline-flex min-h-8 items-center rounded-lg px-2.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const secondary = cx(action, 'border border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft');
const danger = cx(action, 'text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger');

function RoleBadge({ role }: { role: TeamRole }) {
  return (
    <Badge tone={role === 'admin' ? 'ai' : 'neutral'}>
      {role === 'admin' ? 'Gestor' : 'Atendente'}
    </Badge>
  );
}

export type DirectoryAction = 'edit-member' | 'revoke-member' | 'resend-invite' | 'cancel-invite';
type Rows = {
  people: TeamPerson[];
  kind: 'member' | 'invite';
  onAction?: (action: DirectoryAction, id: string) => void;
};

/** Linhas das tabelas de membros e de convites. Os cliques chegam pelo `data-team-action`. */
export function TeamRows({ people, kind, onAction }: Rows) {
  if (!people.length)
    return (
      <tr>
        <td colSpan={4} class="p-6 text-center text-[13px] text-pz-muted">
          {kind === 'member' ? 'Nenhum membro ativo na equipe ainda.' : 'Nenhum convite pendente.'}
        </td>
      </tr>
    );
  const [first, second] =
    kind === 'member'
      ? (['edit-member', 'revoke-member'] as const)
      : (['resend-invite', 'cancel-invite'] as const);
  const data = (person: TeamPerson) =>
    kind === 'member' ? { 'data-member-id': person.id } : { 'data-invite-id': person.id };
  return (
    <>
      {people.map((person) => (
        <tr key={person.id} class="align-top hover:bg-pz-soft/60">
          <td class="px-4 py-3">
            <div class="flex items-center gap-2 font-semibold text-pz-ink">
              <span>{person.name || '—'}</span>
              {person.expired && <Badge tone="attention">Expirado</Badge>}
            </div>
            <div class="text-[12px] text-pz-muted">{person.email}</div>
          </td>
          <td class="px-4 py-3">
            <RoleBadge role={person.role} />
          </td>
          <td class="px-4 py-3 text-pz-muted">{person.workspaces}</td>
          <td class="whitespace-nowrap px-4 py-3 text-right">
            <span class="inline-flex items-center gap-1.5">
              <button
                type="button"
                class={secondary}
                onClick={() => onAction?.(first, person.id)}
                data-team-action={first}
                {...data(person)}
              >
                {kind === 'member' ? 'Editar' : 'Reenviar'}
              </button>
              <button
                type="button"
                class={danger}
                onClick={() => onAction?.(second, person.id)}
                data-team-action={second}
                {...data(person)}
              >
                {kind === 'member' ? 'Revogar' : 'Cancelar'}
              </button>
            </span>
          </td>
        </tr>
      ))}
    </>
  );
}

/** Caixas dos workspaces liberados, usadas no convite e na edição de um membro. */
export function WorkspaceChecks({
  workspaces,
  name,
  selected,
  onChange,
}: {
  workspaces: { id: string; name: string }[];
  name: string;
  selected: string[];
  onChange?: (ids: string[]) => void;
}) {
  if (!workspaces.length)
    return (
      <p class="col-span-full m-0 text-[13px] text-pz-muted">
        Nenhum negócio ativo cadastrado ainda.
      </p>
    );
  return (
    <>
      {workspaces.map((workspace) => (
        <label
          key={workspace.id}
          class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-sm text-pz-ink hover:bg-pz-soft has-[:checked]:border-pz-primary"
        >
          <input
            type="checkbox"
            name={name}
            value={workspace.id}
            checked={selected.includes(workspace.id)}
            onChange={(e) =>
              onChange?.(
                e.currentTarget.checked
                  ? [...selected, workspace.id]
                  : selected.filter((id) => id !== workspace.id),
              )
            }
            class="h-4 w-4 shrink-0 accent-pz-primary"
          />
          <span class="truncate">{workspace.name}</span>
        </label>
      ))}
    </>
  );
}
