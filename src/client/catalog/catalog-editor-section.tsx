import { Button, controlClass, cx, FieldShell, PanelSection } from '../components';
import { OrdersOptionsEditor } from '../verticals/orders/orders-options-editor';
import { OrderItemFields, ProductFields, ServiceFields } from './catalog-editor-fields';
import { QuoteServiceFields } from './catalog-quote-fields';
import {
  type CatalogEditorState,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  orderItemHelp,
  productHelp,
  quoteServiceHelp,
  serviceHelp,
} from './catalog-types';

const helpByForm = {
  service: serviceHelp,
  product: productHelp,
  order_item: orderItemHelp,
  quote_service: quoteServiceHelp,
};

function EditorFields({
  editor,
  actions,
  refs,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const help = helpByForm[editor.kind];
  const id = (name: string) => `catalog-${editor.kind}-${name}`;
  return (
    <div class="flex flex-col gap-5">
      <PanelSection title="Informações">
        <FieldShell id={id('name')} label="Nome" help={help.name}>
          <input
            id={id('name')}
            type="text"
            name="name"
            maxLength={120}
            required
            defaultValue={editor.values.name}
            class={cx(controlClass, 'h-11 sm:max-w-md')}
          />
        </FieldShell>
        <FieldShell id={id('note')} label="Descrição" help={help.description}>
          <textarea
            id={id('note')}
            name="note"
            rows={3}
            maxLength={1000}
            defaultValue={editor.values.note}
            class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
          />
        </FieldShell>
        {editor.kind === 'order_item' && (
          <FieldShell id={id('category')} label="Seção" class="sm:max-w-md">
            <input
              id={id('category')}
              type="text"
              name="category"
              maxLength={120}
              placeholder="Ex.: Pizzas, Bebidas"
              defaultValue={editor.values.category}
              class={cx(controlClass, 'h-11')}
            />
          </FieldShell>
        )}
      </PanelSection>
      {editor.kind === 'product' && <ProductFields editor={editor} actions={actions} />}
      {editor.kind === 'service' && <ServiceFields editor={editor} actions={actions} refs={refs} />}
      {editor.kind === 'order_item' && <OrderItemFields editor={editor} actions={actions} />}
      {editor.kind === 'quote_service' && <QuoteServiceFields editor={editor} />}
    </div>
  );
}

/** O formulário fica sempre montado; cada abertura recomeça os campos (`session`). */
export function CatalogEditor({
  editor,
  actions,
  refs,
}: {
  editor?: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  return (
    <section
      id="catalogEditor"
      aria-labelledby="catalogEditorHeading"
      hidden={!editor}
      class="mx-auto flex w-full max-w-3xl flex-col gap-5"
    >
      <h2
        id="catalogEditorHeading"
        ref={(el) => {
          if (refs) refs.editorHeading = el;
        }}
        tabindex={-1}
        class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink focus:outline-none"
      >
        {editor?.title}
      </h2>
      <form
        id="catalogForm"
        ref={(el) => {
          if (refs) refs.form = el;
        }}
        class="flex flex-col gap-5"
        onInput={actions.onDirty}
        onChange={actions.onDirty}
        onSubmit={(event) => {
          event.preventDefault();
          actions.onSubmit();
        }}
      >
        {editor && (
          <EditorFields key={editor.session} editor={editor} actions={actions} refs={refs} />
        )}
        <p
          id="catalogError"
          ref={(el) => {
            if (refs) refs.error = el;
          }}
          role="alert"
          tabindex={-1}
          hidden={!editor?.error}
          class="m-0 rounded-lg bg-pz-danger-soft px-4 py-3 text-sm text-pz-danger focus:outline-none"
        >
          {editor?.error}
        </p>
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-pz-line pt-4">
          <Button id="cancelCatalogEdit" variant="ghost" onClick={actions.onCancel}>
            Cancelar
          </Button>
          <Button
            id="saveCatalogItem"
            type="submit"
            variant="primary"
            disabled={editor?.writing}
            buttonRef={(el) => {
              if (refs) refs.saveButton = el;
            }}
          >
            Salvar
          </Button>
        </div>
      </form>
      {editor?.kind === 'order_item' && editor.itemId && (
        <OrdersOptionsEditor key={editor.itemId} catalogItemId={editor.itemId} />
      )}
    </section>
  );
}
