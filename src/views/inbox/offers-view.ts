export const INBOX_OFFERS_VIEW_HTML = `
<main id="viewOffers" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-5">
    <nav id="catalogTabs" class="pazo-catalog-nav" aria-label="Catálogo">
      <a href="#catalogo/produtos" data-catalog-section="product">Produtos</a>
      <a href="#catalogo/servicos" data-catalog-section="service">Serviços</a>
    </nav>
    <button id="catalogReturn" type="button" class="pazo-text-button" hidden>Voltar ao funil</button>
    <section id="catalogDirectory" class="pazo-funnel-directory" aria-labelledby="catalogHeading">
      <header class="pazo-funnel-directory-header">
        <h2 id="catalogHeading"></h2>
        <button id="createProduct" type="button" class="pazo-primary">Cadastrar produto</button>
        <button id="createService" type="button" class="pazo-primary" hidden>Cadastrar serviço</button>
      </header>
      <p id="catalogStatus" class="pazo-funnel-directory-status" role="status" hidden></p>
      <table id="catalogTable" class="pazo-funnel-table pazo-catalog-table" role="table" aria-labelledby="catalogHeading" hidden>
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Nome</th>
          <th id="catalogDetailsHeading" scope="col" role="columnheader"></th>
          <th id="catalogSecondDetailHeading" scope="col" role="columnheader"></th>
          <th scope="col" role="columnheader">Uso em funis</th>
        </tr></thead>
        <tbody id="catalogRows" role="rowgroup"></tbody>
      </table>
    </section>
    <section id="catalogEditor" class="max-w-3xl mx-auto space-y-4" aria-labelledby="catalogEditorHeading" hidden>
      <h2 id="catalogEditorHeading" class="text-xl font-semibold" tabindex="-1"></h2>
      <form id="catalogForm" class="space-y-4">
        <div id="catalogFields" class="space-y-4"></div>
        <p id="catalogError" class="pazo-error" role="alert" tabindex="-1" hidden></p>
        <div class="pazo-save-bar flex flex-wrap justify-between gap-3">
          <button id="cancelCatalogEdit" type="button" class="pazo-text-button">Cancelar</button>
          <button id="saveCatalogItem" type="submit" class="pazo-primary">Salvar</button>
        </div>
      </form>
    </section>
  </div>
</main>`;
