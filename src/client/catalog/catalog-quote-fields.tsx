import { useState } from 'preact/hooks';
import { QUOTE_MAX_QUESTIONS, QUOTE_QUESTION_LIMIT } from '../../shared/quotes-contract';
import { controlClass, cx, FieldShell, PanelSection, SelectControl } from '../components';
import { PriceFields } from './catalog-editor-fields';
import { type CatalogEditorState, quoteServiceHelp } from './catalog-types';

/** Serviço sob orçamento: como o preço aparece e o que a IA pergunta antes de passar o caso. */
export function QuoteServiceFields({ editor }: { editor: CatalogEditorState }) {
  const [from, setFrom] = useState(editor.values.price_type === 'from');
  const [questions, setQuestions] = useState<string[]>(
    editor.questions?.length ? editor.questions : [''],
  );
  const change = (index: number, value: string) =>
    setQuestions((current) => current.map((entry, i) => (i === index ? value : entry)));

  return (
    <>
      <PanelSection title="Preço">
        <div class="grid gap-4 sm:grid-cols-[minmax(0,14rem)_auto] sm:items-start">
          <FieldShell
            id="catalog-quote_service-price-type"
            label="Como você passa o preço"
            help={quoteServiceHelp.priceType}
            helpSymbol="i"
          >
            <SelectControl
              id="catalog-quote_service-price-type"
              name="price_type"
              labelledBy="catalog-quote_service-price-type-label"
              defaultValue={from ? 'from' : 'quote'}
              onChange={(event) => setFrom(event.currentTarget.value === 'from')}
              options={[
                { value: 'quote', label: 'Sob orçamento' },
                { value: 'from', label: 'A partir de um valor' },
              ]}
            />
          </FieldShell>
          <PriceFields
            kind="quote_service"
            values={editor.values}
            hidden={!from}
            required={from}
            currency={false}
          />
        </div>
      </PanelSection>
      <PanelSection title="O que a IA pergunta antes de te passar o caso">
        <p class="m-0 text-sm text-pz-muted">{quoteServiceHelp.questions}</p>
        <ol class="m-0 flex list-none flex-col gap-2 pl-0" data-quote-questions>
          {questions.map((question, index) => (
            <li key={index} class="flex items-center gap-2">
              <span class="w-5 text-right text-xs tabular-nums text-pz-muted">{index + 1}.</span>
              <input
                type="text"
                name="question"
                aria-label={`Pergunta ${index + 1}`}
                maxLength={QUOTE_QUESTION_LIMIT}
                value={question}
                onInput={(event) => change(index, event.currentTarget.value)}
                class={cx(controlClass, 'h-11 min-w-0 flex-1')}
              />
              <button
                type="button"
                aria-label={`Tirar pergunta ${index + 1}`}
                class="px-1 text-lg leading-none text-pz-muted hover:text-pz-danger"
                onClick={() =>
                  setQuestions((current) =>
                    current.length > 1 ? current.filter((_, i) => i !== index) : [''],
                  )
                }
              >
                ×
              </button>
            </li>
          ))}
        </ol>
        {questions.length < QUOTE_MAX_QUESTIONS && (
          <button
            type="button"
            class="self-start text-sm font-medium text-pz-ink underline underline-offset-2"
            onClick={() => setQuestions((current) => [...current, ''])}
          >
            + Outra pergunta
          </button>
        )}
      </PanelSection>
    </>
  );
}
