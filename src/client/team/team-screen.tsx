import { normalizeSearchText } from '../../shared/dashboard-navigation';
import { TEAM_ROLE_LABELS } from '../../shared/team-roles';
import { Avatar, Button, cx } from '../components';
import { AddRow, listClass, RowMenu, rowClass } from '../components/row-list';
import { AccessDialog, AddressDialog, InviteDialog } from './team-dialogs';
import type { TeamActions, TeamPerson, TeamState } from './team-view';

/** Nomes que aparecem mais de uma vez: neles, o e-mail diz quem é quem. */
function repeatedNames(people: TeamPerson[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { name } of people) {
    const key = normalizeSearchText(name);
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return repeated;
}

function PersonRow({
  person,
  showEmail,
  onPerson,
}: {
  person: TeamPerson;
  showEmail: boolean;
  onPerson: TeamActions['onPerson'];
}) {
  const invited = person.kind === 'invite';
  const name = person.name || person.email;
  const item = (label: string, action: Parameters<TeamActions['onPerson']>[0]) => ({
    label,
    data: { 'data-team-action': action } as const,
    onSelect: () => onPerson(action, person.id),
  });
  return (
    <li class={rowClass} data-team-person={person.id}>
      <span aria-hidden="true" class="flex">
        <Avatar name={name} tone="panel" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-0.5 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="m-0 truncate text-[15px] font-semibold text-pz-ink">{name}</h2>
          {showEmail && person.name && (
            <span class="truncate text-[13px] text-pz-muted">{person.email}</span>
          )}
          <span class="text-[13px] text-pz-muted">
            {person.workspaces}
            {invited && (
              <>
                {' · '}
                <span class={cx(person.expired && 'font-medium text-pz-danger')}>
                  {person.expired ? 'Convite venceu' : 'Convite enviado'}
                </span>
              </>
            )}
          </span>
        </div>
        <span class="shrink-0 text-[13px] text-pz-ink">{TEAM_ROLE_LABELS[person.role]}</span>
      </div>
      <RowMenu
        id={'person-menu-' + person.id}
        label={`Opções de ${name}`}
        trigger={{ 'data-team-menu': person.id }}
        items={
          invited
            ? [item('Reenviar', 'resend'), item('Cancelar convite', 'cancel')]
            : [item('Mudar acesso', 'edit'), item('Remover', 'remove')]
        }
      />
    </li>
  );
}

const textButton =
  'rounded font-medium text-pz-ink underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

/** Pessoas e acessos: quem entra no Pazo, numa lista só, com "Convidar pessoa" junto. */
export function TeamScreen({ state, actions }: { state: TeamState; actions: TeamActions }) {
  const { people, businesses, address } = state;
  const repeated = repeatedNames(people);
  const canInvite = businesses.length > 0;
  return (
    <div class="mx-auto flex w-full max-w-xl flex-col gap-5">
      {!canInvite && (
        <section
          id="teamNeedsBusiness"
          class="flex flex-col items-start gap-4 rounded-xl border border-pz-line bg-pz-panel p-6"
        >
          <h2 class="m-0 text-base font-semibold text-pz-ink">
            Crie um negócio primeiro. Depois, convide quem vai entrar nele.
          </h2>
          <Button id="btnTeamCreateBusiness" variant="primary" onClick={actions.onCreateBusiness}>
            Criar negócio
          </Button>
        </section>
      )}
      {(canInvite || people.length > 0) && (
        <ul id="teamPeople" aria-label="Pessoas e acessos" class={listClass}>
          {people.map((person) => (
            <PersonRow
              key={person.kind + person.id}
              person={person}
              showEmail={repeated.has(normalizeSearchText(person.name))}
              onPerson={actions.onPerson}
            />
          ))}
          {canInvite && (
            <AddRow id="btnInvitePerson" label="Convidar pessoa" onClick={actions.onInvite} />
          )}
        </ul>
      )}
      {address && (
        <p
          id="teamAddress"
          class="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-5 text-[13px] text-pz-muted"
        >
          <span>
            A equipe entra por <span class="break-all text-pz-ink">{address}</span>
          </span>
          <button
            type="button"
            id="btnCopyTeamAddress"
            class={textButton}
            onClick={actions.onAddressCopy}
          >
            Copiar
          </button>
          <button
            type="button"
            id="btnChangeTeamAddress"
            class={textButton}
            onClick={actions.onAddressOpen}
          >
            Trocar
          </button>
        </p>
      )}
      <InviteDialog dialog={state.invite} businesses={businesses} actions={actions} />
      <AccessDialog dialog={state.editing} businesses={businesses} actions={actions} />
      <AddressDialog dialog={state.changingAddress} suffix={state.suffix} actions={actions} />
    </div>
  );
}
