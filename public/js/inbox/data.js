"use strict";
(() => {
  // src/rules/contract.ts
  var ruleAdaptiveSummaries = {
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
  function ruleObjectiveSummary(key, teamStructure) {
    const variant = teamStructure === "solo" ? "solo" : teamStructure === "team" ? "team" : "neutral";
    return ruleAdaptiveSummaries[key][variant];
  }
  var ruleDescriptions = {
    schedule_service: {
      label: "Agendar servi\xE7o",
      summary: ruleAdaptiveSummaries.schedule_service.neutral
    },
    qualify_handoff: {
      label: "Qualificar e agendar",
      summary: ruleAdaptiveSummaries.qualify_handoff.neutral
    },
    sell_link: {
      label: "Vender produto",
      summary: ruleAdaptiveSummaries.sell_link.neutral
    },
    support_triage: {
      label: "Prestar suporte geral",
      summary: ruleAdaptiveSummaries.support_triage.neutral
    }
  };

  // src/catalog/catalog.ts
  var catalogName = (name) => name.trim().toLocaleLowerCase("pt-BR");
  function catalogItems(config) {
    return Array.isArray(config.procedure_items) ? config.procedure_items : [];
  }
  function catalogServices(config) {
    return catalogItems(config).filter((item) => Boolean(item?.id && (!item.kind || item.kind === "service")));
  }
  function professionalScope(professional, services) {
    if (professional.catalog_scope_json) {
      return JSON.parse(professional.catalog_scope_json);
    }
    let names = [];
    try {
      const raw = JSON.parse(professional.procedures_json || "[]");
      if (Array.isArray(raw)) names = raw.filter((name) => typeof name === "string" && Boolean(name.trim()));
    } catch {
    }
    return names.length ? { mode: "only", ids: services.filter((service) => names.some((name) => catalogName(name) === catalogName(service.name))).map((service) => service.id) } : { mode: "all", ids: [] };
  }
  function professionalOffers(scope, serviceId) {
    return scope.mode === "all" ? !scope.ids.includes(serviceId) : scope.ids.includes(serviceId);
  }

  // src/account/workspace-modules.ts
  var defaultWorkspaceModules = {
    agenda: true,
    crm: true,
    followup: false,
    tracking: true,
    health: false
  };

  // src/shared/business-rules.ts
  function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
  }
  function workspaceSettingsMissing(cfg, modules = defaultWorkspaceModules) {
    const missing = [];
    const teamStructure = cfg?.team_structure;
    const serviceMode = cfg?.service_mode;
    const hasPhysical = cfg?.has_physical_address;
    const hoursMode = cfg?.hours_mode;
    if (!teamStructure) missing.push("Estrutura (trabalho sozinho ou equipe)");
    if (!serviceMode) missing.push("Formato de atendimento");
    if (typeof hasPhysical !== "boolean") missing.push("Endere\xE7o f\xEDsico");
    if (teamStructure === "solo") {
      if (!hoursMode) missing.push("Como funcionam seus hor\xE1rios");
      const identityMode = cfg?.solo_identity_mode === "brand" ? "brand" : "personal";
      if (identityMode === "brand" && !hasText(cfg?.clinic_name)) {
        missing.push("Nome do neg\xF3cio / marca");
      }
      if (!hasText(cfg?.solo_profile_name)) {
        missing.push("Seu nome");
      }
      if (hoursMode === "scheduled") {
        const hasDays = Array.isArray(cfg?.schedule_days) && cfg.schedule_days.some((d) => d?.enabled) || hasText(cfg?.hours);
        if (!hasDays) missing.push("Seus hor\xE1rios de atendimento");
      }
    } else if (teamStructure === "team") {
      if (!hasText(cfg?.clinic_name)) missing.push("Nome do neg\xF3cio");
    }
    if (hasPhysical === true && !hasText(cfg?.address)) {
      missing.push("Endere\xE7o completo");
    }
    if (modules.health === true) {
      if (teamStructure !== "solo" && !hasText(cfg?.doctor_name)) {
        missing.push("Respons\xE1vel t\xE9cnico");
      }
      if (!hasText(cfg?.doctor_cro)) {
        missing.push("Registro profissional (CRO/CRM)");
      }
    }
    return missing;
  }

  // src/shared/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  function connectionTab(channel) {
    return channel + "-conexao";
  }
  function conversationTab(channel) {
    return channel === "instagram" ? "conversas/instagram" : "conversas";
  }
  function accountOverviewPath(userSlug) {
    return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : "/home";
  }
  var retiredParameterTabs = /* @__PURE__ */ new Set(["config", "whatsapp-parametros", "instagram-parametros", "funis/whatsapp", "funis/instagram", "regras/whatsapp", "regras/instagram"]);
  function isRetiredParameterTab(tab) {
    return retiredParameterTabs.has(tab);
  }
  function canonicalDashboardTab(tab) {
    switch (tab) {
      case "offers":
        return "catalogo/produtos";
      case "painel":
      case "attendance-base":
      case "funis":
        return "regras";
      case "atendimento-ia":
        return "ativacao";
      default:
        return tab;
    }
  }

  // src/shared/http.ts
  function escapeHtml(value) {
    if (value == null) return "";
    return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/client/chat-api.ts
  var base = (channel) => `/api/channels/${channel}/conversations`;
  var conversationPath = (channel, id) => `${base(channel)}/${encodeURIComponent(id)}`;
  var chatApi = {
    list: (channel = "whatsapp") => fetch(base(channel)),
    messages: (id, channel = "whatsapp", before) => fetch(`${conversationPath(channel, id)}/messages${before ? "?before=" + before : ""}`),
    contacts: (q) => fetch(`${base("whatsapp")}/contacts?${new URLSearchParams({ q })}`),
    openContact: (contactId) => fetch(`${base("whatsapp")}/contacts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contact_id: contactId })
    }),
    conversion: (id, value, notes, key, expectedCount, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/conversion`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ value, notes, expected_count: expectedCount })
    }),
    sync: ({ conversationId, lastId = 0, activeMessageId = 0 }, channel = "whatsapp") => {
      const query = new URLSearchParams({
        active_conversation_id: conversationId || "",
        last_id: String(lastId),
        active_msg_id: String(activeMessageId)
      });
      return fetch(`${base(channel)}/sync?${query}`);
    },
    send: (id, input, channel = "whatsapp") => {
      if (typeof input !== "string") {
        const body = new FormData();
        body.set("file", input);
        return fetch(`${conversationPath(channel, id)}/send`, { method: "POST", body });
      }
      return fetch(`${conversationPath(channel, id)}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: input })
      });
    },
    pause: (id, paused, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/pause`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused })
    }),
    clear: (id, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/clear`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    })
  };

  // src/client/config-api.ts
  var business = "/api/business/config";
  var channelPath = (channel) => `/api/channels/${channel}/config`;
  var patch = (url, value, workspace) => fetch(url, {
    method: "PATCH",
    headers: { "content-type": "application/json", ...workspace ? { "X-Workspace-Slug": workspace } : {} },
    body: JSON.stringify(value)
  });
  var configApi = {
    business: () => fetch(business),
    channel: (channel, workspace) => fetch(channelPath(channel), { headers: { "X-Workspace-Slug": workspace } }),
    saveBusiness: (value) => patch(business, value),
    saveChannel: (channel, value, workspace) => patch(channelPath(channel), value, workspace)
  };

  // src/client/index.ts
  window.pazoData = Object.freeze({
    chat: chatApi,
    config: configApi,
    catalogServices,
    professionalOffers,
    professionalScope,
    ruleObjectiveSummary,
    workspaceSettingsMissing,
    escapeHtml,
    navigation: { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab }
  });
  window.escapeHtml = escapeHtml;
})();
