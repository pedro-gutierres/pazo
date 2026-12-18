import type { HomeStep, WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import { Button, ChatBubble, cx } from '../components';
import { homePieces, stepCopy } from './home-copy';

// Enquanto a IA ainda não atende: os passos que faltam e um exemplo de conversa do nicho.

export type HomeOpenTarget = {
  itemId?: string;
  section?: string;
  field?: string;
  createCatalogItem?: boolean;
  prefillOffer?: {
    suggestionKey: string;
    name: string;
    category?: string;
    duration?: string;
    returnAfterDays?: number;
  };
};

export type HomeSetupActions = {
  onOpen: (tab: string, target?: HomeOpenTarget) => void;
  onRebuild: () => void;
};

/** Sugestões do nicho para o primeiro item, no passo das ofertas. */
function SuggestedOffers({
  home,
  tab,
  onOpen,
}: {
  home: WorkspaceHome;
  tab: string;
  onOpen: HomeSetupActions['onOpen'];
}) {
  if (!home.suggested_offers.length) return null;
  return (
    <div id="homeSuggestedOffers" class="flex flex-col gap-2.5 pb-4">
      <p class="m-0 text-[13px] text-pz-muted">Comece por um destes e coloque o seu preço:</p>
      <div class="flex flex-wrap gap-2">
        {home.suggested_offers.map((offer) => (
          <Button
            key={offer.key}
            data-home-suggestion={offer.key}
            onClick={() =>
              onOpen(tab, {
                prefillOffer: {
                  suggestionKey: offer.key,
                  name: offer.name,
                  category: offer.category,
                  duration: offer.duration,
                  returnAfterDays: offer.return_after_days,
                },
              })
            }
          >
            {offer.name}
          </Button>
        ))}
        <Button
          id="homeCreateOtherOffer"
          variant="ghost"
          onClick={() => onOpen(tab, { createCatalogItem: true })}
        >
          Cadastrar outro
        </Button>
      </div>
    </div>
  );
}

export function SetupPanel({ home, actions }: { home: WorkspaceHome; actions: HomeSetupActions }) {
  const required = home.journey.filter((step) => !step.optional);
  const missing = required.filter((step) => !step.done).length;
  const next = required.find((step) => !step.done);
  const { example } = homePieces(home);
  const open = (step: HomeStep) =>
    actions.onOpen(step.tab, {
      itemId: step.itemId,
      section: step.section,
      field: step.field,
    });
  return (
    <div class="flex flex-col gap-5" data-home-setup>
      <div class="grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <section
          aria-labelledby="homeSetupTitle"
          class="flex flex-col gap-5 rounded-2xl border border-pz-line bg-pz-panel p-5 md:p-6"
        >
          <div>
            <h2
              id="homeSetupTitle"
              class="m-0 text-balance text-[25px] font-semibold leading-[1.12] tracking-[-0.02em] text-pz-ink md:text-[30px]"
            >
              {missing === 1 ? 'Falta 1 passo' : `Faltam ${missing} passos`} para a IA atender
            </h2>
            <div aria-hidden="true" class="mt-4 flex gap-1">
              {required.map((step, index) => (
                <span
                  key={step.id}
                  class={cx(
                    'h-1.5 flex-1 rounded-[3px]',
                    index < required.length - missing ? 'bg-pz-ink' : 'bg-pz-control',
                  )}
                />
              ))}
            </div>
          </div>
          <ol class="m-0 flex list-none flex-col p-0">
            {home.journey
              .filter((step) => !step.done)
              .map((step) => {
                const copy = stepCopy(step, home);
                const current = step === next;
                return (
                  <li
                    key={step.id}
                    data-home-step={step.id}
                    aria-current={current ? 'step' : undefined}
                    class="border-t border-pz-line first:border-t-0"
                  >
                    <div
                      class={cx(
                        'flex flex-wrap items-center justify-between gap-3.5',
                        current ? 'py-4' : 'py-3',
                      )}
                    >
                      <span
                        class={
                          current
                            ? 'text-lg font-semibold text-pz-ink'
                            : 'text-[15px] text-pz-muted'
                        }
                      >
                        {copy.title}
                      </span>
                      {(current || step.optional) && (
                        <Button
                          variant={current ? 'primary' : 'secondary'}
                          data-home-open={step.tab}
                          data-home-item-id={step.itemId}
                          onClick={() => open(step)}
                        >
                          {copy.action}
                        </Button>
                      )}
                    </div>
                    {current && step.id === 'offers' && (
                      <SuggestedOffers home={home} tab={step.tab} onOpen={actions.onOpen} />
                    )}
                  </li>
                );
              })}
          </ol>
        </section>
        <section
          aria-labelledby="homeExampleTitle"
          data-home-example
          class="flex flex-col gap-4 rounded-2xl border border-pz-line bg-pz-panel p-5 md:p-6"
        >
          <h2 id="homeExampleTitle" class="m-0 text-[15px] font-semibold text-pz-ink">
            Um exemplo de conversa
          </h2>
          <ChatBubble author="customer" time="">
            {example.customer}
          </ChatBubble>
          <ChatBubble author="ai" time="">
            {example.ai}
          </ChatBubble>
        </section>
      </div>
      {home.can_rebuild && (
        <button
          type="button"
          id="btnHomeRebuild"
          class="self-start border-0 bg-transparent p-0 text-[13px] text-pz-muted underline hover:text-pz-ink"
          onClick={actions.onRebuild}
        >
          Não era bem isso? Conte de novo
        </button>
      )}
    </div>
  );
}
