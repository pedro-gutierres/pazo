import { Button, cx } from '../components';
import { AlertIcon, BanIcon, CheckCircleIcon, TrashIcon } from '../components/icons';
import { CatalogEditor } from './catalog-editor-section';
import {
  type CatalogEditorState,
  type CatalogRow,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  type CatalogScreenState,
  type CatalogSection,
  type CatalogUsage,
  productHelp,
  serviceHelp,
} from './catalog-types';

export { productHelp, serviceHelp };
export type {
  CatalogEditorState,
  CatalogRow,
  CatalogScreenActions,
  CatalogScreenRefs,
  CatalogScreenState,
  CatalogSection,
  CatalogUsage,
};

const sectionCopy = {
  product: {
    heading: 'Produtos cadastrados',
    description: 'O que o negócio vende ou entrega de graça, por link ou com instruções.',
    columns: ['Preço', 'Tipo'],
    create: 'Cadastrar produto',
  },
  service: {
    heading: 'Serviços cadastrados',
    description: 'O que a IA pode agendar, com duração, preço e quem atende.',
    columns: ['Duração', 'Preço'],
    create: 'Cadastrar serviço',
  },
};

function UsageStatus({ usage }: { usage: CatalogUsage }) {
  if (usage === 'pending')
    return (
      <span
        data-catalog-usage="pending"
        class="inline-flex items-center gap-1.5 text-[13px] font-medium text-pz-attention"
      >
        <AlertIcon size={16} class="shrink-0 text-pz-attention-mark" />
        <span>Informações incompletas</span>
      </span>
    );
  const ready = usage === 'ready';
  const label = ready ? 'Pronto para regras' : 'Fora das regras';
  return (
    <span
      data-catalog-usage={usage}
      role="img"
      aria-label={label}
      title={label}
      class={cx('inline-flex', ready ? 'text-pz-success' : 'text-pz-muted')}
    >
      {ready ? <CheckCircleIcon size={18} /> : <BanIcon size={18} />}
    </span>
  );
}

function CatalogTabs({ section }: { section: CatalogSection }) {
  const tabs = [
    { id: 'product', href: '#catalogo/produtos', label: 'Produtos' },
    { id: 'service', href: '#catalogo/servicos', label: 'Serviços' },
  ] as const;
  return (
    <>
      {tabs.map((tab) => {
        const current = tab.id === section;
        return (
          <a
            key={tab.id}
            href={tab.href}
            data-catalog-section={tab.id}
            aria-current={current ? 'page' : undefined}
            class={cx(
              '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium no-underline transition-colors',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
              current
                ? 'border-pz-accent text-pz-ink'
                : 'border-transparent text-pz-muted hover:text-pz-ink',
            )}
          >
            {tab.label}
          </a>
        );
      })}
    </>
  );
}

function Directory({
  state,
  actions,
  refs,
}: {
  state: CatalogScreenState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const copy = sectionCopy[state.section];
  const service = state.section === 'service';
  const label = service ? 'serviço' : 'produto';
  return (
    <section
      id="catalogDirectory"
      aria-labelledby="catalogHeading"
      hidden={Boolean(state.editor)}
      class="flex flex-col gap-5"
    >
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div class="flex max-w-2xl flex-col gap-1.5">
          <h2
            id="catalogHeading"
            class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink"
          >
            {copy.heading}
          </h2>
          <p class="m-0 text-base leading-normal text-pz-muted">{copy.description}</p>
        </div>
        <Button
          id="createProduct"
          variant="primary"
          hidden={service}
          buttonRef={(el) => {
            if (refs) refs.createProduct = el;
          }}
          onClick={actions.onCreate}
        >
          {sectionCopy.product.create}
        </Button>
        <Button
          id="createService"
          variant="primary"
          hidden={!service}
          buttonRef={(el) => {
            if (refs) refs.createService = el;
          }}
          onClick={actions.onCreate}
        >
          {sectionCopy.service.create}
        </Button>
      </header>
      <p id="catalogStatus" role="status" hidden={!state.status} class="m-0 text-sm text-pz-muted">
        {state.status}
      </p>
      <div
        class="overflow-x-auto rounded-xl border border-pz-line bg-pz-panel"
        hidden={!state.rows.length}
      >
        <table
          id="catalogTable"
          aria-labelledby="catalogHeading"
          class="w-full min-w-[34rem] border-collapse text-left text-sm"
        >
          <thead>
            <tr class="border-b border-pz-line text-[13px] text-pz-muted">
              <th scope="col" class="w-[36%] px-5 py-3 font-medium">
                Nome
              </th>
              <th id="catalogDetailsHeading" scope="col" class="px-3 py-3 font-medium">
                {copy.columns[0]}
              </th>
              <th id="catalogSecondDetailHeading" scope="col" class="px-3 py-3 font-medium">
                {copy.columns[1]}
              </th>
              <th scope="col" class="px-5 py-3 text-right font-medium">
                Uso em regras
              </th>
            </tr>
          </thead>
          <tbody id="catalogRows">
            {state.rows.map((row) => (
              <tr key={row.id} class="border-b border-pz-line last:border-b-0">
                <th scope="row" class="px-5 py-3.5 font-normal">
                  <button
                    type="button"
                    data-catalog-id={row.id}
                    ref={(el) => {
                      if (!refs) return;
                      if (el) refs.rowButtons.set(row.id, el);
                      else if (refs.rowButtons.get(row.id)?.isConnected === false)
                        refs.rowButtons.delete(row.id);
                    }}
                    onClick={() => actions.onOpen(row.id)}
                    class="text-left font-semibold text-pz-ink underline decoration-transparent underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                  >
                    {row.name}
                  </button>
                </th>
                {row.details.map((detail, index) => (
                  <td key={index} class="px-3 py-3.5 tabular-nums text-pz-ink">
                    {detail}
                  </td>
                ))}
                <td class="px-5 py-3.5">
                  <div class="flex items-center justify-end gap-3">
                    <UsageStatus usage={row.usage} />
                    <button
                      type="button"
                      data-catalog-delete={row.id}
                      aria-label={`Excluir ${row.name}`}
                      title={`Excluir ${label}`}
                      disabled={state.removing === row.id}
                      onClick={(event) => actions.onDelete(row.id, event.currentTarget)}
                      class="flex h-8 w-8 items-center justify-center rounded-lg text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent disabled:opacity-40"
                    >
                      <TrashIcon size={17} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Catálogo do negócio: listas de produtos e serviços e o cadastro de cada item. */
export function CatalogScreen({
  state,
  actions,
  refs,
}: {
  state: CatalogScreenState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  return (
    <div class="flex flex-col gap-5">
      <nav
        id="catalogTabs"
        aria-label="Catálogo"
        hidden={Boolean(state.editor)}
        class="flex gap-1 border-b border-pz-line"
      >
        <CatalogTabs section={state.section} />
      </nav>
      <Button
        id="catalogReturn"
        variant="ghost"
        class="-ml-2 self-start"
        hidden={!state.returnVisible}
        onClick={actions.onReturn}
      >
        Voltar à regra
      </Button>
      <Directory state={state} actions={actions} refs={refs} />
      <CatalogEditor editor={state.editor} actions={actions} refs={refs} />
    </div>
  );
}
