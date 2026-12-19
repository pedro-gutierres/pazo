import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { SetupOffer } from '../../app/workspace/workspace-setup-contract';
import type { NicheQuestion } from '../../shared/niche-packs';
import { leadQuestionOptions, type SetupStep } from '../../shared/setup-steps';
import { cx, SelectControl } from '../components';
import {
  adoptedOffer,
  hourLabel,
  offerForm,
  type SetupContext,
  type SetupDraft,
  stepQuestions,
  WEEK,
} from './setup-draft';

// Os campos de cada passo. Tudo sai do rascunho e volta por `onDraft`.

export type FieldProps = {
  step: SetupStep;
  draft: SetupDraft;
  context: SetupContext;
  onDraft: (change: Partial<SetupDraft>) => void;
};

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const inputClass =
  'h-11 w-full min-w-0 rounded-[10px] border border-transparent bg-pz-soft px-3.5 font-pz text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-ink focus:outline-none';
const rowInputClass = cx(inputClass, '!bg-pz-panel');

/** Abre e fecha uma pergunta que depende de outra. */
export function Reveal({ open, children }: { open: boolean; children: ComponentChildren }) {
  return (
    <div
      inert={!open}
      class={cx(
        'grid transition-[grid-template-rows,opacity,margin] duration-300 ease-out',
        open ? 'grid-rows-[1fr] opacity-100' : '-mt-7 grid-rows-[0fr] opacity-0',
      )}
    >
      <div class="-m-1 min-h-0 overflow-hidden p-1">{children}</div>
    </div>
  );
}

function Ask({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <fieldset class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend class="m-0 mb-3 p-0 text-[17px] font-semibold leading-snug text-pz-ink">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

const Chips = ({ children }: { children: ComponentChildren }) => (
  <div class="flex flex-wrap gap-2">{children}</div>
);

function Chip({
  pressed,
  onClick,
  children,
  ...data
}: {
  pressed: boolean;
  onClick: () => void;
  children: ComponentChildren;
} & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      class={cx(
        'min-h-[42px] rounded-full border-0 px-4 text-[15px] transition-colors duration-200',
        focusRing,
        pressed ? 'bg-pz-ink text-pz-on-primary' : 'bg-pz-soft text-pz-ink hover:bg-pz-line',
      )}
      {...data}
    >
      {children}
    </button>
  );
}

/** O que não está nas sugestões. */
const AddChip = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    data-setup-add
    onClick={onClick}
    class={cx(
      'min-h-[42px] rounded-full border-0 bg-transparent px-4 text-[15px] text-pz-muted hover:text-pz-ink',
      focusRing,
    )}
  >
    {label}
  </button>
);

function Text({
  label,
  value,
  onInput,
  placeholder,
  name,
  focus,
  money,
  inRow,
  maxLength = 300,
  class: className,
}: {
  label: string;
  value: string;
  onInput: (value: string) => void;
  placeholder?: string;
  name: string;
  /** Já começa com o cursor: o dono acabou de pedir esta linha. */
  focus?: boolean;
  money?: boolean;
  inRow?: boolean;
  maxLength?: number;
  class?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (focus) input.current?.focus();
  }, []);
  return (
    <input
      ref={input}
      type="text"
      name={name}
      aria-label={label}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      inputMode={money ? 'decimal' : undefined}
      autocomplete="off"
      class={cx(inRow ? rowInputClass : inputClass, className)}
      onInput={(event) => onInput(event.currentTarget.value)}
    />
  );
}

const Row = ({ children }: { children: ComponentChildren }) => (
  <li class="pz-setup-row flex flex-col gap-2 rounded-[14px] bg-pz-soft p-2 pl-4">{children}</li>
);

const RemoveButton = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button
    type="button"
    data-setup-remove
    aria-label={`Tirar ${name}`}
    onClick={onClick}
    class={cx(
      'grid h-11 w-9 shrink-0 place-items-center rounded-[10px] border-0 bg-transparent text-pz-muted hover:text-pz-ink',
      focusRing,
    )}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true" class="h-4 w-4">
      <path
        d="M4 4l8 8M12 4l-8 8"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
      />
    </svg>
  </button>
);

const UNPRICED = { free: 'Gratuito', options: 'Pelas opções' } as const;

