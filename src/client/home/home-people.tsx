import type { HomePerson, WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import { Button, ButtonLink } from '../components';
import { callLink, peopleTitle, personDetail } from './home-copy';

// Quem vale chamar: a oportunidade do nicho, com a mensagem pronta para o dono revisar e mandar.

/** Quantas pessoas aparecem antes de "Ver mais". */
const SHOWN = 3;

export type HomePeopleActions = {
  onCall: (person: HomePerson) => void;
  onOpenPerson: (person: HomePerson) => void;
  onShowPeople: () => void;
};

export function PeoplePanel({
  opportunity,
  called,
  showAll,
  actions,
}: {
  opportunity: NonNullable<WorkspaceHome['opportunity']>;
  /** Quem já foi chamado neste aparelho. */
  called: readonly string[];
  showAll: boolean;
  actions: HomePeopleActions;
}) {
  const { kind } = opportunity;
  const people = opportunity.people.filter((person) => !called.includes(person.id));
  if (!people.length) return null;
  const total = opportunity.total - (opportunity.people.length - people.length);
  const shown = showAll ? people : people.slice(0, SHOWN);
  return (
    <section
      aria-labelledby="homePeopleTitle"
      data-home-people={kind}
      class="flex min-w-0 flex-col gap-4 rounded-2xl border border-pz-line bg-pz-panel p-5 md:p-6"
    >
      <div class="flex items-center justify-between gap-3">
        <h2 id="homePeopleTitle" class="m-0 text-[15px] font-semibold text-pz-ink">
          {peopleTitle(kind, total)}
        </h2>
        {shown.length < people.length && (
          <Button
            variant="ghost"
            class="-my-2.5 -mr-4 shrink-0"
            data-home-people-all
            onClick={actions.onShowPeople}
          >
            Ver mais
          </Button>
        )}
      </div>
      <ul class="m-0 grid list-none grid-cols-1 gap-x-12 gap-y-4 p-0 md:grid-cols-3">
        {shown.map((person) => {
          const link = callLink(kind, person);
          const label = `${link ? 'Chamar' : 'Abrir conversa'}: ${person.name || 'Cliente'}`;
          return (
            <li
              key={person.id}
              data-home-person={person.id}
              class="flex min-w-0 items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <strong class="block truncate text-[15px] font-medium leading-snug text-pz-ink">
                  {person.name || 'Cliente'}
                </strong>
                <span class="block pt-0.5 text-[13px] leading-snug text-pz-muted">
                  {personDetail(kind, person)}
                </span>
              </div>
              {link ? (
                <ButtonLink
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="shrink-0"
                  aria-label={label}
                  onClick={() => actions.onCall(person)}
                >
                  Chamar
                </ButtonLink>
              ) : person.conversation ? (
                <Button
                  class="shrink-0"
                  aria-label={label}
                  onClick={() => actions.onOpenPerson(person)}
                >
                  Abrir
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
