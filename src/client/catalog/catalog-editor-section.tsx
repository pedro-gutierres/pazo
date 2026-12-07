import { Button, controlClass, cx, FieldShell, PanelSection } from '../components';
import { OrdersOptionsEditor } from '../verticals/orders/orders-options-editor';
import { ProductFields, ServiceFields } from './catalog-editor-fields';
import {
  type CatalogEditorState,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  productHelp,
  serviceHelp,
} from './catalog-types';

function EditorFields({
  editor,
  actions,
  refs,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const help = editor.kind === 'service' ? serviceHelp : productHelp;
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
      </PanelSection>
      {editor.kind === 'product' ? (
        <ProductFields editor={editor} actions={actions} />
      ) : (
        <ServiceFields editor={editor} actions={actions} refs={refs} />
      )}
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
      {editor?.ordersOptionsEnabled && editor.itemId && (
        <OrdersOptionsEditor key={editor.itemId} catalogItemId={editor.itemId} />
      )}
    </section>
  );
}
