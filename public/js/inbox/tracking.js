"use strict";
(() => {
  // src/crm/tracking-contract.ts
  var defaultCapiEvents = {
    lead_on_ad_message: true,
    qualified_on_handoff: true,
    schedule_on_appointment: false,
    purchase_manual: true
  };

  // src/client/tracking-page.ts
  var base = "/api/workspace/tracking";
  var hooksPath = "/api/workspace/webhooks";
  var metaForm = document.getElementById("trackingMetaForm");
  var rulesForm = document.getElementById("trackingRulesForm");
  var ruleList = document.getElementById("trackingRuleList");
  var hookForm = document.getElementById("trackingHookForm");
  var testForm = document.getElementById("trackingMetaTestForm");
  var testDialog = document.getElementById("trackingMetaTestDialog");
  var status = document.getElementById("trackingStatus");
  var testStatus = document.getElementById("trackingTestStatus");
  var eventFlags = Object.keys(defaultCapiEvents);
  var statusLabel = { pending: "Pendente", failed: "Falhou", sent: "Enviado" };
  var dateFormat = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
  var state;
  var editingHook;
  var loadingVersion = 0;
  function field(form, name) {
    const item = form.elements.namedItem(name);
    if (!(item instanceof HTMLInputElement || item instanceof HTMLSelectElement)) throw new Error("Campo indispon\xEDvel.");
    return item;
  }
  async function api(path, method = "GET", body) {
    const response = await fetch(path, {
      method,
      ...body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "A opera\xE7\xE3o n\xE3o foi conclu\xEDda.");
    return data;
  }
  async function act(button, task, message = status) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    message.textContent = "";
    try {
      await task();
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : "A opera\xE7\xE3o n\xE3o foi conclu\xEDda.";
    } finally {
      if (button) button.disabled = false;
    }
  }
  function setDoubleCount() {
    document.getElementById("trackingDoubleCount").hidden = !(field(metaForm, "lead_on_ad_message").checked && field(metaForm, "schedule_on_appointment").checked);
  }
  function renderMeta(data) {
    field(metaForm, "meta_capi_enabled").checked = data.meta_capi_enabled;
    for (const name of ["meta_dataset_id", "meta_page_id", "meta_test_event_code"]) {
      field(metaForm, name).value = data[name] ?? "";
    }
    field(metaForm, "meta_access_token").value = "";
    document.getElementById("trackingTokenStatus").textContent = data.has_meta_token ? "Token salvo" : "";
    for (const flag of eventFlags) field(metaForm, flag).checked = data.capi_events[flag];
    setDoubleCount();
  }
  function ruleLimit() {
    document.getElementById("trackingAddRule").disabled = ruleList.childElementCount >= 30;
  }
  function appendRule(rule) {
    const row = document.createElement("div");
    row.className = "grid gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700 sm:grid-cols-2 lg:grid-cols-4";
    row.dataset.ruleId = rule.id;
    for (const [key, title, size] of [["matchText", "Frase ou c\xF3digo", 200], ["sourceLabel", "Origem", 100], ["campaignLabel", "Campanha", 100]]) {
      const label = document.createElement("label");
      label.className = "pazo-field";
      label.textContent = title;
      const input = document.createElement("input");
      input.name = key;
      input.required = true;
      input.maxLength = size;
      input.value = rule[key];
      label.append(input);
      row.append(label);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remover regra";
    remove.className = "pazo-text-button self-end";
    remove.addEventListener("click", () => {
      row.remove();
      ruleLimit();
    });
    row.append(remove);
    ruleList.append(row);
    ruleLimit();
  }
  function editHook(hook) {
    editingHook = hook?.id;
    hookForm.reset();
    document.getElementById("trackingHookFormHeading").textContent = hook ? "Editar webhook" : "Novo webhook";
    document.getElementById("trackingSecretStatus").textContent = hook?.has_secret ? "Segredo salvo" : "";
    document.getElementById("trackingRemoveSecretLabel").hidden = !hook?.has_secret;
    field(hookForm, "name").value = hook?.name ?? "";
    field(hookForm, "url").value = hook?.url ?? "";
    field(hookForm, "active").checked = hook?.active ?? true;
    for (const input of eventInputs()) {
      input.checked = Boolean(hook?.events.includes(input.value));
    }
    hookForm.hidden = false;
    field(hookForm, "name").focus();
  }
  function eventInputs() {
    return [...hookForm.getElementsByTagName("input")].filter((input) => input.name === "events");
  }
  function hideHookForm() {
    editingHook = void 0;
    hookForm.reset();
    hookForm.hidden = true;
  }
  function actionButton(label, work) {
    const button = document.createElement("button");
    button.className = "pazo-secondary";
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => work(button));
    return button;
  }
  function renderHooks(data) {
    const list = document.getElementById("trackingHookList");
    list.replaceChildren();
    document.getElementById("trackingNewHook").disabled = data.webhooks.length >= 5;
    if (!data.webhooks.length) list.textContent = "Nenhum webhook configurado.";
    for (const hook of data.webhooks) {
      const card = document.createElement("article");
      card.className = "space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700";
      const title = document.createElement("h3");
      title.className = "font-semibold";
      title.textContent = hook.name;
      const address = document.createElement("p");
      address.className = "break-all text-xs text-neutral-500 dark:text-neutral-400";
      address.textContent = hook.url;
      const events = document.createElement("p");
      events.className = "text-xs";
      events.textContent = (hook.active ? "Ativo" : "Pausado") + " \xB7 " + hook.events.join(", ");
      const actions = document.createElement("div");
      actions.className = "flex flex-wrap gap-2";
      const path = hooksPath + "/" + encodeURIComponent(hook.id);
      actions.append(
        actionButton("Editar", () => editHook(hook)),
        actionButton(hook.active ? "Pausar" : "Ativar", (button) => void act(button, async () => {
          await api(path, "PATCH", { active: !hook.active });
          await refreshHooks();
          status.textContent = hook.active ? "Webhook pausado." : "Webhook ativado.";
        })),
        actionButton("Enviar teste", (button) => void act(button, async () => {
          const result = await api(path + "/test", "POST");
          await refreshLogs();
          status.textContent = testMessage(result);
        })),
        actionButton("Excluir", (button) => void act(button, async () => {
          if (!await window.pazoUI.confirmAction({
            title: "Excluir webhook?",
            message: "O webhook \u201C" + hook.name + "\u201D ser\xE1 exclu\xEDdo.",
            action: "Excluir webhook",
            danger: true,
            opener: button
          })) return;
          await api(path, "DELETE");
          if (editingHook === hook.id) hideHookForm();
          await refreshHooks();
          status.textContent = "Webhook exclu\xEDdo.";
        }))
      );
      card.append(title, address, events, actions);
      list.append(card);
    }
  }
  function renderLogs(data) {
    const list = document.getElementById("trackingDeliveryList");
    list.replaceChildren();
    document.getElementById("trackingDeliveryTable").hidden = !data.deliveries.length;
    document.getElementById("trackingNoDeliveries").hidden = Boolean(data.deliveries.length);
    for (const delivery of data.deliveries) {
      const row = document.createElement("tr");
      row.className = "border-t border-neutral-200 dark:border-neutral-700";
      const timestamp = /* @__PURE__ */ new Date(delivery.created_at.replace(" ", "T") + "Z");
      const target = delivery.kind === "meta_capi" ? "Meta CAPI" : data.webhooks.find((hook) => hook.id === delivery.target_id)?.name || "Webhook";
      for (const value of [
        Number.isNaN(timestamp.valueOf()) ? "\u2014" : dateFormat.format(timestamp),
        target,
        delivery.event_name + (delivery.is_test ? " \xB7 teste" : ""),
        statusLabel[delivery.status],
        delivery.http_status ?? "\u2014",
        delivery.response_excerpt || delivery.error_code || "\u2014"
      ]) {
        const cell = document.createElement("td");
        cell.className = "p-2 align-top break-words";
        cell.textContent = String(value);
        row.append(cell);
      }
      list.append(row);
    }
  }
  async function refreshLogs() {
    const data = await api(base);
    if (state) state.deliveries = data.deliveries;
    renderLogs(data);
  }
  async function refreshHooks() {
    const data = await api(base);
    if (state) {
      state.webhooks = data.webhooks;
      state.deliveries = data.deliveries;
    }
    renderHooks(data);
    renderLogs(data);
  }
  async function loadTrackingView() {
    const version = ++loadingVersion;
    status.textContent = "Carregando integra\xE7\xF5es\u2026";
    try {
      const data = await api(base);
      if (version !== loadingVersion) return;
      state = data;
      renderMeta(data);
      ruleList.replaceChildren();
      data.text_rules.forEach(appendRule);
      ruleLimit();
      hideHookForm();
      renderHooks(data);
      renderLogs(data);
      status.textContent = "";
    } catch (error) {
      if (version === loadingVersion) status.textContent = error instanceof Error ? error.message : "Falha ao carregar integra\xE7\xF5es.";
    }
  }
  function testMessage(result) {
    const description = result.delivery?.response_excerpt || result.delivery?.error_code;
    return (result.success ? "Teste enviado." : "O teste falhou.") + (description ? " " + description : "");
  }
  async function openMetaTest() {
    if (!state?.meta_test_event_code || !state.meta_dataset_id || !state.has_meta_token) {
      throw new Error("Salve o Dataset ID, o token e o Test Event Code antes de testar.");
    }
    const select = testForm.getElementsByTagName("select")[0];
    const data = await api("/api/channels/whatsapp/conversations");
    select.replaceChildren(new Option("Selecione uma conversa", ""));
    const minimum = Date.now() - 7 * 86400 * 1e3;
    for (const conversation of data.conversations) {
      const hasClick = conversation.has_ctwa_clid && conversation.attributed_at && Date.parse(conversation.attributed_at) >= minimum;
      const fallback = state.meta_page_id && /^[1-9]\d{7,14}$/.test(conversation.external_contact_id);
      if (hasClick || fallback) select.add(new Option(conversation.contact_name ?? conversation.external_contact_id, conversation.id));
    }
    testStatus.textContent = select.options.length > 1 ? "" : "Nenhuma conversa eleg\xEDvel para teste.";
    testDialog.showModal();
  }
  if (metaForm && rulesForm && hookForm && testForm) {
    metaForm.addEventListener("change", setDoubleCount);
    metaForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void act(event.submitter, async () => {
        const data = await api(base, "PATCH", {
          meta_capi_enabled: field(metaForm, "meta_capi_enabled").checked,
          meta_dataset_id: field(metaForm, "meta_dataset_id").value.trim(),
          meta_page_id: field(metaForm, "meta_page_id").value.trim(),
          meta_test_event_code: field(metaForm, "meta_test_event_code").value.trim(),
          meta_access_token: field(metaForm, "meta_access_token").value.trim(),
          capi_events: Object.fromEntries(eventFlags.map((flag) => [flag, field(metaForm, flag).checked]))
        });
        state = data;
        renderMeta(data);
        renderLogs(data);
        status.textContent = "Configura\xE7\xE3o da Meta salva.";
      });
    });
    rulesForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void act(event.submitter, async () => {
        const rules = [...ruleList.children].map((row) => ({
          id: row.getAttribute("data-rule-id"),
          ...Object.fromEntries([...row.getElementsByTagName("input")].map((input) => [input.name, input.value.trim()]))
        }));
        await api(base, "PATCH", { text_rules: rules });
        status.textContent = "Regras de rastreamento salvas.";
      });
    });
    hookForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void act(event.submitter, async () => {
        const id = editingHook;
        await api(id ? hooksPath + "/" + encodeURIComponent(id) : hooksPath, id ? "PATCH" : "POST", {
          name: field(hookForm, "name").value.trim(),
          url: field(hookForm, "url").value.trim(),
          active: field(hookForm, "active").checked,
          secret: field(hookForm, "remove_secret").checked ? null : field(hookForm, "secret").value.trim(),
          events: eventInputs().filter((input) => input.checked).map((input) => input.value)
        });
        hideHookForm();
        await refreshHooks();
        status.textContent = "Webhook salvo.";
      });
    });
    testForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void act(event.submitter, async () => {
        const result = await api(base + "/capi-test", "POST", {
          conversation_id: field(testForm, "conversation_id").value
        });
        testStatus.textContent = testMessage(result);
        await refreshLogs();
      }, testStatus);
    });
    document.getElementById("trackingAddRule")?.addEventListener("click", () => {
      if (ruleList.childElementCount < 30) appendRule({ id: crypto.randomUUID(), matchText: "", sourceLabel: "", campaignLabel: "" });
    });
    document.getElementById("trackingNewHook")?.addEventListener("click", () => editHook());
    document.getElementById("trackingCancelHook")?.addEventListener("click", hideHookForm);
    document.getElementById("trackingReloadLogs")?.addEventListener("click", (event) => {
      void act(event.currentTarget, refreshLogs);
    });
    document.getElementById("trackingMetaTestOpen")?.addEventListener("click", (event) => {
      void act(event.currentTarget, openMetaTest);
    });
    document.getElementById("trackingMetaTestClose")?.addEventListener("click", () => testDialog.close());
    Object.assign(window, { loadTrackingView });
  }
})();
