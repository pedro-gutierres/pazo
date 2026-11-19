"use strict";
(() => {
  // src/client/crm-widgets.ts
  var localDate = (epoch) => new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short"
  }).format(epoch);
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

  // src/client/followup-page.ts
  var form = document.getElementById("followupConfigForm");
  var rows = document.getElementById("followupSteps");
  var status = document.getElementById("followupStatus");
  var base = "/api/workspace/followup";
  var week = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "S\xE1b"];
  var templates;
  var config;
  var generation = 0;
  var emptyStep = () => ({
    enabled: true,
    delay_minutes: 120,
    message_mode: "fixed",
    message_body: "",
    template_name: null,
    template_language: null,
    template_params: [],
    active_hours_start: "09:00",
    active_hours_end: "18:00",
    active_days: [1, 2, 3, 4, 5],
    allowed_stage_ids: []
  });
  function templateKey(name, language) {
    return name && language ? JSON.stringify([name, language]) : "";
  }
  function renderTemplates(step, area) {
    area.replaceChildren();
    const key = templateKey(step.template_name, step.template_language);
    const options = [{ value: "", label: "Selecione um template" }, { value: key, label: (step.template_name || "") + " \xB7 " + (step.template_language || "") }];
    if (!key || templates?.some((item) => templateKey(item.name, item.language) === key)) options.pop();
    for (const item of templates ?? []) options.push({
      value: templateKey(item.name, item.language),
      label: item.name + " \xB7 " + item.language + (item.compatible ? "" : " \xB7 incompat\xEDvel")
    });
    const control = select(options, key);
    for (const option2 of [...control.options]) {
      const template = templates?.find((item) => templateKey(item.name, item.language) === option2.value);
      if (template && !template.compatible) option2.disabled = true;
    }
    control.required = true;
    area.append(field("Template aprovado", control));
    control.addEventListener("change", () => {
      const template = templates?.find((item) => templateKey(item.name, item.language) === control.value);
      step.template_name = template?.name ?? null;
      step.template_language = template?.language ?? null;
      step.template_params = (template?.slots ?? []).map((slot) => ({ ...slot, source: "contact_name", fallback: "" }));
      renderTemplates(step, area);
    });
    const current = templates?.find((item) => templateKey(item.name, item.language) === key);
    if (current) area.append(el("p", current.preview, "pazo-field-hint"));
    else if (!templates) area.append(el("p", "Carregue os templates da WABA para alterar a sele\xE7\xE3o.", "pazo-field-hint"));
    for (const param of step.template_params) {
      const row = el("div", void 0, "crm-filters");
      const source = select([
        { value: "contact_name", label: "Nome do contato" },
        { value: "business_name", label: "Nome do neg\xF3cio" },
        { value: "fixed", label: "Texto fixo" }
      ], param.source);
      source.addEventListener("change", () => {
        param.source = source.value;
      });
      const fallback = el("input");
      fallback.maxLength = 150;
      fallback.required = true;
      fallback.value = param.fallback;
      fallback.addEventListener("input", () => {
        param.fallback = fallback.value;
      });
      row.append(field((param.component === "header" ? "Cabe\xE7alho" : "Corpo") + " {{" + param.position + "}}", source), field("Texto fixo ou alternativo", fallback));
      area.append(row);
    }
  }
  function draw() {
    if (!config || !rows) return;
    rows.replaceChildren();
    document.getElementById("followupAddStep").disabled = config.steps.length >= 5;
    if (!config.steps.length) rows.append(el("p", "Cad\xEAncia sem passos.", "pazo-field-hint"));
    for (const [index, step] of config.steps.entries()) {
      const section = el("section", void 0, "crm-card");
      section.append(el("h3", "Passo " + (index + 1), "font-bold"));
      const general = el("div", void 0, "crm-filters");
      const enabled = el("input");
      enabled.type = "checkbox";
      enabled.checked = step.enabled;
      enabled.addEventListener("change", () => {
        step.enabled = enabled.checked;
      });
      const delay = el("input");
      delay.type = "number";
      delay.min = "1";
      delay.max = "43200";
      delay.required = true;
      delay.value = String(step.delay_minutes);
      delay.addEventListener("input", () => {
        step.delay_minutes = Number(delay.value);
      });
      const mode = select([
        { value: "fixed", label: "Texto fixo \xB7 dentro de 24h" },
        { value: "ai_contextual", label: "Texto da IA \xB7 dentro de 24h" },
        { value: "meta_template", label: "Template oficial \xB7 ap\xF3s 24h" }
      ], step.message_mode);
      mode.addEventListener("change", () => {
        step.message_mode = mode.value;
        draw();
      });
      general.append(field("Ativo", enabled), field("Atraso em minutos", delay), field("Tipo de envio", mode));
      section.append(general);
      if (step.message_mode === "meta_template") {
        const parameters = el("div", void 0, "space-y-2");
        renderTemplates(step, parameters);
        section.append(parameters);
      } else {
        const body = el("textarea");
        body.required = true;
        body.rows = 3;
        body.maxLength = step.message_mode === "fixed" ? 1e3 : 400;
        body.value = step.message_body ?? "";
        body.addEventListener("input", () => {
          step.message_body = body.value;
        });
        section.append(field(step.message_mode === "fixed" ? "Texto com {{nome}} e {{negocio}}" : "Instru\xE7\xE3o breve para a IA", body));
      }
      const hours = el("div", void 0, "crm-filters");
      for (const [label, key] of [["Enviar a partir de", "active_hours_start"], ["Enviar at\xE9", "active_hours_end"]]) {
        const input = el("input");
        input.type = "time";
        input.required = true;
        input.value = step[key];
        input.addEventListener("input", () => {
          step[key] = input.value;
        });
        hours.append(field(label, input));
      }
      const days = el("fieldset", void 0, "flex flex-wrap gap-2");
      days.append(el("legend", "Dias de envio", "pazo-field-hint"));
      week.forEach((name, day) => {
        const control = el("input");
        control.type = "checkbox";
        control.checked = step.active_days.includes(day);
        control.addEventListener("change", () => {
          step.active_days = control.checked ? [...step.active_days, day] : step.active_days.filter((item) => item !== day);
        });
        const container = el("label", name, "crm-chip");
        container.insertBefore(control, container.firstChild);
        days.append(container);
      });
      const stages = el("fieldset", void 0, "flex flex-wrap gap-2");
      stages.append(el("legend", "Est\xE1gios eleg\xEDveis (sem sele\xE7\xE3o: todos os abertos)", "pazo-field-hint"));
      for (const stage of config.stages) {
        const control = el("input");
        control.type = "checkbox";
        control.checked = step.allowed_stage_ids.includes(stage.id);
        control.addEventListener("change", () => {
          step.allowed_stage_ids = control.checked ? [...step.allowed_stage_ids, stage.id] : step.allowed_stage_ids.filter((id) => id !== stage.id);
        });
        const container = el("label", stage.name, "crm-chip");
        container.insertBefore(control, container.firstChild);
        stages.append(container);
      }
      const move = (offset) => {
        const items = config.steps;
        const next = index + offset;
        if (next < 0 || next >= items.length) return;
        [items[index], items[next]] = [items[next], items[index]];
        draw();
      };
      const actions = el("div", void 0, "flex flex-wrap gap-2");
      const up = button("Subir", () => move(-1));
      up.disabled = index === 0;
      const down = button("Descer", () => move(1));
      down.disabled = index === config.steps.length - 1;
      actions.append(up, down, button("Remover passo", () => {
        config.steps.splice(index, 1);
        draw();
      }));
      section.append(hours, days, stages, actions);
      rows.append(section);
    }
  }
  var outcomes = { pending: "Pendente", processing: "Processando", sent: "Enviado", failed: "Falhou", canceled: "Cancelado" };
  var reasons = {
    contact_replied: "Contato respondeu",
    opt_out: "Descadastro",
    ai_paused: "IA pausada",
    followup_paused: "Follow-up pausado",
    configuration_changed: "Cad\xEAncia alterada",
    module_disabled: "M\xF3dulo desativado",
    outside_24h_window: "Fora da janela de envio",
    workspace_paused: "Atendimento pausado",
    stage_ineligible: "Est\xE1gio ineleg\xEDvel",
    delivery_uncertain: "Envio sem confirma\xE7\xE3o",
    history_cleared: "Hist\xF3rico limpo",
    template_unavailable: "Template indispon\xEDvel",
    response_quota: "Cota da IA atingida",
    conversation_ineligible: "Conversa ineleg\xEDvel",
    account_changed: "Conta WhatsApp alterada"
  };
  async function loadAudit() {
    const root = document.getElementById("followupAudit");
    if (!root) return;
    try {
      const data = await workspaceApi(base + "/jobs");
      const sections = [["Pr\xF3ximos disparos", data.upcoming], ["\xDAltimas execu\xE7\xF5es", data.recent]];
      root.replaceChildren();
      for (const [label, entries] of sections) {
        const items = el("section", void 0, "space-y-2");
        items.append(el("h3", label, "font-bold"));
        if (!entries.length) items.append(el("p", "Nenhum registro.", "pazo-field-hint"));
        for (const entry of entries) {
          const row = el("div", void 0, "crm-card");
          const due = entry.status === "pending" || entry.status === "processing" ? entry.next_attempt_at : entry.updated_at;
          const reason = entry.last_error || entry.cancel_reason;
          row.append(
            el("strong", entry.contact_name || "Contato"),
            el("span", outcomes[entry.status], "crm-chip"),
            el("p", localDate(due) + " \xB7 Passo " + (entry.step_position + 1) + " \xB7 " + entry.attempts + " tentativa(s)", "pazo-field-hint")
          );
          if (reason) row.append(el("p", reasons[reason] ?? reason, "pazo-field-hint"));
          items.append(row);
        }
        root.append(items);
      }
    } catch (error) {
      root.textContent = error instanceof Error ? error.message : "Falha ao carregar o hist\xF3rico.";
    }
  }
  async function loadFollowupView() {
    if (!status) return;
    const current = ++generation;
    status.textContent = "Carregando cad\xEAncia\u2026";
    try {
      const value = await workspaceApi(base + "/config");
      if (current !== generation) return;
      config = value;
      draw();
      status.textContent = "";
    } catch (error) {
      if (current === generation) status.textContent = error instanceof Error ? error.message : "Falha ao carregar.";
    }
    await loadAudit();
  }
  document.getElementById("followupAddStep")?.addEventListener("click", () => {
    if (config && config.steps.length < 5) {
      config.steps.push(emptyStep());
      draw();
    }
  });
  document.getElementById("followupLoadTemplates")?.addEventListener("click", async (event) => {
    const control = event.currentTarget;
    if (control.disabled || !status) return;
    control.disabled = true;
    status.textContent = "Carregando templates\u2026";
    try {
      const data = await workspaceApi(base + "/templates");
      templates = data.templates;
      draw();
      status.textContent = templates.length ? "Templates aprovados carregados." : "Nenhum template aprovado nesta WABA.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Falha ao consultar templates.";
    } finally {
      control.disabled = false;
    }
  });
  document.getElementById("followupRefresh")?.addEventListener("click", () => void loadAudit());
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!config || !status) return;
    const submit = event.submitter;
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    try {
      config = await workspaceApi(base + "/config", "PUT", { steps: config.steps.map((step) => ({
        ...step,
        window_mode: step.message_mode === "meta_template" ? "template_after_24h" : "within_24h"
      })) });
      draw();
      status.textContent = "Cad\xEAncia salva.";
      await loadAudit();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Falha ao salvar.";
    } finally {
      if (submit) submit.disabled = false;
    }
  });
  Object.assign(window, { loadFollowupView });
})();