function OfferRow({
  offer,
  form,
  focus,
  onChange,
  onRemove,
}: {
  offer: SetupOffer;
  form: ReturnType<typeof offerForm>;
  focus: boolean;
  onChange: (change: Partial<SetupOffer>) => void;
  onRemove: () => void;
}) {
  const custom = !offer.id && !offer.key;
  const label = offer.name.trim() || 'este item';
  const noPrice =
    form === 'service' ? 'A combinar' : form === 'quote_service' ? 'Sob orçamento' : 'Preço';
  return (
    <Row>
      <div class="flex items-center gap-2">
        {custom ? (
          <Text
            inRow
            focus={focus}
            name="offer-name"
            label="Nome"
            placeholder="Nome"
            maxLength={120}
            value={offer.name}
            onInput={(name) => onChange({ name })}
            class="-ml-2 flex-1"
          />
        ) : (
          <span class="min-w-0 flex-1 text-[15px] font-medium text-pz-ink">{offer.name}</span>
        )}
        {(offer.from || form === 'quote_service') && offer.price.trim() && (
          <span class="text-[13px] text-pz-muted max-sm:hidden">a partir de</span>
        )}
        <div
          class={cx('shrink-0', form === 'quote_service' ? 'w-[148px]' : 'w-[118px] sm:w-[132px]')}
        >
          <Text
            inRow
            money
            name="offer-price"
            label={`Preço de ${label}`}
            placeholder={offer.unpriced ? UNPRICED[offer.unpriced] : noPrice}
            maxLength={14}
            value={offer.price}
            onInput={(price) => onChange({ price })}
          />
        </div>
        <RemoveButton name={label} onClick={onRemove} />
      </div>
      {form === 'product' && (
        <div class="flex flex-col gap-2 pr-11 max-sm:pr-2">
          <Text
            inRow
            name="offer-note"
            label={`O que é ${label}`}
            placeholder="O que é, em uma frase"
            maxLength={1000}
            value={offer.note ?? ''}
            onInput={(note) => onChange({ note })}
            class="-ml-2"
          />
          <Text
            inRow
            name="offer-link"
            label={`Link de compra de ${label}`}
            placeholder="Link de compra (https://…)"
            maxLength={2048}
            value={offer.link ?? ''}
            onInput={(link) => onChange({ link })}
            class="-ml-2"
          />
          <div class="-ml-2 flex gap-2 pb-1">
            {(
              [
                [true, 'Digital'],
                [false, 'Físico'],
              ] as const
            ).map(([digital, text]) => (
              <button
                key={text}
                type="button"
                aria-pressed={Boolean(offer.digital) === digital}
                onClick={() => onChange({ digital })}
                class={cx(
                  'min-h-9 rounded-full border-0 px-3.5 text-sm transition-colors duration-200',
                  focusRing,
                  Boolean(offer.digital) === digital
                    ? 'bg-pz-ink text-pz-on-primary'
                    : 'bg-pz-panel text-pz-ink',
                )}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      )}
    </Row>
  );
}

/** Linhas que o dono acabou de pedir começam com o cursor; as que já existiam, não. */
function useAdded() {
  const [added, setAdded] = useState(false);
  return { added, add: () => setAdded(true) };
}

export function OfferFields({ step, draft, context, onDraft }: FieldProps) {
  const form = offerForm(context.home);
  const { added, add } = useAdded();
  const set = (offers: SetupOffer[]) => onDraft({ offers });
  const { suggestions } = context.setup;
  const digital = suggestions[0]?.digital ?? true;
  return (
    <>
      <Chips>
        {suggestions.map((suggestion) => {
          const adopted = adoptedOffer(draft, suggestion);
          return (
            <Chip
              key={suggestion.key}
              data-setup-suggestion={suggestion.key!}
              pressed={Boolean(adopted)}
              onClick={() =>
                set(
                  adopted
                    ? draft.offers.filter((offer) => offer !== adopted)
                    : [...draft.offers, { ...suggestion }],
                )
              }
            >
              {suggestion.name}
            </Chip>
          );
        })}
        <AddChip
          label={step.other ?? 'Outro'}
          onClick={() => {
            add();
            set([
              ...draft.offers,
              { name: '', price: '', ...(form === 'product' ? { digital } : {}) },
            ]);
          }}
        />
      </Chips>
      {draft.offers.length > 0 && (
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          {draft.offers.map((offer, index) => (
            <OfferRow
              key={offer.id ?? offer.key ?? index}
              offer={offer}
              form={form}
              focus={added}
              onChange={(change) =>
                set(
                  draft.offers.map((entry) => (entry === offer ? { ...entry, ...change } : entry)),
                )
              }
              onRemove={() => set(draft.offers.filter((entry) => entry !== offer))}
            />
          ))}
        </ul>
      )}
      {form === 'product' && (
        <Reveal open={draft.offers.some((offer) => offer.digital)}>
          <Ask title="Depois de pagar, como a pessoa recebe?">
            <Text
              name="fulfillment"
              label="Depois de pagar, como a pessoa recebe?"
              placeholder="Ex.: o acesso chega por e-mail na hora"
              maxLength={600}
              value={draft.fulfillment}
              onInput={(fulfillment) => onDraft({ fulfillment })}
            />
          </Ask>
        </Reveal>
      )}
    </>
  );
}

const HALF_HOURS = Array.from(
  { length: 48 },
  (_, index) => `${String(index >> 1).padStart(2, '0')}:${index % 2 ? '30' : '00'}`,
);

function TimeSelect({
  label,
  value,
  closing,
  onChange,
}: {
  label: string;
  value: string;
  closing?: boolean;
  onChange: (value: string) => void;
}) {
  const times = [...new Set([...HALF_HOURS, ...(closing ? ['23:59'] : []), value])].sort();
  return (
    <div class={closing ? 'w-[132px]' : 'w-[104px]'}>
      <SelectControl
        aria-label={label}
        value={value}
        options={times.map((time) => ({ value: time, label: hourLabel(time) }))}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </div>
  );
}

function Hours({
  title,
  draft,
  onDraft,
}: Pick<FieldProps, 'draft' | 'onDraft'> & { title: string }) {
  const { hours } = draft;
  return (
    <Ask title={title}>
      <Chips>
        {WEEK.map(({ day, label }) => {
          const on = hours.days.includes(day);
          return (
            <Chip
              key={day}
              data-setup-day={String(day)}
              pressed={on}
              onClick={() =>
                onDraft({
                  hours: {
                    ...hours,
                    days: on
                      ? hours.days.filter((entry) => entry !== day)
                      : [...hours.days, day].sort((a, b) => a - b),
                  },
                })
              }
            >
              {label}
            </Chip>
          );
        })}
      </Chips>
      <div class="flex flex-wrap items-center gap-2.5 text-[15px] text-pz-ink">
        <span>Das</span>
        <TimeSelect
          label="Começa"
          value={hours.start}
          onChange={(start) => onDraft({ hours: { ...hours, start } })}
        />
        <span>às</span>
        <TimeSelect
          closing
          label="Termina"
          value={hours.end}
          onChange={(end) => onDraft({ hours: { ...hours, end } })}
        />
      </div>
      {hours.start >= hours.end && (
        <p class="m-0 text-sm text-pz-danger" role="alert">
          O fim precisa ser depois do começo.
        </p>
      )}
    </Ask>
  );
}

export function ScheduleFields({ draft, onDraft }: FieldProps) {
  return (
    <>
      <Ask title="Quem atende?">
        <Chips>
          <Chip pressed={draft.team === 'solo'} onClick={() => onDraft({ team: 'solo' })}>
            Só eu
          </Chip>
          <Chip pressed={draft.team === 'more'} onClick={() => onDraft({ team: 'more' })}>
            Eu e mais gente
          </Chip>
        </Chips>
      </Ask>
      <Reveal open={draft.team === 'more'}>
        <Ask title="Quem mais?">
          <Text
            name="others"
            label="Quem mais atende?"
            placeholder="Ex.: Ana, Caio"
            maxLength={600}
            value={draft.others}
            onInput={(others) => onDraft({ others })}
          />
        </Ask>
      </Reveal>
      <Hours title="Em que dias e horários?" draft={draft} onDraft={onDraft} />
    </>
  );
}

const MENU_TIMES = [
  [30, '30 min'],
  [45, '45 min'],
  [60, '1 hora'],
  [90, '1h30'],
] as const;
const STORE_TIMES = [
  [60, '1 hora'],
  [120, '2 horas'],
  [240, '4 horas'],
  [720, 'No mesmo dia'],
] as const;

function PixKey({
  title,
  draft,
  onDraft,
}: Pick<FieldProps, 'draft' | 'onDraft'> & { title: string }) {
  return (
    <Ask title={title}>
      <Text
        name="pix-key"
        label={title}
        placeholder="CPF, CNPJ, celular, e-mail ou chave aleatória"
        maxLength={140}
        value={draft.pix_key}
        onInput={(pix_key) => onDraft({ pix_key })}
      />
    </Ask>
  );
}

export function DeliveryFields({ draft, context, onDraft }: FieldProps) {
  const { added, add } = useAdded();
  const delivers = draft.mode === 'delivery' || draft.mode === 'both';
  const preset = context.home.preset_id === 'orders_menu' ? MENU_TIMES : STORE_TIMES;
  const times: readonly (readonly [number, string])[] =
    !draft.minutes || preset.some(([minutes]) => minutes === draft.minutes)
      ? preset
      : [...preset, [draft.minutes, `${draft.minutes} min`]];
  const setZone = (index: number, change: Partial<SetupDraft['zones'][number]>) =>
    onDraft({
      zones: draft.zones.map((zone, at) => (at === index ? { ...zone, ...change } : zone)),
    });
  return (
    <>
      <Ask title="O cliente recebe ou busca?">
        <Chips>
          {(
            [
              ['delivery', 'Entrego'],
              ['pickup', 'Ele retira'],
              ['both', 'Os dois'],
            ] as const
          ).map(([mode, label]) => (
            <Chip
              key={mode}
              data-setup-mode={mode}
              pressed={draft.mode === mode}
              onClick={() => onDraft({ mode })}
            >
              {label}
            </Chip>
          ))}
        </Chips>
      </Ask>
      <Reveal open={delivers}>
        <div class="flex flex-col gap-7">
          <Ask title="Em quais bairros você entrega?">
            <ul class="m-0 flex list-none flex-col gap-2 p-0">
              {draft.zones.map((zone, index) => (
                <Row key={zone.id ?? index}>
                  <div class="flex items-center gap-2">
                    <Text
                      inRow
                      focus={added && !zone.name}
                      name="zone-name"
                      label="Bairro"
                      placeholder="Bairro"
                      maxLength={120}
                      value={zone.name}
                      onInput={(name) => setZone(index, { name })}
                      class="-ml-2 flex-1"
                    />
                    <div class="w-[118px] shrink-0 sm:w-[132px]">
                      <Text
                        inRow
                        money
                        name="zone-fee"
                        label={`Taxa de entrega em ${zone.name || 'este bairro'}`}
                        placeholder="Sem taxa"
                        maxLength={14}
                        value={zone.fee}
                        onInput={(fee) => setZone(index, { fee })}
                      />
                    </div>
                    <RemoveButton
                      name={zone.name || 'este bairro'}
                      onClick={() => {
                        const zones = draft.zones.filter((_, at) => at !== index);
                        onDraft({ zones: zones.length ? zones : [{ name: '', fee: '' }] });
                      }}
                    />
                  </div>
                </Row>
              ))}
            </ul>
            <div class="-ml-4">
              <AddChip
                label="Outro bairro"
                onClick={() => {
                  add();
                  onDraft({ zones: [...draft.zones, { name: '', fee: '' }] });
                }}
              />
            </div>
          </Ask>
          <Ask title="Em quanto tempo chega?">
            <Chips>
              {times.map(([minutes, label]) => (
                <Chip
                  key={minutes}
                  data-setup-minutes={String(minutes)}
                  pressed={draft.minutes === minutes}
                  onClick={() => onDraft({ minutes })}
                >
                  {label}
                </Chip>
              ))}
            </Chips>
          </Ask>
        </div>
      </Reveal>
      <Ask title="Como ele paga?">
        <Chips>
          <Chip pressed={draft.pix} onClick={() => onDraft({ pix: !draft.pix })}>
            Pix
          </Chip>
          <Chip
            pressed={draft.on_delivery}
            onClick={() => onDraft({ on_delivery: !draft.on_delivery })}
          >
            {draft.mode === 'delivery'
              ? 'Na entrega'
              : draft.mode === 'pickup'
                ? 'Na retirada'
                : 'Na entrega ou retirada'}
          </Chip>
        </Chips>
      </Ask>
      <Reveal open={draft.pix}>
        <PixKey title="Qual é a sua chave Pix?" draft={draft} onDraft={onDraft} />
      </Reveal>
    </>
  );
}

export function LeadQuestionFields({ draft, context, onDraft }: FieldProps) {
  const { added, add } = useAdded();
  const options = leadQuestionOptions(context.home.niche_template);
  const known = new Set<string>(options.map((option) => option.question));
  const set = (questions: string[]) => onDraft({ questions });
  return (
    <>
      <Chips>
        {options.map(({ label, question }) => {
          const on = draft.questions.includes(question);
          return (
            <Chip
              key={label}
              pressed={on}
              onClick={() =>
                set(
                  on
                    ? draft.questions.filter((entry) => entry !== question)
                    : [...draft.questions, question],
                )
              }
            >
              {label}
            </Chip>
          );
        })}
        {draft.questions.length < 10 && (
          <AddChip
            label="Outra pergunta"
            onClick={() => {
              add();
              set([...draft.questions, '']);
            }}
          />
        )}
      </Chips>
      {draft.questions.some((question) => !known.has(question)) && (
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          {draft.questions.map((question, index) =>
            known.has(question) ? null : (
              <Row key={index}>
                <div class="flex items-center gap-2">
                  <Text
                    inRow
                    focus={added && !question}
                    name="lead-question"
                    label="Pergunta da IA"
                    placeholder="Ex.: Você tem animal de estimação?"
                    value={question}
                    onInput={(value) =>
                      set(draft.questions.map((entry, at) => (at === index ? value : entry)))
                    }
                    class="-ml-2 flex-1"
                  />
                  <RemoveButton
                    name="esta pergunta"
                    onClick={() => set(draft.questions.filter((_, at) => at !== index))}
                  />
                </div>
              </Row>
            ),
          )}
        </ul>
      )}
    </>
  );
}

/** "Como funciona a troca? (ex.: até 7 dias)" vira a pergunta e o exemplo dentro do campo. */
function splitExample(text: string): { title: string; example?: string } {
  const found = text.match(/^(.*?)\s*\(ex\.: (.+)\)$/);
  return found ? { title: found[1]!, example: `Ex.: ${found[2]}` } : { title: text };
}

function NicheAnswer({
  question,
  answer,
  onAnswer,
}: {
  question: NicheQuestion;
  answer: string | boolean | undefined;
  onAnswer: (value: string | boolean) => void;
}) {
  const { title, example } = splitExample(question.text);
  if (question.kind === 'text')
    return (
      <Ask title={title}>
        <Text
          name={question.id}
          label={title}
          placeholder={example}
          value={typeof answer === 'string' ? answer : ''}
          onInput={onAnswer}
        />
      </Ask>
    );
  const options: { value: string | boolean; label: string }[] =
    question.kind === 'yes_no'
      ? [
          { value: true, label: 'Sim' },
          { value: false, label: 'Não' },
        ]
      : [...(question.options ?? [])];
  return (
    <Ask title={title}>
      <Chips>
        {options.map(({ value, label }) => (
          <Chip
            key={label}
            data-setup-answer={`${question.id}:${value}`}
            pressed={answer === value}
            onClick={() => onAnswer(value)}
          >
            {label}
          </Chip>
        ))}
      </Chips>
    </Ask>
  );
}

const DEPOSITS = [20, 30, 50];

export function QuestionFields({ step, draft, context, onDraft }: FieldProps) {
  const { answers } = draft;
  const set = (change: SetupDraft['answers']) => onDraft({ answers: { ...answers, ...change } });
  const { either } = step;
  const percents = [...new Set([...DEPOSITS, draft.percent])].sort((a, b) => a - b);
  return (
    <>
      {step.hours && <Hours title={step.hours} draft={draft} onDraft={onDraft} />}
      {either && (
        <Ask title={either.text}>
          <Chips>
            {(
              [
                [either.first.label, true, false],
                [either.second.label, false, true],
                ['Os dois', true, true],
              ] as const
            ).map(([label, first, second]) => (
              <Chip
                key={label}
                pressed={answers[either.first.id] === first && answers[either.second.id] === second}
                onClick={() => set({ [either.first.id]: first, [either.second.id]: second })}
              >
                {label}
              </Chip>
            ))}
          </Chips>
        </Ask>
      )}
      {stepQuestions(step, context.home, answers).map(({ question, visible }) => {
        const field = (
          <NicheAnswer
            question={question}
            answer={answers[question.id]}
            onAnswer={(value) => set({ [question.id]: value })}
          />
        );
        return question.showIf ? (
          <Reveal key={question.id} open={visible}>
            {field}
          </Reveal>
        ) : (
          <div key={question.id}>{field}</div>
        );
      })}
      {step.deposit && (
        <>
          <Ask title="Você pede um sinal para começar?">
            <Chips>
              <Chip pressed={draft.deposit === true} onClick={() => onDraft({ deposit: true })}>
                Sim
              </Chip>
              <Chip pressed={draft.deposit === false} onClick={() => onDraft({ deposit: false })}>
                Não
              </Chip>
            </Chips>
          </Ask>
          <Reveal open={draft.deposit === true}>
            <div class="flex flex-col gap-7">
              <Ask title="De quanto?">
                <Chips>
                  {percents.map((percent) => (
                    <Chip
                      key={percent}
                      pressed={draft.percent === percent}
                      onClick={() => onDraft({ percent })}
                    >
                      {percent}%
                    </Chip>
                  ))}
                </Chips>
              </Ask>
              <PixKey title="Em qual chave Pix você recebe?" draft={draft} onDraft={onDraft} />
            </div>
          </Reveal>
        </>
      )}
    </>
  );
}
