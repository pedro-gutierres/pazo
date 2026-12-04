import type { ComponentChildren } from 'preact';
import type { SupportedChannel } from '../../channels/core/channels';
import { Badge, Card, InstagramIcon, WhatsAppIcon } from '../components';

export type KnowledgeFact = { label: string; value: string };
export type KnowledgeOffer = { name: string; note?: string; guidance?: string };
export type KnowledgeOffers =
  | { kind: 'note'; text: string }
  | { kind: 'fact'; fact: KnowledgeFact }
  | { kind: 'ranked'; items: KnowledgeOffer[] };
export type KnowledgeChannel = { channel: SupportedChannel; name: string; allowed: boolean };
export type KnowledgeState = {
  offers: KnowledgeOffers;
  behavior: KnowledgeFact[];
  channels: KnowledgeChannel[];
};

function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <Card>
      <h3 class="m-0 text-base font-semibold text-pz-ink">{title}</h3>
      {children}
    </Card>
  );
}

function Note({ children }: { children: ComponentChildren }) {
  return <p class="m-0 text-sm text-pz-muted">{children}</p>;
}

function Fact({ fact }: { fact: KnowledgeFact }) {
  return (
    <span class="text-sm leading-relaxed text-pz-ink">
      <strong class="font-semibold">{`${fact.label}:`}</strong> {fact.value}
    </span>
  );
}

function Offers({ offers }: { offers: KnowledgeOffers }) {
  if (offers.kind === 'note') return <Note>{offers.text}</Note>;
  if (offers.kind === 'fact') return <Fact fact={offers.fact} />;
  return (
    <ol class="m-0 flex list-none flex-col gap-2 p-0">
      {offers.items.map((item, index) => (
        <li
          key={item.name + index}
          class="flex items-start gap-3 rounded-lg bg-pz-soft px-3 py-2.5"
        >
          <span class="text-sm font-semibold tabular-nums text-pz-accent">{`${index + 1}º`}</span>
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="flex flex-wrap items-center gap-2">
              <strong class="text-sm font-semibold text-pz-ink">{item.name}</strong>
              {item.note && <Badge tone="success">{item.note}</Badge>}
            </span>
            {item.guidance && (
              <span class="text-[13px] text-pz-muted">{`Quando oferecer: ${item.guidance}`}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Resumo, em linguagem simples, do que a IA vai usar desta regra. */
export function RuleKnowledgePanel({ state }: { state: KnowledgeState }) {
  return (
    <div class="flex flex-col gap-4">
      <Section title="O que esta regra oferece">
        <Offers offers={state.offers} />
      </Section>
      <Section title="Como a IA se comporta">
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          {state.behavior.map((fact) => (
            <li key={fact.label}>
              <Fact fact={fact} />
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Itens do catálogo fora desta regra">
        {state.channels.length ? (
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            {state.channels.map((item) => (
              <li key={item.channel} class="flex items-start gap-2.5">
                <span
                  class={
                    item.channel === 'whatsapp'
                      ? 'mt-0.5 text-pz-whatsapp'
                      : 'mt-0.5 text-pz-instagram'
                  }
                >
                  {item.channel === 'whatsapp' ? (
                    <WhatsAppIcon size={16} />
                  ) : (
                    <InstagramIcon size={16} />
                  )}
                </span>
                <Fact
                  fact={{
                    label: item.name,
                    value: item.allowed
                      ? 'pode vender e agendar itens do catálogo fora desta regra.'
                      : 'só responde dúvidas — não vende, não envia link e não agenda itens fora desta regra.',
                  }}
                />
              </li>
            ))}
          </ul>
        ) : (
          <Note>
            Esta regra ainda não está ligada a nenhum canal. Escolha a regra de cada canal em
            Ativação.
          </Note>
        )}
      </Section>
    </div>
  );
}
