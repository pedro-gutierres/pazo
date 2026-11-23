"use strict";
(() => {
  // src/client/catalog-api.ts
  async function request(workspace, path, init) {
    const response = await fetch("/api/catalog" + path, {
      ...init,
      headers: { "content-type": "application/json", "X-Workspace-Slug": workspace }
    });
    const data2 = await response.json();
    if (!response.ok) throw new Error(data2.error || "N\xE3o foi poss\xEDvel acessar o cat\xE1logo.");
    return data2;
  }
  var catalogApi = {
    list: (workspace) => request(workspace, ""),
    save: (workspace, id, data2) => request(
      workspace,
      id ? "/" + encodeURIComponent(id) : "",
      { method: id ? "PATCH" : "POST", body: JSON.stringify(data2) }
    )
  };

  // src/client/state.ts
  var dashboardState = new Proxy({}, {
    get(_target, prop) {
      if (typeof window !== "undefined") {
        const key = String(prop);
        if (window.pazoState && key in window.pazoState) {
          const val = window.pazoState[key];
          if (val !== void 0 && val !== null) return val;
        }
        return window[key];
      }
      return void 0;
    },
    set(_target, prop, value) {
      if (typeof window !== "undefined") {
        const key = String(prop);
        if (window.pazoState && key in window.pazoState) {
          try {
            window.pazoState[key] = value;
          } catch {
          }
        }
        window[key] = value;
      }
      return true;
    }
  });

  // src/dates.ts
  function durationMinutes(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().toLowerCase().match(/^(?:(\d{1,2})\s*h(?:\s*(\d{1,2})(?:\s*min)?)?|(\d{1,3})(?:\s*(?:min|m))?)$/);
    if (!match) return null;
    const minutes = match[1] ? Number(match[1]) * 60 + Number(match[2] || 0) : Number(match[3]);
    return minutes > 0 && minutes <= 720 ? minutes : null;
  }

  // src/http.ts
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/client/funnels-api.ts
  function funnelWorkspace() {
    return window.__PAZO_CONTEXT__?.workspaceSlug || window.currentUser?.tenantId || "";
  }
  function confirmFunnelAction(title, message, action, opener) {
    return window.pazoUI.confirmAction({ title, message, action, danger: action === "Excluir funil", opener });
  }

  // src/client/catalog-page.ts
  var node = (id) => document.getElementById(id);
  var directory = node("catalogDirectory");
  var editor = node("catalogEditor");
  var form = node("catalogForm");
  var table = node("catalogTable");
  var rows = node("catalogRows");
  var error = node("catalogError");
  var save = node("saveCatalogItem");
  var kind = "product";
  var data;
  var current;
  var scope = "";
  var revision = 0;
  var dirty = false;
  var writing = false;
  var returnToFunnel = false;
  function setStatus(message = "") {
    const element = node("catalogStatus");
    element.textContent = message;
    element.hidden = !message;
  }
  function showError(message = "") {
    error.textContent = message;
    error.hidden = !message;
    if (message) error.focus();
  }
  function storeCatalog(result) {
    data = result;
    const items = result.items.map(({ eligible, pending, professional_ids, ...item }) => item);
    dashboardState.currentConfig = { ...dashboardState.currentConfig, procedure_items: items };
  }
  function renderDirectory() {
    const service = kind === "service";
    const items = data.items.filter((item) => (!item.kind || item.kind === "service") === service).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    rows.innerHTML = items.map((item) => {
      const details = service ? [item.duration, item.pricing === "free" ? "Gratuito" : item.price].filter(Boolean).join(" \xB7 ") : [item.kind === "digital" ? "Digital" : "F\xEDsico", item.price].filter(Boolean).join(" \xB7 ");
      const state = item.eligible ? "Pronto para funis" : item.pending.length ? "Falta configurar " + item.pending.join(", ").toLocaleLowerCase("pt-BR") : "Fora dos funis";
      return `<tr role="row"><th scope="row" role="rowheader"><button class="pazo-funnel-name" data-catalog-id="${escapeHtml(item.id)}" type="button">${escapeHtml(item.name)}</button></th>
      <td role="cell">${escapeHtml(details || "\u2014")}</td><td role="cell" class="pazo-catalog-state">${escapeHtml(state)}</td></tr>`;
    }).join("");
    table.hidden = !items.length;
    setStatus(items.length ? "" : service ? "Nenhum servi\xE7o cadastrado." : "Nenhum produto cadastrado.");
  }
  function textField(name, label, limit, type = "text") {
    return `<label class="pazo-field">${label}<input type="${type}" name="${name}" maxlength="${limit}"${name === "name" ? " required" : ""}></label>`;
  }
  function professionalChoices(selected) {
    if (!data.professionals.length) return '<p class="pazo-description">Nenhum profissional ativo cadastrado.</p>';
    return data.professionals.map(
      (pro) => `<label class="pazo-checkbox-line"><input type="checkbox" name="professional" value="${pro.id}"${selected?.has(pro.id) ?? pro.all_services ? " checked" : ""}> ${escapeHtml(pro.name)}</label>`
    ).join("");
  }
  function openProfessionalFromService(opener) {
    const picker = node("catalogProfessionals");
    const activeScope = scope;
    const selected = new Set(Array.from(picker.querySelectorAll("input:checked"), (input) => Number(input.value)));
    const item = current;
    const base = item && JSON.stringify(item);
    window.openProfessionalsModal?.({
      opener,
      onCreated: async (professionalId) => {
        try {
          const result = await catalogApi.list(activeScope);
          if (activeScope !== funnelWorkspace() || document.body.dataset.view !== "catalogo/servicos" || !picker.isConnected) return;
          const updated = item && result.items.find((entry) => entry.id === item.id);
          if (item && (!updated || base !== JSON.stringify({
            ...updated,
            eligible: item.eligible,
            pending: item.pending,
            professional_ids: updated.professional_ids.filter((id) => id !== professionalId)
          }))) {
            showError("O servi\xE7o mudou em outra sess\xE3o. Reabra o cadastro antes de salvar.");
            return;
          }
          storeCatalog(result);
          selected.add(professionalId);
          picker.innerHTML = professionalChoices(selected);
          dirty = true;
          window.pazoUI?.refresh();
        } catch {
          if (activeScope === funnelWorkspace() && picker.isConnected) {
            showError("O profissional foi cadastrado. Reabra o servi\xE7o para atualizar a lista de profissionais.");
          }
        }
      }
    });
  }
  function dataFields(item) {
    if (kind === "product") return `<div class="pazo-catalog-fields">
    <label class="pazo-field">Tipo<select name="kind"><option value="physical">Produto f\xEDsico</option><option value="digital">Produto digital</option></select></label>
    ${textField("price", "Pre\xE7o", 300)}
    ${textField("checkout_url", "Link de pagamento", 2048, "url")}
    <label class="pazo-field" data-catalog-fulfillment><span>Entrega ou acesso</span><textarea name="fulfillment" maxlength="1000" rows="3"></textarea></label>
  </div>`;
    return `<div class="pazo-catalog-fields">
    <label class="pazo-field">Dura\xE7\xE3o em minutos<input min="1" max="720" name="duration" type="number"></label>
    <label class="pazo-field">Modalidade<select name="modality"><option value="">Selecione</option><option value="presencial">Presencial</option><option value="online">Online</option></select></label>
    <label class="pazo-field">Condi\xE7\xE3o de pagamento<select name="pricing"><option value="">Selecione</option><option value="paid">Pago</option><option value="free">Gratuito</option></select></label>
    ${textField("price", "Pre\xE7o", 300)}
  </div>
  <fieldset class="pazo-funnel-section space-y-2"><legend>Profissionais que atendem</legend>
    <div id="catalogProfessionals" class="pazo-catalog-options">${professionalChoices(item ? new Set(item.professional_ids) : void 0)}</div>
    ${data.agenda ? '<button id="catalogCreateProfessional" type="button" class="pazo-text-button">Cadastrar profissional</button>' : '<p class="pazo-field-hint">Habilite a Agenda nas configura\xE7\xF5es do neg\xF3cio para cadastrar profissionais.</p>'}
  </fieldset>`;
  }
  function openEditor(item, servicePricing) {
    current = item;
    const title = node("catalogEditorHeading");
    title.textContent = item?.name ?? (kind === "service" ? "Cadastrar servi\xE7o" : "Cadastrar produto");
    node("catalogFields").innerHTML = `${textField("name", "Nome", 120)}
    <label class="pazo-field">Descri\xE7\xE3o<textarea name="note" rows="3" maxlength="1000"></textarea></label>
    ${textField("category", "Categoria (opcional)", 120)}
    ${dataFields(item)}`;
    const createProfessional = node("catalogCreateProfessional");
    createProfessional?.addEventListener("click", () => openProfessionalFromService(createProfessional));
    for (const [field, value] of Object.entries(item ?? {})) {
      const input = form.elements.namedItem(field);
      if (input && typeof value === "string") input.value = field === "duration" ? String(durationMinutes(value) ?? "") : value;
    }
    const productType = form.querySelector('[name="kind"]');
    if (productType) {
      const label = form.querySelector("[data-catalog-fulfillment] span");
      const sync = () => {
        label.textContent = productType.value === "digital" ? "Como recebe o acesso" : "Entrega ou retirada";
      };
      productType.addEventListener("change", sync);
      sync();
    }
    const pricing = form.elements.namedItem("pricing");
    if (pricing) {
      if (!item && servicePricing) pricing.value = servicePricing;
      const price = form.elements.namedItem("price");
      const refresh = () => {
        price.disabled = price.closest("label").hidden = pricing.value === "free";
      };
      pricing.addEventListener("change", refresh);
      refresh();
    }
    node("catalogTabs").hidden = true;
    directory.hidden = true;
    editor.hidden = false;
    dirty = false;
    showError();
    title.focus();
    window.pazoUI?.refresh();
  }
  function leaveEditor() {
    if (returnToFunnel && scope === funnelWorkspace()) {
      selectNavigationTab("funis", { resumeCatalog: true });
      return;
    }
    const id = current?.id;
    editor.hidden = true;
    node("catalogTabs").hidden = false;
    directory.hidden = false;
    dirty = false;
    renderDirectory();
    (Array.from(rows.querySelectorAll("[data-catalog-id]")).find((button) => button.dataset.catalogId === id) ?? node(kind === "service" ? "createService" : "createProduct")).focus();
  }
  window.loadCatalogView = async (section, options = {}) => {
    if (!directory) return;
    const nextScope = funnelWorkspace();
    const version = ++revision;
    kind = section;
    scope = nextScope;
    returnToFunnel = Boolean(options.returnToFunnel);
    current = void 0;
    node("catalogTabs").hidden = false;
    node("catalogReturn").hidden = true;
    const service = kind === "service";
    node("catalogHeading").textContent = service ? "Servi\xE7os cadastrados" : "Produtos cadastrados";
    node("catalogDetailsHeading").textContent = service ? "Dura\xE7\xE3o e pre\xE7o" : "Tipo e pre\xE7o";
    node("createService").hidden = !service;
    node("createProduct").hidden = service;
    for (const tab of Array.from(node("catalogTabs").querySelectorAll("a"))) {
      if (tab.dataset.catalogSection === kind) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
    editor.hidden = true;
    directory.hidden = false;
    table.hidden = true;
    data = void 0;
    setStatus("Carregando cat\xE1logo\u2026");
    try {
      const result = await catalogApi.list(nextScope);
      if (version !== revision || nextScope !== funnelWorkspace() || !document.body.dataset.view?.startsWith("catalogo/")) return;
      storeCatalog(result);
      if (options.createCatalogItem) openEditor(void 0, options.servicePricing);
      else renderDirectory();
    } catch (err) {
      if (version === revision) {
        setStatus(err.message);
        if (returnToFunnel) node("catalogReturn").hidden = false;
      }
    }
  };
  if (directory) {
    node("catalogReturn").addEventListener("click", () => selectNavigationTab("funis", { resumeCatalog: true }));
    for (const id of ["createService", "createProduct"]) node(id).addEventListener("click", () => {
      if (data && !writing && node("catalogStatus").textContent !== "Carregando cat\xE1logo\u2026") openEditor();
    });
    rows.addEventListener("click", (event) => {
      const id = event.target.closest("[data-catalog-id]")?.dataset.catalogId;
      const item = data?.items.find((entry) => entry.id === id);
      if (item && !writing) openEditor(item);
    });
    for (const type of ["input", "change"]) form.addEventListener(type, () => {
      dirty = true;
    });
    node("cancelCatalogEdit").addEventListener("click", async () => {
      if (writing) return;
      if (dirty && !await confirmFunnelAction("Descartar altera\xE7\xF5es?", "Os dados editados ser\xE3o descartados.", "Descartar")) return;
      leaveEditor();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (writing || scope !== funnelWorkspace()) return;
      const values = new FormData(form);
      const body = Object.fromEntries(values.entries());
      delete body.professional;
      const version = revision;
      writing = true;
      save.disabled = true;
      showError();
      try {
        const result = await catalogApi.save(scope, current?.id, {
          ...body,
          revision: data.revision,
          ...kind === "service" ? { kind, professional_ids: values.getAll("professional").map(Number) } : {}
        });
        if (version !== revision || scope !== funnelWorkspace()) return;
        storeCatalog(result);
        current = result.item;
        const savedMessage = kind === "service" ? "Servi\xE7o salvo." : "Produto salvo.";
        if (current?.pending.length) {
          showToast(savedMessage + " Complete o cadastro para adicion\xE1-lo a um funil.", "amber");
        } else {
          showToast(savedMessage);
        }
        void window.loadOnboarding?.();
        if (document.body.dataset.view?.startsWith("catalogo/")) leaveEditor();
      } catch (err) {
        if (version === revision && scope === funnelWorkspace()) showError(err.message);
      } finally {
        writing = false;
        save.disabled = false;
      }
    });
  }
})();
