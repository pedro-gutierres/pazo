"use strict";
(() => {
  // src/client/crm-widgets.ts
  var money = (cents) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
  function el(name, text, classes) {
    const element = document.createElement(name);
    if (text !== void 0) element.textContent = text;
    if (classes) element.className = classes;
    return element;
  }
  function field(label, control) {
    const element = el("label", label, "pazo-field");
    element.appendChild(control);
    return element;
  }
  function button(text, action, primary = false) {
    const element = el("button", text, primary ? "pazo-primary" : "pazo-secondary");
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }
  function select(options, initial = "") {
    const element = el("select");
    for (const item of options) element.add(option(item.label, item.value));
    element.value = initial;
    return element;
  }
  function option(label, value) {
    const element = el("option", label);
    element.value = value;
    return element;
  }
  async function workspaceApi(path, method = "GET", data, key) {
    const result = await fetch(path, {
      method,
      headers: { ...data ? { "content-type": "application/json" } : {}, ...key ? { "Idempotency-Key": key } : {} },
      ...data ? { body: JSON.stringify(data) } : {}
    });
    const value = await result.json();
    if (!result.ok) throw new Error(value.error || "A opera\xE7\xE3o n\xE3o foi conclu\xEDda.");
    return value;
  }
  function editOpportunity(card, stages, reasons, save, destination = card.stage_id) {
    const form = el("form", void 0, "space-y-3");
    const stage = select(stages.map((item) => ({ value: item.id, label: item.name })), destination);
    const estimate = el("input");
    estimate.type = "number";
    estimate.min = "0";
    estimate.step = "0.01";
    estimate.className = "w-full max-w-[12rem]";
    estimate.value = card.deal_value_cents === null ? "" : String(card.deal_value_cents / 100);
    const choices = [.../* @__PURE__ */ new Set([...reasons, ...card.lost_reason ? [card.lost_reason] : []])];
    const reason = select([{ value: "", label: "Selecione um motivo" }, ...choices.map((item) => ({ value: item, label: item }))], card.lost_reason ?? "");
    const lossNotes = el("textarea");
    lossNotes.maxLength = 500;
    lossNotes.rows = 2;
    lossNotes.value = card.lost_notes ?? "";
    const tags = el("input");
    tags.value = card.tags.map((tag) => tag.name).join(", ");
    tags.maxLength = 1300;
    const record = el("input");
    record.type = "checkbox";
    const value = el("input");
    value.type = "number";
    value.min = "0.01";
    value.step = "0.01";
    value.className = "w-full max-w-[12rem]";
    value.value = estimate.value;
    const gain = el("section", void 0, "space-y-2");
    const estimateField = field("Valor estimado em R$", estimate);
    const lostFields = el("div", void 0, "space-y-2");
    lostFields.append(field("Motivo da perda", reason), field("Observa\xE7\xE3o da perda", lossNotes));
    let saleValue;
    if (card.sale_count) gain.append(el("p", "Vendas registradas \xB7 " + money(card.sales_total_cents), "pazo-field-hint"));
    else {
      saleValue = field("Valor da venda em R$", value);
      gain.append(field("Registrar esta venda ao fechar", record), saleValue);
    }
    const update = () => {
      const kind = stages.find((item) => item.id === stage.value)?.kind;
      estimateField.hidden = kind !== "open";
      lostFields.hidden = kind !== "lost";
      gain.hidden = kind !== "won";
      reason.required = kind === "lost";
      value.required = kind === "won" && record.checked;
      if (saleValue) saleValue.hidden = !value.required;
    };
    stage.addEventListener("change", update);
    record.addEventListener("change", update);
    update();
    const submit = el("button", "Salvar altera\xE7\xF5es", "pazo-primary");
    submit.type = "submit";
    const status2 = el("p", "", "pazo-field-hint");
    status2.setAttribute("role", "status");
    form.append(field("Est\xE1gio", stage), estimateField, lostFields, gain, field("Tags separadas por v\xEDrgulas", tags), submit, status2);
    let saleRequest;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const kind = stages.find((item) => item.id === stage.value)?.kind;
      const body = {
        stage_id: stage.value,
        tags: tags.value.split(",").map((name) => name.trim()).filter(Boolean),
        ...kind === "open" ? { deal_value_cents: estimate.value === "" ? null : Math.round(Number(estimate.value) * 100) } : {},
        ...kind === "lost" ? { lost_reason: reason.value, lost_notes: lossNotes.value } : {},
        ...kind === "won" && record.checked && !card.sale_count ? { record_sale: true, sale_value: Number(value.value) } : {}
      };
      if ("sale_value" in body && (!saleRequest || saleRequest.amount !== body.sale_value)) saleRequest = { amount: body.sale_value, key: crypto.randomUUID() };
      submit.disabled = true;
      status2.textContent = "";
      try {
        await save(body, "record_sale" in body ? saleRequest?.key : void 0);
      } catch (error) {
        status2.textContent = error instanceof Error ? error.message : "Falha ao salvar.";
      } finally {
        submit.disabled = false;
      }
    });
    return form;
  }

  // src/client/crm-page.ts
  var filters = document.getElementById("crmFilters");
  var board = document.getElementById("crmBoard");
  var status = document.getElementById("crmStatus");
  var dialog = document.getElementById("crmDialog");
  var mode = "kanban";
  var page = 1;
  var stagePages = /* @__PURE__ */ new Map();
  var current;
  var requestSeq = 0;
  function openDialog(title, content) {
    if (!dialog) return;
    document.getElementById("crmDialogTitle").textContent = title;
    document.getElementById("crmDialogContent").replaceChildren(content);
    if (!dialog.open) dialog.showModal();
  }
  function edit(card, target) {
    if (!current) return;
    const editor = editOpportunity(card, current.stages, current.lost_reasons, async (data, key) => {
      await workspaceApi("/api/channels/" + encodeURIComponent(card.channel) + "/conversations/" + encodeURIComponent(card.id) + "/crm", "PATCH", data, key);
      dialog?.close();
      await reload();
    }, target);
    openDialog(card.contact_name || card.external_contact_id || "Oportunidade", editor);
  }
  function cardElement(card) {
    const item = el("article", void 0, "crm-card");
    item.draggable = mode === "kanban";
    item.addEventListener("dragstart", (event) => {
      event.dataTransfer?.setData("text/plain", card.id);
    });
    item.append(el("strong", card.contact_name || card.external_contact_id || "Contato"));
    const channel = card.channel;
    if (channel === "whatsapp" || channel === "instagram") {
      const badge = el("span", void 0, "pazo-channel-pill");
      badge.dataset.channelTheme = channel;
      const icon = el("i", void 0, "fa-brands fa-" + channel);
      icon.setAttribute("aria-hidden", "true");
      badge.append(icon, document.createTextNode(channel === "instagram" ? "Instagram" : "WhatsApp"));
      item.append(badge);
    }
    const stage = current?.stages.find((entry) => entry.id === card.stage_id);
    if (mode === "list") item.append(el("p", stage?.name ?? "\u2014", "pazo-field-hint"));
    const source = card.attribution_campaign || (card.attribution_source === "meta_ctwa" ? "An\xFAncio Meta" : card.attribution_source === "organic" ? "Org\xE2nica" : "");
    if (source) item.append(el("span", source, "crm-chip"));
    item.append(el("p", card.stage_kind === "won" && !card.sale_count ? "Sem venda registrada" : money(card.display_value_cents ?? 0), "pazo-field-hint"));
    if (card.lost_reason) item.append(el("p", card.lost_reason, "pazo-field-hint"));
    if (card.tags.length) {
      const chips = el("div", void 0, "flex flex-wrap gap-1");
      for (const tag of card.tags) chips.append(el("span", tag.name + (tag.applied_by === "ai" ? " \xB7 IA" : ""), "crm-chip"));
      item.append(chips);
    }
    const actions = el("div", void 0, "flex flex-wrap gap-2");
    actions.append(button("Editar", () => edit(card)));
    if (channel === "whatsapp" || channel === "instagram") actions.append(button("Abrir chat", () => void window.openCrmChat?.(card.id, channel)));
    item.append(actions);
    return item;
  }
  function query(currentPage) {
    const params = new URLSearchParams();
    if (filters) {
      for (const [key, value] of new FormData(filters)) if (typeof value === "string" && value) params.set(key, value);
    }
    if (!currentAccess?.modules?.tracking) params.delete("source");
    params.set("page", String(currentPage));
    if (mode === "kanban") {
      params.set("view", "kanban");
      params.set("stage_pages", JSON.stringify(Object.fromEntries(stagePages)));
    }
    return "/api/workspace/crm/pipeline?" + params;
  }
  async function reload() {
    if (!board || !status || !filters) return;
    const seq = ++requestSeq;
    status.textContent = "Carregando funil\u2026";
    try {
      const result = await workspaceApi(query(mode === "list" ? page : 1));
      const columns = mode === "kanban" ? result.stages.map((stage) => {
        const stagePage = stagePages.get(stage.id) ?? 1;
        const count = result.totals.find((row) => row.stage_id === stage.id)?.count ?? 0;
        const cards = result.cards.filter((card) => card.stage_id === stage.id);
        return { stage, stagePage, count, cards };
      }) : [];
      if (seq !== requestSeq) return;
      current = result;
      const tag = filters.getElementsByTagName("select")[0];
      const chosen = tag.value;
      tag.replaceChildren(option("Todas", ""), ...result.tags.map((item) => option(item.name, item.id)));
      tag.value = result.tags.some((item) => item.id === chosen) ? chosen : "";
      document.getElementById("crmSourceFilter").hidden = currentAccess?.modules?.tracking !== true;
      document.getElementById("crmKanban").setAttribute("aria-pressed", String(mode === "kanban"));
      document.getElementById("crmList").setAttribute("aria-pressed", String(mode === "list"));
      board.className = mode === "kanban" ? "crm-board" : "space-y-3";
      board.replaceChildren();
      const paging = document.getElementById("crmPaging");
      paging.replaceChildren();
      if (mode === "list") {
        for (const card of result.cards) board.append(cardElement(card));
        const total = result.totals.reduce((sum, row) => sum + row.count, 0);
        if (!total) board.append(el("p", "Nenhuma oportunidade encontrada.", "pazo-field-hint"));
        const summary = el("div", void 0, "flex flex-wrap gap-2");
        for (const stage of result.stages) summary.append(el("span", stage.name + " \xB7 " + money(result.totals.find((row) => row.stage_id === stage.id)?.value_cents ?? 0), "crm-chip"));
        board.insertBefore(summary, board.firstChild);
        renderPaging(paging, page, total, result.page_size, (next) => {
          page = next;
          void reload();
        });
      } else {
        const visible = new Map(columns.flatMap((column) => column.cards.map((card) => [card.id, card])));
        for (const { stage, stagePage, count, cards } of columns) {
          const column = el("section", void 0, "crm-column");
          const heading = el("header", void 0, "crm-column-heading");
          const name = el("h2", stage.name, "font-bold");
          heading.style.borderColor = stage.color;
          heading.append(name, el("p", count + " \xB7 " + money(result.totals.find((row) => row.stage_id === stage.id)?.value_cents ?? 0), "pazo-field-hint"));
          column.append(heading);
          for (const card of cards) column.append(cardElement(card));
          if (!count) column.append(el("p", "Sem oportunidades", "pazo-field-hint"));
          renderPaging(column, stagePage, count, result.page_size, (next) => {
            stagePages.set(stage.id, next);
            void reload();
          });
          column.addEventListener("dragover", (event) => event.preventDefault());
          column.addEventListener("drop", (event) => {
            event.preventDefault();
            const card = visible.get(event.dataTransfer?.getData("text/plain"));
            if (card && card.stage_id !== stage.id) edit(card, stage.id);
          });
          board.append(column);
        }
      }
      status.textContent = "";
    } catch (error) {
      if (seq === requestSeq) status.textContent = error instanceof Error ? error.message : "N\xE3o foi poss\xEDvel carregar o funil.";
    }
  }
  function renderPaging(root, currentPage, count, pageSize, change) {
    if (count <= pageSize && currentPage === 1) return;
    const row = el("div", void 0, "flex flex-wrap gap-2");
    const previous = button("Anterior", () => change(currentPage - 1));
    previous.disabled = currentPage === 1;
    const next = button("Pr\xF3xima", () => change(currentPage + 1));
    next.disabled = currentPage * pageSize >= count;
    row.append(previous, next);
    root.append(row);
  }
  function manageStages() {
    if (!current) return;
    const existing = current;
    const draft = existing.stages.map((stage) => ({ ...stage }));
    const removed = [];
    const targets = {};
    const form = el("form", void 0, "space-y-3");
    const rows = el("div", void 0, "space-y-3");
    const status2 = el("p", "", "pazo-field-hint");
    status2.setAttribute("role", "status");
    const draw = () => {
      rows.replaceChildren();
      draft.forEach((stage, index) => {
        const row = el("div", void 0, "crm-card");
        const name = el("input");
        name.required = true;
        name.maxLength = 70;
        name.value = stage.name;
        name.addEventListener("input", () => {
          stage.name = name.value;
        });
        const type = select([{ value: "open", label: "Aberto" }, { value: "won", label: "Ganho" }, { value: "lost", label: "Perdido" }], stage.kind);
        type.disabled = Boolean(stage.id);
        type.addEventListener("change", () => {
          stage.kind = type.value;
          if (stage.kind !== "open") {
            stage.is_default_initial = 0;
            stage.is_system_booking = 0;
          }
          draw();
        });
        const color = el("input");
        color.type = "color";
        color.className = "w-16";
        color.value = stage.color;
        color.addEventListener("input", () => {
          stage.color = color.value;
        });
        row.append(field("Nome", name), field("Tipo", type), field("Cor", color));
        if (stage.kind === "open") for (const [label, prop] of [["Est\xE1gio inicial", "is_default_initial"], ["Est\xE1gio de agendamento", "is_system_booking"]]) {
          const control = el("input");
          control.type = "checkbox";
          control.checked = Boolean(stage[prop]);
          control.addEventListener("change", () => {
            draft.forEach((item) => {
              item[prop] = item === stage && control.checked ? 1 : 0;
            });
            draw();
          });
          row.append(field(label, control));
        }
        const move = (offset) => {
          const next = index + offset;
          if (next < 0 || next >= draft.length) return;
          [draft[index], draft[next]] = [draft[next], draft[index]];
          draw();
        };
        const actions = el("div", void 0, "flex flex-wrap gap-2");
        const up = button("Subir", () => move(-1));
        up.disabled = index === 0;
        const down = button("Descer", () => move(1));
        down.disabled = index === draft.length - 1;
        actions.append(up, down, button("Remover", () => {
          draft.splice(index, 1);
          if (stage.id) removed.push(stage);
          draw();
        }));
        row.append(actions);
        rows.append(row);
      });
      for (const stage of removed) {
        const to = select([{ value: "", label: "Sem destino, se estiver vazio" }, ...draft.filter((item) => item.kind === stage.kind && item.id).map((item) => ({ value: item.id, label: item.name }))], targets[stage.id] || "");
        to.addEventListener("change", () => {
          targets[stage.id] = to.value;
        });
        rows.append(field("Destino de " + stage.name, to));
      }
    };
    const saveButton = el("button", "Salvar est\xE1gios", "pazo-primary");
    saveButton.type = "submit";
    form.append(rows, button("Novo est\xE1gio", () => {
      if (draft.length < 30) {
        draft.push({ id: "", name: "", kind: "open", color: "#64748b", is_default_initial: 0, is_system_booking: 0 });
        draw();
      }
    }), saveButton, status2);
    draw();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saveButton.disabled) return;
      saveButton.disabled = true;
      try {
        await workspaceApi("/api/workspace/crm/stages", "PUT", {
          revision: existing.revision,
          stages: draft.map((stage) => ({ ...stage, id: stage.id || void 0, is_default_initial: Boolean(stage.is_default_initial), is_system_booking: Boolean(stage.is_system_booking) })),
          target_stage_ids: Object.fromEntries(Object.entries(targets).filter(([, value]) => value))
        });
        dialog?.close();
        await reload();
      } catch (error) {
        status2.textContent = error instanceof Error ? error.message : "Falha ao salvar.";
      } finally {
        saveButton.disabled = false;
      }
    });
    openDialog("Gerenciar est\xE1gios", form);
  }
  function manageLoss() {
    if (!current) return;
    const form = el("form", void 0, "space-y-3");
    const notes = el("textarea");
    notes.rows = 6;
    notes.value = current.lost_reasons.join("\n");
    const submit = el("button", "Salvar motivos", "pazo-primary");
    submit.type = "submit";
    const status2 = el("p", "", "pazo-field-hint");
    status2.setAttribute("role", "status");
    form.append(field("Um motivo por linha", notes), submit, status2);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        await workspaceApi("/api/workspace/crm/lost-reasons", "PUT", { lost_reasons: notes.value.split("\n").map((item) => item.trim()).filter(Boolean) });
        dialog?.close();
        await reload();
      } catch (error) {
        status2.textContent = error instanceof Error ? error.message : "Falha ao salvar.";
      } finally {
        submit.disabled = false;
      }
    });
    openDialog("Motivos de perda", form);
  }
  filters?.addEventListener("submit", (event) => {
    event.preventDefault();
    page = 1;
    stagePages = /* @__PURE__ */ new Map();
    void reload();
  });
  document.getElementById("crmKanban")?.addEventListener("click", () => {
    mode = "kanban";
    void reload();
  });
  document.getElementById("crmList")?.addEventListener("click", () => {
    mode = "list";
    void reload();
  });
  document.getElementById("crmManageStages")?.addEventListener("click", manageStages);
  document.getElementById("crmManageLoss")?.addEventListener("click", manageLoss);
  document.getElementById("crmDialogClose")?.addEventListener("click", () => dialog?.close());
  Object.assign(window, { loadCrmView: reload });
})();
