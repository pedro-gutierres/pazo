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
    ),
    remove: (workspace, id, revision2) => request(
      workspace,
      "/" + encodeURIComponent(id),
      { method: "DELETE", body: JSON.stringify({ revision: revision2 }) }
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

  // src/shared/dates.ts
  function durationMinutes(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().toLowerCase().match(/^(?:(\d{1,2})\s*h(?:\s*(\d{1,2})(?:\s*min)?)?|(\d{1,3})(?:\s*(?:min|m))?)$/);
    if (!match) return null;
    const minutes = match[1] ? Number(match[1]) * 60 + Number(match[2] || 0) : Number(match[3]);
    return minutes > 0 && minutes <= 720 ? minutes : null;
  }

  // src/catalog/price.ts
  var catalogCurrencies = ["BRL", "USD", "EUR"];
  function isCatalogCurrency(value) {
    return catalogCurrencies.some((currency) => currency === value);
  }
  function catalogPriceAmount(value) {
    if (typeof value === "string" && /^[0-9]+(?:[.,][0-9]{1,2})?$/.test(value.trim())) {
      return value.trim().replace(",", ".");
    }
  }
  function readCatalogPrice(item) {
    if (item.currency !== void 0 && !isCatalogCurrency(item.currency)) return;
    const amount = catalogPriceAmount(item.price);
    if (amount !== void 0) return { amount, currency: item.currency ?? "BRL" };
    if (item.currency || typeof item.price !== "string") return;
    const legacy = item.price.trim().match(/^(R\$|US\$|BRL|USD|EUR|€|\$)?\s*([0-9][0-9.,]*)\s*(BRL|USD|EUR)?$/i);
    if (!legacy) return;
    const code = (legacy[1] ?? legacy[3])?.toUpperCase();
    const currency = code === "US$" || code === "$" ? "USD" : code === "\u20AC" ? "EUR" : isCatalogCurrency(code) ? code : "BRL";
    let value = legacy[2];
    if (/^[0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]{1,2})?$/.test(value)) value = value.replaceAll(".", "");
    else if (/^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?$/.test(value)) value = value.replaceAll(",", "");
    const normalized = catalogPriceAmount(value);
    if (normalized !== void 0) return { amount: normalized, currency };
  }
  function formatCatalogPrice(item) {
    const price = readCatalogPrice(item);
    if (!price) return;
    const [whole, decimals = ""] = price.amount.split(".");
    return `${price.currency} ${BigInt(whole).toLocaleString("pt-BR")},${decimals.padEnd(2, "0")}`;
  }
  function formatServicePrice(item) {
    if (item.pricing === "free") return "Gratuito";
    return item.currency ? formatCatalogPrice(item) ?? item.price : item.price;
  }

  // src/funnels/contract.ts
  var funnelAdaptiveSummaries = {
    schedule_service: {
      solo: "Conduz o lead at\xE9 um atendimento agendado com voc\xEA, para um servi\xE7o pago ou gratuito.\n\nA IA consulta a disponibilidade na sua Agenda Pazo, organiza os hor\xE1rios e agenda o servi\xE7o diretamente com voc\xEA.",
      team: "Conduz o lead at\xE9 um atendimento agendado com sua equipe, para um servi\xE7o pago ou gratuito.\n\nA IA consulta a disponibilidade na Agenda Pazo, organiza os hor\xE1rios e direciona o lead para um profissional que realiza o servi\xE7o.",
      neutral: "Conduz o lead at\xE9 um atendimento agendado com voc\xEA ou sua equipe, para um servi\xE7o pago ou gratuito.\n\nA IA consulta a disponibilidade na Agenda Pazo, organiza os hor\xE1rios e direciona o lead para um profissional que realiza o servi\xE7o."
    },
    qualify_handoff: {
      solo: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com voc\xEA.",
      team: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com sua equipe.",
      neutral: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com voc\xEA ou sua equipe."
    },
    sell_link: {
      solo: "A IA conduz o cliente at\xE9 a compra de um ou mais produtos f\xEDsicos ou digitais.\n\nQuando o link de pagamento oferece verifica\xE7\xE3o autom\xE1tica, o sistema externo confirma o pagamento. Nos demais casos, voc\xEA confirma o pagamento antes de liberar o produto.",
      team: "A IA conduz o cliente at\xE9 a compra de um ou mais produtos f\xEDsicos ou digitais.\n\nQuando o link de pagamento oferece verifica\xE7\xE3o autom\xE1tica, o sistema externo confirma o pagamento. Nos demais casos, sua equipe confirma o pagamento antes de liberar o produto.",
      neutral: "A IA conduz o cliente at\xE9 a compra de um ou mais produtos f\xEDsicos ou digitais.\n\nQuando o link de pagamento oferece verifica\xE7\xE3o autom\xE1tica, o sistema externo confirma o pagamento. Nos demais casos, voc\xEA ou sua equipe confirma o pagamento antes de liberar o produto."
    },
    support_triage: {
      solo: "A IA tira d\xFAvidas e presta suporte aos seus clientes. Ela consulta suas Configura\xE7\xF5es e todo o seu cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente.",
      team: "A IA presta suporte ao seu neg\xF3cio. Ela consulta as Configura\xE7\xF5es e todo o cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente.",
      neutral: "A IA presta suporte ao seu neg\xF3cio. Ela consulta as Configura\xE7\xF5es e todo o cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente."
    }
  };
  var funnelDescriptions = {
    schedule_service: {
      label: "Agendar servi\xE7o",
      summary: funnelAdaptiveSummaries.schedule_service.neutral
    },
    qualify_handoff: {
      label: "Qualificar e agendar",
      summary: funnelAdaptiveSummaries.qualify_handoff.neutral
    },
    sell_link: {
      label: "Vender produto",
      summary: funnelAdaptiveSummaries.sell_link.neutral
    },
    support_triage: {
      label: "Prestar suporte geral",
      summary: funnelAdaptiveSummaries.support_triage.neutral
    }
  };
  var funnelTextLimits = { short: 300, answer: 1e3, long: 2e3, guidance: 500, name: 120, url: 2048, roomUrl: 986 };

  // src/funnels/validation.ts
  function funnelWebUrl(value, limit = funnelTextLimits.url) {
    if (typeof value !== "string") return;
    const raw = value.trim();
    if (!raw || raw.length > funnelTextLimits.url) return;
    try {
      const url = new URL(raw);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= limit) return url.href;
    } catch {
    }
  }

  // src/catalog/catalog.ts
  function productFulfillmentLabel(kind2) {
    return kind2 === "digital" ? "Como o cliente recebe o acesso" : "Entrega ou retirada";
  }
  var productPaymentInstructionsLabel = "Como funciona o pagamento desse produto";
  var productPaymentInstructionsLimit = 1e3;
  var servicePaymentMethods = [
    "Pix",
    "Boleto",
    "Transfer\xEAncia banc\xE1ria",
    "Dinheiro",
    "Cart\xE3o de d\xE9bito",
    "Cart\xE3o de cr\xE9dito \xE0 vista",
    "Cart\xE3o de cr\xE9dito parcelado",
    "Outro"
  ];
  var servicePaymentInstructionsLimit = 1e3;
  function catalogProductPending(item) {
    const missing = [];
    const hasText = (value) => typeof value === "string" && Boolean(value.trim());
    if (!hasText(item.name)) missing.push("Nome");
    if (item.kind !== "physical" && item.kind !== "digital") missing.push("Tipo");
    if (!hasText(item.note)) missing.push("Descri\xE7\xE3o");
    if (!readCatalogPrice(item)) missing.push("Pre\xE7o");
    if (item.no_checkout_url === true) {
      if (!hasText(item.payment_instructions)) missing.push(productPaymentInstructionsLabel);
    } else if (!funnelWebUrl(item.checkout_url)) missing.push("Link de pagamento");
    if (!hasText(item.fulfillment)) missing.push(productFulfillmentLabel(item.kind));
    return missing;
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
  function usageStatus(item) {
    if (item.pending.length) return '<span class="pazo-catalog-item-status"><i class="fa-solid fa-triangle-exclamation pazo-catalog-pending" aria-hidden="true"></i><span>Informa\xE7\xF5es incompletas</span></span>';
    if (item.eligible) return '<span class="fa-solid fa-circle-check pazo-catalog-ready" role="img" aria-label="Pronto para funis" title="Pronto para funis"></span>';
    return '<span class="fa-solid fa-ban" role="img" aria-label="Fora dos funis" title="Fora dos funis"></span>';
  }
  function renderDirectory() {
    const service = kind === "service";
    const label = service ? "servi\xE7o" : "produto";
    const items = data.items.filter((item) => (!item.kind || item.kind === "service") === service).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    rows.innerHTML = items.map((item) => {
      const name = `<th scope="row" role="rowheader"><button class="pazo-funnel-name" data-catalog-id="${escapeHtml(item.id)}" type="button">${escapeHtml(item.name)}</button></th>`;
      const price = (service ? formatServicePrice(item) : formatCatalogPrice(item)) ?? "\u2014";
      const type = item.kind === "digital" ? "Digital" : "F\xEDsico";
      const details = service ? [item.duration ?? "\u2014", price] : [price, type];
      return `<tr role="row">${name}
      ${details.map((detail) => `<td role="cell">${escapeHtml(detail)}</td>`).join("")}
      <td role="cell" class="pazo-catalog-state"><div class="pazo-catalog-actions"><span class="pazo-catalog-action-status">${usageStatus(item)}</span><button type="button" class="pazo-catalog-delete" data-catalog-delete="${escapeHtml(item.id)}" aria-label="Excluir ${escapeHtml(item.name)}" title="Excluir ${label}"><i class="fa-regular fa-trash-can" aria-hidden="true"></i></button></div></td></tr>`;
    }).join("");
    table.hidden = !items.length;
    setStatus(items.length ? "" : service ? "Nenhum servi\xE7o cadastrado." : "Nenhum produto cadastrado.");
  }
  var productHelp = {
    name: "Use o nome pelo qual os clientes reconhecem o produto, de forma curta e clara.",
    description: "Descreva o que est\xE1 inclu\xEDdo e os detalhes que ajudam o cliente a decidir. Prefira frases curtas e diretas.",
    physical: "Informe se o produto est\xE1 dispon\xEDvel para entrega, retirada ou ambas. Para entrega, indique a regi\xE3o atendida, o prazo e como o frete \xE9 calculado. Para retirada, informe o local e os hor\xE1rios dispon\xEDveis.",
    digital: "Informe por onde e em quanto tempo o cliente recebe o acesso ap\xF3s a compra. Por exemplo, por e-mail ap\xF3s a confirma\xE7\xE3o do pagamento ou em uma plataforma. Inclua os passos que o cliente precisa seguir para acessar o produto."
  };
  var serviceHelp = {
    name: "Use o nome pelo qual os clientes procuram o servi\xE7o, de forma curta e clara.",
    description: "Explique o que acontece no atendimento, para quem \xE9 indicado e o que est\xE1 inclu\xEDdo. Prefira frases curtas e diretas.",
    pricing(teamStructure) {
      if (teamStructure === "solo") {
        return "Um servi\xE7o gratuito pode ser o primeiro contato do cliente com o seu trabalho, em um atendimento presencial ou online. Durante esse atendimento, voc\xEA pode apresentar um servi\xE7o pago adequado \xE0s necessidades do cliente.";
      }
      if (teamStructure === "team") {
        return "Um servi\xE7o gratuito pode ser o primeiro contato do cliente com o seu neg\xF3cio, em um atendimento presencial ou online. Durante esse atendimento, sua equipe pode apresentar um servi\xE7o pago adequado \xE0s necessidades do cliente.";
      }
      return "Um servi\xE7o gratuito pode ser o primeiro contato do cliente com o seu neg\xF3cio, em um atendimento presencial ou online. Durante esse atendimento, voc\xEA ou sua equipe podem apresentar um servi\xE7o pago adequado \xE0s necessidades do cliente.";
    }
  };
  function fieldWithHelp(name, label, help, control, icon = "?") {
    const id = `catalog-${kind}-${name}`;
    return `<div class="pazo-field">
    <div><label for="${id}">${escapeHtml(label)}</label><button type="button" class="pazo-inline-help" aria-label="${escapeHtml(`Ajuda sobre ${label.toLocaleLowerCase("pt-BR")}`)}" data-pazo-help="${escapeHtml(help)}" data-pazo-help-hover>${icon}</button></div>
    ${control(id)}
  </div>`;
  }
  function priceFields() {
    return `<div class="pazo-catalog-price-fields">
    <label class="pazo-field">Pre\xE7o<input type="text" name="price" inputmode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" maxlength="300"></label>
    <label class="pazo-field">Moeda<select name="currency">${catalogCurrencies.map((currency) => `<option>${currency}</option>`).join("")}</select></label>
  </div>`;
  }
  function numericInput(input, allowedCharacters, allowedValue) {
    let lastValue = input.value;
    input.addEventListener("beforeinput", (event) => {
      if (event.data && !allowedCharacters.test(event.data)) event.preventDefault();
    });
    input.addEventListener("input", () => {
      if (allowedValue.test(input.value)) lastValue = input.value;
      else input.value = lastValue;
    });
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
    if (kind === "product") {
      const productType = item?.kind === "digital" ? "digital" : "physical";
      return `<div class="pazo-catalog-fields">
      <label class="pazo-field">Tipo<select name="kind"><option value="physical">Produto f\xEDsico</option><option value="digital">Produto digital</option></select></label>
      ${priceFields()}
      <div class="pazo-field">
        <div class="pazo-catalog-payment-heading">
          <label for="catalog-product-checkout">Link de pagamento</label>
          <label class="pazo-checkbox-line"><input type="checkbox" name="no_checkout_url">O produto n\xE3o possui link de pagamento</label>
        </div>
        <input id="catalog-product-checkout" type="url" name="checkout_url" maxlength="2048">
        <label class="pazo-field pazo-catalog-payment-instructions" hidden>${productPaymentInstructionsLabel}<textarea name="payment_instructions" maxlength="${productPaymentInstructionsLimit}" rows="3" disabled></textarea></label>
      </div>
      ${fieldWithHelp("fulfillment", productFulfillmentLabel(productType), productHelp[productType], (id) => `<textarea id="${id}" name="fulfillment" maxlength="1000" rows="3"></textarea>`)}
    </div>`;
    }
    return `<div class="pazo-catalog-fields pazo-service-fields">
    <label class="pazo-field">Dura\xE7\xE3o em minutos<input type="text" inputmode="numeric" pattern="[0-9]{1,3}" maxlength="3" name="duration" required></label>
    <label class="pazo-field">Modalidade<select name="modality" required data-required-message="Selecione a modalidade do servi\xE7o."><option value="">Selecione</option><option value="presencial">Presencial</option><option value="online">Online</option><option value="ambos">Presencial e Online</option></select></label>
    ${fieldWithHelp("pricing", "Condi\xE7\xE3o de pagamento", serviceHelp.pricing(data.team_structure ?? window.workspaceTeamStructure?.()), (id) => `<select id="${id}" name="pricing"><option value="">Selecione</option><option value="paid">Pago</option><option value="free">Gratuito</option></select>`, "i")}
    ${priceFields()}
  </div>
  <section class="pazo-funnel-section space-y-3" data-service-payment hidden>
    <label class="pazo-field">O pagamento deste servi\xE7o \xE9 feito de forma antecipada?
      <select name="advance_payment" class="w-full max-w-md" disabled><option value="no">N\xE3o</option><option value="yes">Sim</option></select>
    </label>
    <div class="space-y-3" data-service-payment-details hidden>
      <fieldset class="space-y-2">
        <legend>Formas de pagamento antecipado</legend>
        <div class="flex flex-wrap gap-3">
          ${servicePaymentMethods.map((method) => `<label class="pazo-checkbox-line"><input type="checkbox" name="payment_methods" value="${method}"${item?.payment_methods?.includes(method) ? " checked" : ""} disabled>${method}</label>`).join("")}
        </div>
      </fieldset>
      <label class="pazo-field">Detalhe como funciona esse pagamento
        <textarea name="payment_instructions" maxlength="${servicePaymentInstructionsLimit}" rows="3"
          placeholder="Ex.: cobramos 30% por Pix para reservar. O restante \xE9 pago no dia do atendimento." disabled></textarea>
      </label>
    </div>
  </section>
  ${data.team_structure === "solo" ? "" : `<fieldset class="pazo-funnel-section space-y-2"><legend>Profissionais que atendem</legend>
    <div id="catalogProfessionals" class="pazo-catalog-options">${professionalChoices(item ? new Set(item.professional_ids) : void 0)}</div>
    ${data.agenda ? '<button id="catalogCreateProfessional" type="button" class="pazo-text-button">Cadastrar profissional</button>' : '<p class="pazo-field-hint">Habilite a Agenda em Configura\xE7\xF5es para cadastrar profissionais.</p>'}
  </fieldset>`}`;
  }
  function openEditor(item, servicePricing) {
    current = item;
    const title = node("catalogEditorHeading");
    title.textContent = item?.name ?? (kind === "service" ? "Cadastrar servi\xE7o" : "Cadastrar produto");
    const helpText = kind === "service" ? serviceHelp : productHelp;
    node("catalogFields").innerHTML = `
    ${fieldWithHelp("name", "Nome", helpText.name, (id) => `<input id="${id}" type="text" name="name" maxlength="120" required class="w-full max-w-md">`)}
    ${fieldWithHelp("note", "Descri\xE7\xE3o", helpText.description, (id) => `<textarea id="${id}" name="note" rows="3" maxlength="1000"></textarea>`)}
    ${dataFields(item)}`;
    const createProfessional = node("catalogCreateProfessional");
    createProfessional?.addEventListener("click", () => openProfessionalFromService(createProfessional));
    for (const [field, value] of Object.entries(item ?? {})) {
      const input = form.elements.namedItem(field);
      if (input && typeof value === "string") input.value = field === "duration" ? String(durationMinutes(value) ?? "") : value;
    }
    const price = form.elements.namedItem("price");
    const currency = form.elements.namedItem("currency");
    const savedPrice = item && readCatalogPrice(item);
    price.value = savedPrice?.amount.replace(".", ",") ?? "";
    currency.value = savedPrice?.currency ?? item?.currency ?? "BRL";
    numericInput(price, /^[0-9.,]+$/, /^(?:[0-9]+(?:[.,][0-9]{0,2})?)?$/);
    const productType = form.querySelector('[name="kind"]');
    if (productType) {
      const noCheckoutUrl = form.querySelector('[name="no_checkout_url"]');
      const checkoutUrl = form.querySelector('[name="checkout_url"]');
      const paymentInstructions = form.querySelector('[name="payment_instructions"]');
      noCheckoutUrl.checked = item?.no_checkout_url === true;
      const syncPayment = () => {
        checkoutUrl.disabled = noCheckoutUrl.checked;
        paymentInstructions.parentElement.hidden = paymentInstructions.disabled = !noCheckoutUrl.checked;
      };
      noCheckoutUrl.addEventListener("change", syncPayment);
      syncPayment();
      const label = form.querySelector('label[for="catalog-product-fulfillment"]');
      const help = label.parentElement.querySelector("[data-pazo-help]");
      productType.addEventListener("change", () => {
        const type = productType.value === "digital" ? "digital" : "physical";
        const text = productFulfillmentLabel(type);
        if (help.getAttribute("aria-expanded") === "true") window.pazoUI?.close();
        label.textContent = text;
        help.dataset.pazoHelp = productHelp[type];
        help.setAttribute("aria-label", `Ajuda sobre ${text.toLocaleLowerCase("pt-BR")}`);
      });
    }
    const pricing = form.elements.namedItem("pricing");
    if (pricing) {
      if (!item && servicePricing) pricing.value = servicePricing;
      const modalitySelect = form.elements.namedItem("modality");
      if (!item && modalitySelect && !modalitySelect.value) {
        if (data.service_mode === "in_person") modalitySelect.value = "presencial";
        else if (data.service_mode === "online") modalitySelect.value = "online";
      }
      const duration = form.elements.namedItem("duration");
      numericInput(duration, /^[0-9]+$/, /^[0-9]{0,3}$/);
      const priceGroup = price.closest(".pazo-catalog-price-fields");
      const advancePayment = form.querySelector('[name="advance_payment"]');
      const payment = form.querySelector("[data-service-payment]");
      const details = form.querySelector("[data-service-payment-details]");
      advancePayment.value = item?.advance_payment === true ? "yes" : "no";
      const refresh = () => {
        const free = pricing.value === "free";
        const paid = pricing.value === "paid";
        priceGroup.hidden = price.disabled = currency.disabled = free;
        price.required = paid;
        payment.hidden = advancePayment.disabled = !paid;
        details.hidden = !paid || advancePayment.value !== "yes";
        for (const field of details.querySelectorAll("input, textarea")) field.disabled = details.hidden;
        window.pazoUI?.refresh();
      };
      pricing.addEventListener("change", refresh);
      advancePayment.addEventListener("change", refresh);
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
    node("catalogDetailsHeading").textContent = service ? "Dura\xE7\xE3o" : "Pre\xE7o";
    node("catalogSecondDetailHeading").textContent = service ? "Pre\xE7o" : "Tipo";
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
      const removeButton = event.target.closest("[data-catalog-delete]");
      if (removeButton) {
        if (writing) return;
        const item2 = data?.items.find((entry) => entry.id === removeButton.dataset.catalogDelete);
        if (!item2) return;
        const service = !item2.kind || item2.kind === "service";
        const label = service ? "servi\xE7o" : "produto";
        const view = service ? "catalogo/servicos" : "catalogo/produtos";
        const version = revision;
        const workspace = scope;
        const catalogVersion = data.revision;
        void (async () => {
          if (!await confirmFunnelAction(`Excluir ${label}?`, `O ${label} \u201C${item2.name}\u201D ser\xE1 exclu\xEDdo do cat\xE1logo.`, `Excluir ${label}`, removeButton)) return;
          if (writing || version !== revision || workspace !== funnelWorkspace() || document.body.dataset.view !== view) return;
          writing = true;
          removeButton.disabled = true;
          try {
            const result = await catalogApi.remove(workspace, item2.id, catalogVersion);
            if (version !== revision || workspace !== funnelWorkspace()) return;
            storeCatalog(result);
            renderDirectory();
            if (document.body.dataset.view === view) {
              (rows.querySelector("[data-catalog-id]") ?? node(service ? "createService" : "createProduct")).focus();
            }
            showToast(service ? "Servi\xE7o exclu\xEDdo." : "Produto exclu\xEDdo.");
            void window.loadOnboarding?.();
          } catch (err) {
            if (version === revision && workspace === funnelWorkspace()) setStatus(err.message);
          } finally {
            writing = false;
            removeButton.disabled = false;
          }
        })();
        return;
      }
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
      const body = Object.fromEntries(values);
      if (values.has("no_checkout_url")) body.no_checkout_url = true;
      const advancePayment = values.get("advance_payment") === "yes";
      delete body.advance_payment;
      delete body.payment_methods;
      delete body.professional;
      const version = revision;
      const workspace = scope;
      const itemId = current?.id;
      const service = kind === "service";
      writing = true;
      save.disabled = true;
      showError();
      try {
        const pending = service ? [] : catalogProductPending(body);
        if (pending.length) {
          const confirmed = await confirmFunnelAction(
            "Informa\xE7\xF5es incompletas",
            "O produto ficar\xE1 indispon\xEDvel para uso em funis de atendimento at\xE9 que voc\xEA complete o cadastro.\n\nFalta preencher " + pending.map((field) => field.toLocaleLowerCase("pt-BR")).join(", ") + ".",
            "Salvar mesmo assim",
            save
          );
          if (!confirmed || version !== revision || workspace !== funnelWorkspace() || editor.hidden || document.body.dataset.view !== "catalogo/produtos") return;
        }
        const selectedProfessionals = data.team_structure === "solo" ? data.professionals.map((pro) => pro.id) : values.getAll("professional").map(Number);
        const result = await catalogApi.save(workspace, itemId, {
          ...body,
          revision: data.revision,
          ...service ? {
            kind: "service",
            professional_ids: selectedProfessionals,
            advance_payment: advancePayment,
            ...advancePayment ? { payment_methods: values.getAll("payment_methods") } : {}
          } : {},
          ...pending.length ? { confirm_incomplete: true } : {}
        });
        if (version !== revision || scope !== funnelWorkspace()) return;
        storeCatalog(result);
        current = result.item;
        const savedMessage = service ? "Servi\xE7o salvo." : "Produto salvo.";
        if (service && current?.pending.length) {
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
