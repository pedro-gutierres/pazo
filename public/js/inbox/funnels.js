"use strict";
(() => {
  // src/client/catalog-api.ts
  async function request(workspace2, path2, init) {
    const response = await fetch("/api/catalog" + path2, {
      ...init,
      headers: { "content-type": "application/json", "X-Workspace-Slug": workspace2 }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel acessar o cat\xE1logo.");
    return data;
  }
  var catalogApi = {
    list: (workspace2) => request(workspace2, ""),
    save: (workspace2, id, data) => request(
      workspace2,
      id ? "/" + encodeURIComponent(id) : "",
      { method: id ? "PATCH" : "POST", body: JSON.stringify(data) }
    ),
    remove: (workspace2, id, revision) => request(
      workspace2,
      "/" + encodeURIComponent(id),
      { method: "DELETE", body: JSON.stringify({ revision }) }
    )
  };

  // src/catalog-price.ts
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

  // src/funnel-contract.ts
  var funnelObjectives = ["schedule_paid", "schedule_free", "qualify_handoff", "sell_link", "support_triage"];
  var funnelDescriptions = {
    schedule_paid: {
      label: "Agendar atendimento pago",
      summary: "Informe as condi\xE7\xF5es de pagamento e reserve um hor\xE1rio na Agenda."
    },
    schedule_free: {
      label: "Agendar atendimento gratuito",
      summary: "Convide o contato para uma cortesia e reserve um hor\xE1rio na Agenda."
    },
    qualify_handoff: {
      label: "Qualificar e agendar",
      summary: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com voc\xEA ou sua equipe."
    },
    sell_link: {
      label: "Enviar link de pagamento",
      summary: "Ajude o contato a escolher uma oferta e envie o link de pagamento."
    },
    support_triage: {
      label: "Prestar suporte geral",
      summary: "A IA presta suporte ao seu neg\xF3cio. Ela consulta as Configura\xE7\xF5es do neg\xF3cio e todo o cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente."
    }
  };
  var playbookLimits = { qualification_questions: 10, objections: 20, faq_items: 30, conversion_offers: 10 };
  var funnelTextLimits = { short: 300, answer: 1e3, long: 2e3, guidance: 500, name: 120, url: 2048, roomUrl: 986 };
  var meetingSchedulingPolicies = ["customer_preference", "earliest_available"];
  var funnelTones = ["acolhedor", "sofisticado", "clinico"];
  var funnelVoicePercentages = [25, 50, 75, 100];
  var funnelPriceStrategies = ["nunca", "direto", "avaliacao", "a_partir_de", "tabela_fixa", "valor_produto"];
  var funnelFallbacks = ["aguardar_especialista", "contato_suporte", "avaliacao_presencial", "contato_secundario", "aguardar_humano"];
  var funnelBehaviorTextLimits = {
    voice_id: 128,
    handoff_phone: 32,
    prices_note: 700,
    message_style: 500,
    emoji_style: 500,
    booking_guidance: 500,
    custom_instructions: 700,
    advanced_prompt: 4e3
  };
  function funnelMeeting(funnel) {
    return funnel?.objective_type === "qualify_handoff" && funnel.steps.attendance_mode !== "chat" ? funnel.steps : null;
  }

  // src/funnel-validation.ts
  var FunnelInputError = class extends Error {
    constructor(message, status2 = 400) {
      super(message);
      this.status = status2;
    }
    status;
  };
  function inputObject(value, label) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new FunnelInputError(label + " inv\xE1lido.");
    return value;
  }
  function text(value, max, label, optional = false) {
    if (optional && (value == null || typeof value === "string" && !value.trim())) return;
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
      throw new FunnelInputError(`Informe ${label} com at\xE9 ${max} caracteres.`);
    }
    return value.trim();
  }
  function expectFields(input, fields2) {
    if (Object.keys(input).some((key) => !fields2.includes(key))) throw new FunnelInputError("H\xE1 campos que n\xE3o se aplicam a esta configura\xE7\xE3o.");
  }
  function list(value, key, label, required = false) {
    if (value == null && !required) return [];
    if (!Array.isArray(value) || value.length > playbookLimits[key] || required && !value.length) {
      throw new FunnelInputError(`Informe ${required ? "de 1 a" : "at\xE9"} ${playbookLimits[key]} ${label}.`);
    }
    return value;
  }
  function faq(value, required = false) {
    return list(value, "faq_items", "perguntas frequentes", required).map((item) => {
      const row = inputObject(item, "Item de FAQ");
      expectFields(row, ["question", "answer", "target_id"]);
      const target_id = text(row.target_id, funnelTextLimits.name, "o item relacionado", true);
      return { question: text(row.question, funnelTextLimits.short, "a pergunta frequente"), answer: text(row.answer, funnelTextLimits.answer, "a resposta"), ...target_id ? { target_id } : {} };
    });
  }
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
  function link(value, label, limit = funnelTextLimits.url) {
    const url = funnelWebUrl(value, limit);
    if (!url) throw new FunnelInputError(`Informe um link HTTP ou HTTPS v\xE1lido para ${label}, com at\xE9 ${limit} caracteres.`);
    return url;
  }
  function catalogId(value) {
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) throw new FunnelInputError("Item do cat\xE1logo inv\xE1lido.");
    return value;
  }
  function handoffPhone(value, label) {
    const raw = text(value, funnelBehaviorTextLimits.handoff_phone, label, true);
    if (!raw) return;
    const digits = raw.replace(/\D+/g, "");
    if (digits.length < 10 || digits.length > 13) throw new FunnelInputError("Informe um celular com DDD v\xE1lido para encaminhamento.");
    return digits;
  }
  function uniqueSelection(value, label, parse, id) {
    const parsed = list(value, "conversion_offers", label, true).map(parse);
    if (new Set(parsed.map(id)).size !== parsed.length) throw new FunnelInputError("Selecione cada item apenas uma vez.");
    return parsed;
  }
  function validateFunnelBehavior(value = {}) {
    const behavior = inputObject(value, "Comportamento do funil");
    const booleanKeys = ["voice_replies", "split_messages", "send_secondary_contact_on_finish"];
    const textKeys = Object.keys(funnelBehaviorTextLimits);
    expectFields(behavior, ["tone", "response_delay_seconds", "voice_reply_percentage", "price_strategy", "unfilled_fallback", ...booleanKeys, ...textKeys]);
    const delay = behavior.response_delay_seconds;
    if (delay !== void 0 && (typeof delay !== "number" || !Number.isInteger(delay) || delay < 0 || delay > 180)) {
      throw new FunnelInputError("Informe uma espera inteira de 0 a 180 segundos.");
    }
    const voiceRatio = behavior.voice_reply_percentage;
    if (voiceRatio !== void 0 && !funnelVoicePercentages.includes(voiceRatio)) {
      throw new FunnelInputError("Frequ\xEAncia de resposta em voz inv\xE1lida.");
    }
    const choice = (field, values, label) => {
      if (behavior[field] === void 0) return void 0;
      const found = values.find((item) => item === behavior[field]);
      if (found === void 0) throw new FunnelInputError(label + " inv\xE1lido.");
      return found;
    };
    const result = {
      tone: choice("tone", funnelTones, "Tom"),
      price_strategy: choice("price_strategy", funnelPriceStrategies, "Comportamento de pre\xE7os"),
      unfilled_fallback: choice("unfilled_fallback", funnelFallbacks, "Encaminhamento"),
      response_delay_seconds: typeof delay === "number" ? delay : void 0,
      voice_reply_percentage: typeof voiceRatio === "number" ? voiceRatio : void 0
    };
    for (const key of booleanKeys) {
      const enabled = behavior[key];
      if (enabled === void 0) continue;
      if (typeof enabled !== "boolean") throw new FunnelInputError("Op\xE7\xE3o inv\xE1lida: " + key + ".");
      result[key] = enabled;
    }
    for (const key of textKeys) {
      result[key] = key === "handoff_phone" ? handoffPhone(behavior[key], key) : text(behavior[key], funnelBehaviorTextLimits[key], key, true);
    }
    return result;
  }
  function validateFunnelDefinition(objective2, value, allowUnlinkedMeeting = false) {
    const objective_type = funnelObjectives.find((candidate) => candidate === objective2);
    if (!objective_type) throw new FunnelInputError("Escolha um objetivo v\xE1lido.");
    const steps = inputObject(value, "Formul\xE1rio do funil");
    const playbookFields = ["objections", "faq_items"];
    function playbook() {
      const objections = list(steps.objections, "objections", "obje\xE7\xF5es").map((item) => {
        const row = inputObject(item, "Obje\xE7\xE3o");
        expectFields(row, ["trigger", "response", "target_id"]);
        const target_id = text(row.target_id, funnelTextLimits.name, "o item relacionado", true);
        return { trigger: text(row.trigger, funnelTextLimits.short, "a obje\xE7\xE3o"), response: text(row.response, funnelTextLimits.answer, "a resposta \xE0 obje\xE7\xE3o"), ...target_id ? { target_id } : {} };
      });
      return { objections, faq_items: faq(steps.faq_items) };
    }
    switch (objective_type) {
      case "schedule_paid": {
        expectFields(steps, [...playbookFields, steps.service_ids === void 0 ? "price" : "service_ids", "charge_timing", "payment_methods", "delay_tolerance"]);
        const { charge_timing } = steps;
        if (charge_timing !== "antes" && charge_timing !== "na_hora") throw new FunnelInputError("Escolha o momento da cobran\xE7a.");
        const service = steps.service_ids === void 0 ? { price: text(steps.price, funnelTextLimits.short, "o valor do atendimento") } : { service_ids: uniqueSelection(steps.service_ids, "servi\xE7os", catalogId, (id) => id) };
        return { objective_type, steps: {
          ...playbook(),
          charge_timing,
          ...service,
          payment_methods: text(steps.payment_methods, funnelTextLimits.long, "as formas de pagamento", true),
          delay_tolerance: text(steps.delay_tolerance, funnelTextLimits.long, "a pol\xEDtica de atrasos", true)
        } };
      }
      case "schedule_free":
        expectFields(steps, [...playbookFields, "invite_text", "service_ids"]);
        return { objective_type, steps: {
          ...playbook(),
          invite_text: steps.service_ids !== void 0 ? text(steps.invite_text, funnelTextLimits.long, "o texto do convite", true) ?? "" : text(steps.invite_text, funnelTextLimits.long, "o texto do convite"),
          ...steps.service_ids === void 0 ? {} : { service_ids: uniqueSelection(steps.service_ids, "servi\xE7os", catalogId, (id) => id) }
        } };
      case "qualify_handoff": {
        const { attendance_mode } = steps;
        if (attendance_mode !== "chat" && attendance_mode !== "local_agenda" && attendance_mode !== "local_agenda_with_room_link") {
          throw new FunnelInputError("Escolha como encaminhar ou agendar.");
        }
        const baseFields = [...playbookFields, "attendance_mode", "qualification_questions", "handoff_rules"];
        const base = {
          ...playbook(),
          qualification_questions: list(steps.qualification_questions, "qualification_questions", "perguntas de qualifica\xE7\xE3o", true).map((question) => text(question, funnelTextLimits.short, "a pergunta de qualifica\xE7\xE3o"))
        };
        if (attendance_mode === "chat") {
          expectFields(steps, [...baseFields, "whatsapp_phone"]);
          const whatsapp_phone = handoffPhone(steps.whatsapp_phone, "o n\xFAmero de WhatsApp para encaminhamento");
          return { objective_type, steps: { ...base, attendance_mode, ...whatsapp_phone ? { whatsapp_phone } : {} } };
        }
        const meetingFields = [
          ...baseFields,
          "professional_id",
          "service_id",
          "outside_hours_instruction",
          ...allowUnlinkedMeeting ? ["duration"] : []
        ];
        const professional_id = typeof steps.professional_id === "number" ? steps.professional_id : null;
        if (professional_id === null ? steps.professional_id != null : !Number.isSafeInteger(professional_id) || professional_id < 1) {
          throw new FunnelInputError("Escolha um profissional cadastrado na Agenda.");
        }
        const service_id = steps.service_id == null && allowUnlinkedMeeting ? null : catalogId(steps.service_id);
        const meeting = {
          ...base,
          service_id,
          outside_hours_instruction: text(steps.outside_hours_instruction, funnelTextLimits.long, "a orienta\xE7\xE3o fora do expediente", true)
        };
        if (attendance_mode === "local_agenda_with_room_link") {
          expectFields(steps, [...meetingFields, "room_link", "professional_ids", "scheduling_policy"]);
          const room_link = link(steps.room_link, "a sala", funnelTextLimits.roomUrl);
          if (steps.professional_ids !== void 0 || steps.scheduling_policy !== void 0) {
            const { professional_ids } = steps;
            if (!Array.isArray(professional_ids) || !professional_ids.length || professional_id !== null || professional_ids.some((id) => !Number.isSafeInteger(id) || id < 1) || new Set(professional_ids).size !== professional_ids.length) {
              throw new FunnelInputError("Selecione um ou mais closers cadastrados na Agenda.");
            }
            const scheduling_policy = meetingSchedulingPolicies.find((policy) => policy === steps.scheduling_policy);
            if (!scheduling_policy) throw new FunnelInputError("Escolha como definir o dia e o hor\xE1rio da reuni\xE3o.");
            return { objective_type, steps: {
              ...base,
              service_id,
              attendance_mode,
              professional_id: null,
              professional_ids,
              scheduling_policy,
              room_link
            } };
          }
          return { objective_type, steps: { ...meeting, attendance_mode, professional_id, room_link } };
        }
        if (professional_id === null) throw new FunnelInputError("Escolha um profissional cadastrado na Agenda.");
        expectFields(steps, meetingFields);
        return { objective_type, steps: { ...meeting, attendance_mode, professional_id } };
      }
      case "sell_link":
        if (steps.products !== void 0) {
          expectFields(steps, [...playbookFields, "products"]);
          const products = uniqueSelection(steps.products, "produtos", (item) => {
            const row = inputObject(item, "Produto");
            expectFields(row, ["id", "guidance"]);
            return { id: catalogId(row.id), guidance: text(row.guidance, funnelTextLimits.guidance, "a orienta\xE7\xE3o do produto", true) };
          }, (item) => item.id);
          return { objective_type, steps: { ...playbook(), products } };
        }
        expectFields(steps, [...playbookFields, "conversion_offers"]);
        return { objective_type, steps: { ...playbook(), conversion_offers: list(steps.conversion_offers, "conversion_offers", "ofertas", true).map((item) => {
          const row = inputObject(item, "Oferta");
          expectFields(row, ["name", "url", "guidance"]);
          return {
            name: text(row.name, funnelTextLimits.name, "o nome da oferta"),
            url: link(row.url, "a oferta"),
            guidance: text(row.guidance, funnelTextLimits.guidance, "a orienta\xE7\xE3o da oferta", true)
          };
        }) } };
      case "support_triage":
        expectFields(steps, ["faq_items", "escalation_rule"]);
        return { objective_type, steps: {
          faq_items: faq(steps.faq_items, true),
          escalation_rule: text(steps.escalation_rule, funnelTextLimits.long, "a regra de encaminhamento", true)
        } };
    }
  }

  // src/catalog.ts
  function serviceIds(funnel) {
    const meeting = funnelMeeting(funnel);
    if (meeting) return meeting.service_id ? [meeting.service_id] : [];
    return funnel?.objective_type === "schedule_paid" || funnel?.objective_type === "schedule_free" ? funnel.steps.service_ids : void 0;
  }
  function catalogSelection(funnel) {
    return serviceIds(funnel) ?? (funnel?.objective_type === "sell_link" ? funnel.steps.products?.map((item) => item.id) : void 0);
  }

  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };

  // src/http.ts
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/client/funnels-api.ts
  function funnelWorkspace() {
    return window.__PAZO_CONTEXT__?.workspaceSlug || window.currentUser?.tenantId || "";
  }
  var path = "/api/funnels";
  var headers = (workspace2) => ({ "content-type": "application/json", "X-Workspace-Slug": workspace2 });
  var funnelsApi = {
    async list(workspace2) {
      const response = await fetch(path, { headers: headers(workspace2) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel carregar os funis.");
      return result.funnels;
    },
    async get(workspace2, id) {
      const response = await fetch(path + "/" + encodeURIComponent(id), { headers: headers(workspace2) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel carregar o funil.");
      return result.funnel;
    },
    write(workspace2, id, method, body) {
      return fetch(id ? path + "/" + encodeURIComponent(id) : path, {
        method,
        headers: headers(workspace2),
        body: JSON.stringify(body)
      });
    }
  };
  function confirmFunnelAction(title, message, action, opener) {
    return window.pazoUI.confirmAction({ title, message, action, danger: action === "Excluir funil", opener });
  }
  function confirmFunnelImpact(result) {
    const lines = result.impact.map(({ channel, pauses }) => channelNames[channel] + (pauses ? " \xB7 A IA ser\xE1 pausada at\xE9 voc\xEA resolver as pend\xEAncias e reativar o atendimento." : " \xB7 As pr\xF3ximas respostas usar\xE3o o funil atualizado."));
    return confirmFunnelAction("Revisar mudan\xE7a no atendimento", lines.join("\n"), "Aplicar mudan\xE7a");
  }

  // src/client/studio-fields.ts
  var groups = {
    qualification_questions: [{ key: "question", title: "Pergunta de qualifica\xE7\xE3o", limit: funnelTextLimits.short }],
    objections: [
      { key: "trigger", title: "Obje\xE7\xE3o do contato", limit: funnelTextLimits.short },
      { key: "response", title: "Resposta sugerida", limit: funnelTextLimits.answer }
    ],
    faq_items: [
      { key: "question", title: "Pergunta frequente", limit: funnelTextLimits.short },
      { key: "answer", title: "Resposta", limit: funnelTextLimits.answer }
    ],
    conversion_offers: [
      { key: "name", title: "Nome do produto ou plano", limit: funnelTextLimits.name },
      { key: "url", title: "Link de pagamento", limit: funnelTextLimits.url },
      { key: "guidance", title: "Quando enviar (opcional)", limit: funnelTextLimits.guidance, optional: true }
    ]
  };
  var currentTargets = [];
  function rowInputs(row) {
    return Array.from(row.querySelectorAll("[data-playbook-field]"));
  }
  function updateRowRequired(row, required) {
    const inputs = rowInputs(row);
    const filled = required || inputs.some((input) => input.dataset.playbookField !== "target_id" && Boolean(input.value.trim()));
    for (const input of inputs) input.required = filled && input.dataset.optional !== "true";
  }
  function buildTargetSelect(selectedId) {
    const label = document.createElement("label");
    label.className = "pazo-field";
    label.textContent = "Sobre qual servi\xE7o ou produto?";
    const select = document.createElement("select");
    select.dataset.playbookField = "target_id";
    select.dataset.optional = "true";
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "Geral / Todos";
    select.append(allOpt);
    for (const target of currentTargets) {
      const opt = document.createElement("option");
      opt.value = target.id;
      opt.textContent = target.name;
      select.append(opt);
    }
    select.value = currentTargets.some((t) => t.id === selectedId) ? selectedId : "";
    label.append(select);
    return label;
  }
  function addPlaybookRow(section, key, value) {
    const list3 = section.querySelector("[data-playbook-list]");
    const button = section.querySelector("[data-playbook-add]");
    if (list3.childElementCount >= playbookLimits[key]) return;
    const row = document.createElement("div");
    row.className = "pazo-funnel-playbook-row space-y-2";
    if (key === "faq_items" || key === "objections") {
      const targetId = typeof value === "string" ? "" : value?.target_id ?? "";
      if (currentTargets.length >= 2) row.append(buildTargetSelect(targetId));
      else if (targetId) row.dataset.savedTargetId = targetId;
    }
    for (const field of groups[key]) {
      const label = document.createElement("label");
      label.className = "pazo-field";
      label.textContent = field.title;
      const input = field.key === "url" ? document.createElement("input") : document.createElement("textarea");
      if (input instanceof HTMLInputElement) {
        input.type = "url";
        input.placeholder = "https://";
      } else input.rows = field.limit > funnelTextLimits.short ? 2 : 1;
      input.maxLength = field.limit;
      input.dataset.playbookField = field.key;
      input.dataset.optional = String("optional" in field);
      input.value = typeof value === "string" ? value : value?.[field.key] || "";
      label.append(input);
      row.append(label);
    }
    const remove2 = document.createElement("button");
    remove2.type = "button";
    remove2.className = "pazo-text-button";
    remove2.dataset.playbookRemove = "";
    remove2.textContent = "Remover item";
    remove2.addEventListener("click", () => {
      row.remove();
      if (!list3.childElementCount && section.dataset.required === "true") addPlaybookRow(section, key);
      button.disabled = false;
      button.focus();
    });
    row.append(remove2);
    list3.append(row);
    const update = () => updateRowRequired(row, section.dataset.required === "true");
    row.addEventListener("input", update);
    update();
    button.disabled = list3.childElementCount >= playbookLimits[key];
    return rowInputs(row)[0];
  }
  function setPlaybookTargets(root, targets) {
    currentTargets = targets;
    for (const section of Array.from(root.querySelectorAll("[data-playbook-group]"))) {
      const key = section.dataset.playbookGroup;
      if (key !== "faq_items" && key !== "objections") continue;
      for (const row of Array.from(section.querySelector("[data-playbook-list]").children)) {
        const existing2 = row.querySelector('[data-playbook-field="target_id"]');
        const currentVal = existing2 ? existing2.value : row.dataset.savedTargetId ?? "";
        delete row.dataset.savedTargetId;
        existing2?.closest(".pazo-field")?.remove();
        if (currentTargets.length >= 2) row.insertBefore(buildTargetSelect(currentVal), row.firstChild);
      }
    }
  }
  function loadPlaybook(root, config, targets = []) {
    currentTargets = targets;
    for (const section of Array.from(root.querySelectorAll("[data-playbook-group]"))) {
      const key = section.dataset.playbookGroup;
      const list3 = section.querySelector("[data-playbook-list]");
      const button = section.querySelector("[data-playbook-add]");
      list3.replaceChildren();
      button.disabled = false;
      const values = config[key] || [];
      for (const row of values) addPlaybookRow(section, key, row);
      if (!values.length && section.dataset.required === "true") addPlaybookRow(section, key);
      button.onclick = () => addPlaybookRow(section, key)?.focus();
    }
  }
  function readPlaybook(root) {
    const result = {};
    for (const section of Array.from(root.querySelectorAll("[data-playbook-group]"))) {
      const key = section.dataset.playbookGroup;
      result[key] = Array.from(section.querySelector("[data-playbook-list]").children).map((row) => {
        const fields2 = rowInputs(row);
        const values = fields2.map((field) => field.value.trim());
        if (!fields2.some((field, index) => field.dataset.playbookField !== "target_id" && values[index])) return null;
        return key === "qualification_questions" ? values[0] : Object.fromEntries(
          fields2.map((field, index) => [field.dataset.playbookField, values[index]]).filter(([k, v]) => k !== "target_id" || Boolean(v))
        );
      }).filter(Boolean);
    }
    return result;
  }

  // src/client/funnels-page.ts
  function editableFields(root) {
    return Array.from(root.querySelectorAll("[name]"));
  }
  var overview = document.getElementById("funnelOverview");
  var editor = document.getElementById("funnelEditor");
  var objectiveForm = document.getElementById("funnelObjectiveForm");
  var detailsForm = document.getElementById("funnelDetailsForm");
  var heading = document.getElementById("funnelEditorHeading");
  var identity = document.getElementById("funnelIdentity");
  var fields = document.getElementById("funnelDetailsFields");
  var replies = document.getElementById("funnelReplies");
  var repliesTab = document.getElementById("funnelRepliesTab");
  var tabs = Array.from(detailsForm?.querySelectorAll('[role="tab"]') ?? []);
  var behaviorFields = document.getElementById("funnelBehavior");
  var pricingHandoffCard = behaviorFields?.querySelector("[data-pricing-handoff-card]");
  function digitsOnly(event) {
    const input = event.target;
    const digits = input.value.replace(/\D+/g, "");
    if (input.value !== digits) input.value = digits;
  }
  behaviorFields?.querySelector('[name="response_delay_seconds"]')?.addEventListener("input", digitsOnly);
  var failure = document.getElementById("funnelEditorError");
  var save = document.getElementById("saveFunnel");
  var create = document.getElementById("createFunnel");
  var remove = document.getElementById("deleteFunnel");
  var table = document.getElementById("funnelTable");
  var list2 = document.getElementById("funnelList");
  var status = document.getElementById("funnelStatus");
  var nameInput = detailsForm?.querySelector('[name="name"]');
  var collator = new Intl.Collator("pt-BR", { sensitivity: "base" });
  var workspace = "";
  var requestVersion = 0;
  var editorVersion = 0;
  var existing;
  var origin;
  var objective;
  var dirty = false;
  var catalogMode = false;
  var writing = false;
  var serviceCondition = "schedule_paid";
  var selectedCatalogOrder = [];
  var hasOnlyFreeServices = false;
  var cardClasses = "rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4";
  function helpButton(title, text2) {
    return `<button type="button" class="pazo-inline-help shrink-0" aria-label="Ajuda sobre ${escapeHtml(title.toLocaleLowerCase("pt-BR"))}" data-pazo-help="${escapeHtml(text2)}" data-pazo-help-hover>?</button>`;
  }
  function block(title, html, options = {}) {
    return `<section class="pazo-funnel-section space-y-3${options.card ? " " + cardClasses : ""}">
    <h3 class="flex items-center gap-1.5">${title}${options.help ? helpButton(title, options.help) : ""}</h3>${html}</section>`;
  }
  function inputField(key, label, limit, options = {}) {
    const cls = options.maxWidth ? ` class="w-full ${options.maxWidth}"` : "";
    const common = `name="${key}" maxlength="${limit}" ${options.required ? "required" : ""}${cls}`;
    const input = options.area ? `<textarea rows="3" ${common}></textarea>` : `<input type="text" ${common}>`;
    return `<label class="pazo-field">${label}${input}</label>`;
  }
  function group(key, title, action, required = false, help, card = false) {
    const helpBtn = help ? helpButton(title, help) : "";
    const cls = `pazo-funnel-section space-y-3${card ? " " + cardClasses : ""}`;
    return `<section data-playbook-group="${key}" data-required="${required}" class="${cls}">
    <h3 class="flex items-center gap-1.5">${title}${helpBtn}</h3>
    <p class="pazo-field-hint">${required ? "De 1 a" : "At\xE9"} ${playbookLimits[key]} itens.</p>
    <div data-playbook-list class="space-y-2"></div>
    <button type="button" class="pazo-secondary" data-playbook-add>${action}</button>
  </section>`;
  }
  function fieldsFor(key, legacyMeeting = false) {
    switch (key) {
      case "schedule_paid":
        return block(
          "Pagamento",
          (catalogMode ? "" : inputField("price", "Valor do atendimento", funnelTextLimits.short, { required: true, maxWidth: "max-w-md" })) + `<label class="pazo-field">Quando cobrar?
        <select name="charge_timing" required><option value="">Selecione</option><option value="antes">Cobran\xE7a no chat pela IA ou pela equipe</option><option value="na_hora">Na hora do atendimento presencial</option></select>
      </label>
      <p class="pazo-field-hint">Se escolher antes, a IA vai cobrar o pagamento atrav\xE9s dos m\xE9todos configurados e a verifica\xE7\xE3o do pagamento fica com voc\xEA ou com a sua equipe.</p><div class="pazo-field"><span>Formas de pagamento (opcional)</span>
        <p class="pazo-field-hint">Se n\xE3o selecionar nenhuma op\xE7\xE3o, a IA usa as formas de pagamento das Configura\xE7\xF5es do neg\xF3cio.</p>
        <input type="hidden" name="payment_methods">
        <div data-funnel-payments class="flex flex-wrap gap-2 items-center"></div>
      </div>`
        );
      case "schedule_free":
        return catalogMode ? "" : block("Convite", inputField("invite_text", "Texto do convite ou da cortesia", funnelTextLimits.long, { required: true, area: true }));
      case "qualify_handoff":
        return group(
          "qualification_questions",
          "Perguntas de qualifica\xE7\xE3o",
          "Adicionar pergunta",
          false,
          "Adicione pelo menos uma pergunta. A IA usa as respostas para decidir se o lead est\xE1 pronto para seguir com o atendimento.",
          true
        ) + block(
          "Encaminhamento",
          `<div class="pazo-field"><select id="funnelAttendanceMode" name="attendance_mode" aria-label="Tipo de encaminhamento" required>
        <option value="">Selecione</option>
        <option value="chat">Transferir atendimento enviando um contato e pedindo para o lead enviar mensagem</option>
        <option value="local_agenda_with_room_link">Agendar reuni\xE3o no Google Meet ou no Zoom</option>
        ${legacyMeeting ? '<option value="local_agenda">Agendar reuni\xE3o na Agenda Pazo (configura\xE7\xE3o anterior)</option>' : ""}
      </select></div>
      <div data-qualification-phone-field hidden>
        <label class="pazo-field">WhatsApp para encaminhamento
          <input type="tel" name="whatsapp_phone" inputmode="numeric" pattern="[0-9]{10,13}" maxlength="16" autocomplete="off" class="w-full max-w-[15rem]" disabled>
        </label>
        <p data-qualification-phone-hint class="pazo-field-hint mt-1" hidden>Com o n\xFAmero em branco, a equipe assume neste mesmo chat.</p>
      </div>
      <div data-meeting-fields class="space-y-3" hidden>
        <div class="pazo-field" data-room-link hidden>
          <div class="flex items-center gap-1.5"><label for="funnelRoomLink">Link da sala de reuni\xE3o</label>${helpButton(
            "Link da sala de reuni\xE3o",
            "A IA consulta as agendas individuais dos closers selecionados na Agenda Pazo para encontrar um hor\xE1rio livre."
          )}</div>
          <p id="funnelRoomLinkHint" class="pazo-field-hint">Cole o link da sua sala pessoal do Zoom ou o link de uma reuni\xE3o futura do Google Meet que ainda estar\xE1 v\xE1lido na data do atendimento.</p>
          <input id="funnelRoomLink" type="url" name="room_link" maxlength="${funnelTextLimits.roomUrl}" placeholder="https://" aria-describedby="funnelRoomLinkHint" required>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="pazo-field">
            <div class="flex items-center gap-1.5"><label for="funnelMeetingService">Servi\xE7o</label>${helpButton(
            "Servi\xE7o",
            "Cadastre a reuni\xE3o como um servi\xE7o no cat\xE1logo e inclua os detalhes de como ela funciona. A IA usa essas informa\xE7\xF5es para explicar a reuni\xE3o ao lead."
          )}</div>
            <select id="funnelMeetingService" name="service_id" required><option value="">Selecione o servi\xE7o</option></select>
          </div>
          <div class="pazo-field" data-meeting-closers-field hidden>
            <span class="flex items-center gap-1.5">Closer${helpButton(
            "Closer",
            "Selecione uma ou mais pessoas para realizar as reuni\xF5es. Cadastre cada uma como profissional na Agenda Pazo. A IA usa a disponibilidade de cada agenda para marcar a reuni\xE3o."
          )}</span>
            <details class="pazo-funnel-closers" data-meeting-closers>
              <summary class="pazo-control-trigger"><span data-closer-summary>Selecione os closers</span><span aria-hidden="true">\u2304</span></summary>
              <div data-closer-options class="space-y-2"><p class="pazo-field-hint">Carregando closers\u2026</p></div>
            </details>
          </div>
          <label class="pazo-field" data-legacy-meeting-professional hidden>Closer
            <select name="professional_id" required><option value="">Selecione o closer</option></select>
          </label>
        </div>
        <p data-professionals-status class="pazo-field-hint" role="status"></p>
        <button type="button" class="pazo-text-button" data-refresh-professionals>Atualizar servi\xE7os e closers</button>
      </div>`,
          { card: true, help: "Depois que o lead for qualificado, como voc\xEA ou sua equipe v\xE3o assumir o atendimento?" }
        ) + `<div data-meeting-schedule hidden>${block(
          "Como definir o dia e o hor\xE1rio da reuni\xE3o?",
          `<div class="pazo-field"><select id="funnelMeetingPolicy" name="scheduling_policy" aria-label="Como definir o dia e o hor\xE1rio da reuni\xE3o?" required>
          <option value="">Selecione</option>
          <option value="customer_preference">Perguntar o dia e o hor\xE1rio de prefer\xEAncia do lead e sugerir o pr\xF3ximo hor\xE1rio livre se estiver ocupado</option>
          <option value="earliest_available">Oferecer o hor\xE1rio livre mais pr\xF3ximo, pelo menos 3 horas ap\xF3s o lead concordar em prosseguir</option>
        </select></div>`,
          { card: true }
        )}</div>`;
      case "sell_link":
        return catalogMode ? "" : group("conversion_offers", "Ofertas e links de pagamento", "Adicionar oferta", true);
      case "support_triage":
        return group("faq_items", "Perguntas frequentes", "Adicionar pergunta", true, void 0, true) + block("Encaminhamento", `<div class="pazo-field">
        <textarea name="escalation_rule" rows="3" maxlength="${funnelTextLimits.long}" aria-label="Situa\xE7\xF5es de encaminhamento (opcional)"></textarea>
      </div>`, { card: true, help: "Defina em quais situa\xE7\xF5es a IA deve encaminhar o atendimento para voc\xEA ou sua equipe." });
    }
  }
  function showSection(id) {
    for (const tab of tabs) {
      const panelId = tab.getAttribute("aria-controls");
      const selected = panelId === id;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(panelId).hidden = !selected;
    }
  }
  function setStep(step) {
    objectiveForm.hidden = step !== 1;
    detailsForm.hidden = step !== 2;
    const progress = document.getElementById("funnelStep");
    progress.hidden = Boolean(existing);
    progress.textContent = "Passo " + step + " de 2";
    heading.textContent = step === 1 ? existing ? "Alterar objetivo" : "Escolha o objetivo do funil" : existing?.name || "Configure o funil";
    remove.hidden = !existing || step !== 2;
    document.getElementById("cancelFunnelObjective").textContent = existing ? "Voltar" : "Cancelar";
    document.getElementById("continueFunnelObjective").textContent = existing ? "Aplicar objetivo" : "Continuar";
    document.getElementById("funnelBack").hidden = Boolean(existing);
    document.getElementById("changeFunnelObjective").hidden = !existing;
    save.textContent = existing ? "Salvar altera\xE7\xF5es" : "Criar funil";
    if (step === 2) showSection("funnelConfig");
    showError("");
    heading.scrollIntoView({ block: "start" });
    heading.focus();
  }
  function showError(message) {
    failure.textContent = message;
    failure.hidden = !message;
    if (message) failure.focus();
  }
  function meetingOption(label, value) {
    const option = document.createElement("option");
    option.textContent = label;
    option.value = value;
    return option;
  }
  function selectedMeetingClosers() {
    return Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map((input) => Number(input.value));
  }
  function syncCloserSummary() {
    const names = Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map((input) => input.closest("label").textContent.trim());
    fields.querySelector("[data-closer-summary]").textContent = names.join(", ") || "Selecione os closers";
  }
  async function refreshMeetingOptions(initialService, initialClosers) {
    const service = fields.querySelector('[name="service_id"]');
    const professional = fields.querySelector('[name="professional_id"]');
    const closerOptions = fields.querySelector("[data-closer-options]");
    const hint = fields.querySelector("[data-professionals-status]");
    const refresh = fields.querySelector("[data-refresh-professionals]");
    const activeWorkspace = workspace;
    const selectedService = initialService ?? service.value;
    const preferredClosers = initialClosers === void 0 ? selectedMeetingClosers() : initialClosers;
    const selectedProfessional = initialClosers?.[0] ? String(initialClosers[0]) : professional.value;
    refresh.disabled = true;
    hint.textContent = "Carregando servi\xE7os e closers\u2026";
    try {
      let renderProfessionals2 = function(preferred, selected) {
        const item = choices.find((option) => option.id === service.value);
        const options = data.professionals.filter((pro) => !item || item.professional_ids.includes(pro.id));
        professional.replaceChildren(
          meetingOption(options.length ? "Selecione o closer" : "N\xE3o h\xE1 profissionais dispon\xEDveis", ""),
          ...options.map((pro) => meetingOption(pro.name, String(pro.id)))
        );
        professional.value = options.some((pro) => String(pro.id) === preferred) ? preferred : "";
        closerOptions.innerHTML = options.length ? options.map((pro) => `<label class="pazo-checkbox-line"><input type="checkbox" name="professional_ids" value="${pro.id}"${selected === null || selected.includes(pro.id) ? " checked" : ""}><span>${escapeHtml(pro.name)}</span></label>`).join("") : '<p class="pazo-field-hint">N\xE3o h\xE1 profissionais dispon\xEDveis.</p>';
        const hidden = fields.querySelector("[data-meeting-closers-field]").hidden;
        for (const checkbox of closerOptions.querySelectorAll("input")) checkbox.disabled = hidden;
        syncCloserSummary();
        hint.textContent = !choices.length ? "A reuni\xE3o precisa de um servi\xE7o cadastrado." : item && !options.length ? "Vincule pelo menos um closer ao servi\xE7o no cat\xE1logo." : "";
        window.pazoUI?.refresh();
      };
      var renderProfessionals = renderProfessionals2;
      const data = await catalogApi.list(activeWorkspace);
      if (funnelWorkspace() !== activeWorkspace || !service.isConnected) return;
      const choices = data.items.filter((item) => item.kind === "service" && item.eligible);
      service.replaceChildren(meetingOption(choices.length ? "Selecione o servi\xE7o" : "Nenhum servi\xE7o dispon\xEDvel", ""), ...choices.map((item) => meetingOption(item.name + " \xB7 " + item.duration, item.id)));
      service.value = choices.some((item) => item.id === selectedService) ? selectedService : "";
      service.onchange = () => renderProfessionals2(professional.value, selectedMeetingClosers());
      renderProfessionals2(selectedProfessional, preferredClosers);
    } catch (error) {
      if (service.isConnected && funnelWorkspace() === activeWorkspace) hint.textContent = error.message;
    } finally {
      refresh.disabled = false;
    }
  }
  function catalogObjective(key) {
    return key === "schedule_paid" || key === "schedule_free" || key === "sell_link";
  }
  function groupedObjective(key) {
    return key === "schedule_free" ? "schedule_paid" : key;
  }
  function readCatalogChoice() {
    const checked = new Map(Array.from(fields.querySelectorAll("[data-catalog-choice]:checked")).map((item) => [item.value, item]));
    const ordered = selectedCatalogOrder.filter((id) => checked.has(id));
    for (const id of checked.keys()) if (!ordered.includes(id)) ordered.push(id);
    if (objective !== "sell_link") return { service_ids: ordered };
    return { products: ordered.map((id) => ({
      id,
      guidance: checked.get(id).closest("li").querySelector("[data-catalog-guidance]").value.trim() || void 0
    })) };
  }
  function renderCatalogOrder(picker, nameById) {
    const container = picker.querySelector("[data-catalog-order]");
    if (!container) return;
    if (selectedCatalogOrder.length < 2) {
      container.innerHTML = "";
      container.hidden = true;
      return;
    }
    container.hidden = false;
    container.innerHTML = `<p class="pazo-field-hint font-semibold">Ordem de prefer\xEAncia para a IA oferecer</p>` + selectedCatalogOrder.map((id, index) => `<div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[var(--pazo-line)] text-xs">
      <span><strong>${index + 1}\xBA</strong> ${escapeHtml(nameById.get(id) ?? id)}</span>
      <span class="flex items-center gap-1">
        <button type="button" class="pazo-secondary px-2 py-0.5 text-xs" data-order-move="-1" data-order-id="${escapeHtml(id)}" aria-label="Subir ${escapeHtml(nameById.get(id) ?? id)}"${index === 0 ? " disabled" : ""}>\u2191</button>
        <button type="button" class="pazo-secondary px-2 py-0.5 text-xs" data-order-move="1" data-order-id="${escapeHtml(id)}" aria-label="Descer ${escapeHtml(nameById.get(id) ?? id)}"${index === selectedCatalogOrder.length - 1 ? " disabled" : ""}>\u2193</button>
      </span>
    </div>`).join("");
  }
  async function renderCatalogChoices(saved) {
    const picker = fields.querySelector("[data-catalog-picker]");
    if (!picker) return;
    const service = objective !== "sell_link";
    const expectedPrice = objective === "schedule_paid" ? "paid" : "free";
    const selected = new Map(service ? (saved.service_ids ?? []).map((id) => [id, ""]) : (saved.products ?? []).map((item) => [item.id, item.guidance ?? ""]));
    const activeWorkspace = workspace;
    picker.textContent = "Carregando cat\xE1logo\u2026";
    const create2 = () => selectNavigationTab(
      service ? "catalogo/servicos" : "catalogo/produtos",
      { createCatalogItem: true, returnToFunnel: true, servicePricing: service ? expectedPrice : void 0 }
    );
    try {
      const data = await catalogApi.list(activeWorkspace);
      if (!picker.isConnected || activeWorkspace !== funnelWorkspace()) return;
      const both = service && serviceCondition === "both";
      const matches = data.items.filter((item) => item.eligible && (service ? item.kind === "service" && (both || item.pricing === expectedPrice) : item.kind === "physical" || item.kind === "digital"));
      const choices = matches.map((item) => ({
        id: item.id,
        name: item.name,
        details: [
          service ? item.duration : item.kind === "physical" ? "F\xEDsico" : "Digital",
          both ? item.pricing === "free" ? "Gratuito" : "Pago" : "",
          service ? formatServicePrice(item) : formatCatalogPrice(item)
        ].filter(Boolean).join(" \xB7 ")
      }));
      for (const id of selected.keys()) {
        if (!choices.some((item) => item.id === id)) {
          choices.push({ id, name: data.items.find((item) => item.id === id)?.name ?? "Item removido", details: "Indispon\xEDvel. Desmarque para salvar." });
        }
      }
      const nameById = new Map(choices.map((item) => [item.id, item.name]));
      selectedCatalogOrder = Array.from(selected.keys());
      picker.innerHTML = (choices.length ? '<ul class="pazo-catalog-choice-list">' + choices.map(
        (item) => `<li><label class="pazo-checkbox-line"><input type="checkbox" data-catalog-choice value="${escapeHtml(item.id)}"${selected.has(item.id) ? " checked" : ""}>
        <span><strong>${escapeHtml(item.name)}</strong>${item.details ? "<small>" + escapeHtml(item.details) + "</small>" : ""}</span></label>
      ${service ? "" : `<label class="pazo-field" data-catalog-item-instructions${selected.has(item.id) ? "" : " hidden"}>Quando oferecer (opcional)
         <textarea data-catalog-guidance maxlength="${funnelTextLimits.guidance}" rows="2">${escapeHtml(selected.get(item.id) ?? "")}</textarea></label>`}</li>`
      ).join("") + '</ul><div data-catalog-order class="space-y-1.5 mt-3" hidden></div>' : '<p class="pazo-description">' + (service ? "Nenhum servi\xE7o dispon\xEDvel para esta condi\xE7\xE3o." : "Nenhum produto pronto para uso em funis.") + "</p>") + (!matches.length ? `<button type="button" class="pazo-text-button" data-catalog-new>Cadastrar ${service ? "servi\xE7o" : "produto"}</button>` : "");
      const pricingById = new Map(matches.map((item) => [item.id, item.pricing]));
      const syncTargets = () => {
        const checked = Array.from(picker.querySelectorAll("[data-catalog-choice]:checked"));
        hasOnlyFreeServices = service && checked.length > 0 && checked.every((el) => pricingById.get(el.value) === "free");
        syncBehaviorVisibility();
        setPlaybookTargets(detailsForm, checked.map((el) => ({ id: el.value, name: nameById.get(el.value) ?? el.value })));
      };
      renderCatalogOrder(picker, nameById);
      syncTargets();
      picker.querySelector("[data-catalog-new]")?.addEventListener("click", create2);
      picker.addEventListener("change", (event) => {
        const field = event.target;
        if (field.matches("[data-catalog-choice]")) {
          if (field.checked) {
            if (!selectedCatalogOrder.includes(field.value)) selectedCatalogOrder.push(field.value);
          } else {
            selectedCatalogOrder = selectedCatalogOrder.filter((id) => id !== field.value);
          }
          renderCatalogOrder(picker, nameById);
          syncTargets();
          const instructions = field.closest("li")?.querySelector("[data-catalog-item-instructions]");
          if (instructions) instructions.hidden = !field.checked;
        }
      });
      picker.addEventListener("click", (event) => {
        const btn = event.target.closest("[data-order-move]");
        if (!btn) return;
        const id = btn.dataset.orderId;
        const delta = Number(btn.dataset.orderMove);
        const index = selectedCatalogOrder.indexOf(id);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= selectedCatalogOrder.length) return;
        [selectedCatalogOrder[index], selectedCatalogOrder[target]] = [selectedCatalogOrder[target], selectedCatalogOrder[index]];
        dirty = true;
        renderCatalogOrder(picker, nameById);
      });
    } catch (error) {
      if (picker.isConnected && activeWorkspace === funnelWorkspace()) picker.textContent = error.message;
    }
  }
  function catalogFields() {
    const service = objective !== "sell_link";
    return block(
      service ? "Quais servi\xE7os ser\xE3o oferecidos nesse funil?" : "Quais produtos ser\xE3o oferecidos?",
      (service ? `<label class="pazo-field">Condi\xE7\xE3o
      <select id="funnelServicePricing"><option value="schedule_paid">Pago</option><option value="schedule_free">Gratuito</option><option value="both">Os dois</option></select>
    </label>` : "") + '<div data-catalog-picker class="space-y-2" tabindex="-1" role="group" aria-label="Itens do cat\xE1logo"></div>'
    );
  }
  function renderFunnelPayments(savedValue) {
    const container = fields.querySelector("[data-funnel-payments]");
    const hiddenInput = fields.querySelector('input[name="payment_methods"]');
    if (!container || !hiddenInput) return;
    const options = ["Pix", "Dinheiro", "Cart\xE3o de D\xE9bito", "Cart\xE3o de Cr\xE9dito \xE0 vista", "Parcelamento no Cart\xE3o"];
    const installments = ["At\xE9 2x", "At\xE9 3x", "At\xE9 6x", "At\xE9 10x", "At\xE9 12x", "At\xE9 18x", "At\xE9 24x"];
    const install = installments.find((v) => savedValue.includes(`Parcelamento no Cart\xE3o (${v})`)) || "At\xE9 3x";
    const normalized = savedValue.replace(/Parcelamento no Cartão \(Até \d+x\)/, "Parcelamento no Cart\xE3o");
    const selected = new Set(normalized.split(" | ").map((v) => v.trim()).filter(Boolean));
    container.innerHTML = options.map((opt) => `<label class="pazo-checkbox-line"><input type="checkbox" value="${escapeHtml(opt)}"${selected.has(opt) ? " checked" : ""}><span>${escapeHtml(opt)}</span></label>`).join("") + `<label class="inline-flex items-center gap-1.5 text-xs">Parcelas <select data-funnel-installments>${installments.map((v) => `<option${v === install ? " selected" : ""}>${v}</option>`).join("")}</select></label>`;
    const select = container.querySelector("[data-funnel-installments]");
    const sync = () => {
      const checks = Array.from(container.querySelectorAll('input[type="checkbox"]'));
      select.disabled = !checks.some((el) => el.checked && el.value === "Parcelamento no Cart\xE3o");
      hiddenInput.value = checks.filter((el) => el.checked).map((el) => el.value === "Parcelamento no Cart\xE3o" ? `${el.value} (${select.value})` : el.value).join(" | ");
    };
    container.addEventListener("change", sync);
    sync();
  }
  function renderDetails(saved) {
    const supportsReplies = objective !== "support_triage";
    const qualifying = objective === "qualify_handoff";
    for (const className of cardClasses.split(" ")) identity.classList.toggle(className, qualifying);
    fields.classList.toggle("space-y-4", qualifying || objective === "support_triage");
    hasOnlyFreeServices = false;
    syncBehaviorVisibility();
    document.getElementById("funnelCurrentObjective").textContent = catalogMode ? objective === "sell_link" ? "Vender produto" : "Agendar servi\xE7o" : funnelDescriptions[objective].label;
    repliesTab.hidden = !supportsReplies;
    fields.innerHTML = (catalogMode ? catalogFields() : catalogObjective(objective) && existing ? '<button type="button" class="pazo-secondary" data-link-catalog>Vincular ao cat\xE1logo</button>' : "") + fieldsFor(objective, saved.attendance_mode === "local_agenda");
    const pricing = fields.querySelector("#funnelServicePricing");
    if (pricing) {
      if (objective === "schedule_free") serviceCondition = "schedule_free";
      else if (serviceCondition === "schedule_free") serviceCondition = "schedule_paid";
      pricing.value = serviceCondition;
      pricing.addEventListener("change", () => {
        const draft = readDetails();
        serviceCondition = pricing.value;
        objective = serviceCondition === "schedule_free" ? "schedule_free" : "schedule_paid";
        delete draft.service_ids;
        renderDetails(draft);
        fields.querySelector("#funnelServicePricing")?.focus();
      });
    }
    renderFunnelPayments(typeof saved.payment_methods === "string" ? saved.payment_methods : "");
    fields.querySelector("[data-link-catalog]")?.addEventListener("click", async () => {
      if (writing) return;
      const version = editorVersion;
      if (!await confirmFunnelAction("Vincular ao cat\xE1logo?", "Selecione os itens e revise os pre\xE7os e links antes de salvar. A configura\xE7\xE3o anterior continua em uso at\xE9 voc\xEA salvar.", "Selecionar itens") || !inEditor(version, workspace)) return;
      const draft = readDetails();
      catalogMode = true;
      dirty = true;
      renderDetails(draft);
      fields.querySelector("#funnelServicePricing, [data-catalog-picker]")?.focus();
    });
    if (catalogMode) void renderCatalogChoices(saved);
    const faqHelp = "Preencha com perguntas que s\xE3o feitas com frequ\xEAncia sobre os servi\xE7os ou produtos deste funil.\n\nA IA usa essas respostas como base quando o cliente perguntar, adaptando a forma de falar ao contexto da conversa (sem precisar repetir palavra por palavra).";
    const objectionsHelp = "Adicione obje\xE7\xF5es que podem aparecer sobre os servi\xE7os ou produtos cadastrados e descreva como voc\xEA quer que sejam conduzidas.\n\nA IA usa a sua orienta\xE7\xE3o como abordagem principal para responder o lead. Caso n\xE3o surta efeito, ela pode ajustar a estrat\xE9gia para tentar avan\xE7ar na conversa.";
    replies.innerHTML = supportsReplies ? group("faq_items", "Perguntas frequentes", "Adicionar pergunta", false, faqHelp, true) + group("objections", "Obje\xE7\xF5es", "Adicionar obje\xE7\xE3o", false, objectionsHelp, true) : "";
    loadPlaybook(detailsForm, saved);
    for (const input of editableFields(fields)) {
      const value = saved[input.name];
      if (value === void 0) continue;
      if (!["service_id", "professional_id"].includes(input.name)) input.value = String(value);
    }
    const mode = fields.querySelector('[name="attendance_mode"]');
    if (mode) {
      let syncMode2 = function() {
        phoneField.hidden = mode.value !== "chat";
        phone.disabled = phoneField.hidden;
        phone.required = !phone.disabled && !previousChatWithoutPhone;
        meeting.hidden = !mode.value || mode.value === "chat";
        const online = mode.value === "local_agenda_with_room_link";
        room.hidden = closers.hidden = schedule.hidden = !online;
        legacyCloser.hidden = mode.value !== "local_agenda";
        policy.disabled = !online;
        for (const input of editableFields(meeting)) {
          input.disabled = meeting.hidden || (input.name === "professional_id" ? legacyCloser.hidden : input.name !== "service_id" && !online);
        }
        if (!meeting.hidden && !loaded) {
          loaded = true;
          const initialClosers = Array.isArray(saved.professional_ids) ? saved.professional_ids : typeof saved.professional_id === "number" ? [saved.professional_id] : saved.attendance_mode === "local_agenda_with_room_link" ? null : [];
          void refreshMeetingOptions(typeof saved.service_id === "string" ? saved.service_id : "", initialClosers);
        }
        window.pazoUI?.refresh();
      };
      var syncMode = syncMode2;
      const phoneField = fields.querySelector("[data-qualification-phone-field]");
      const phone = phoneField.querySelector("input");
      const meeting = fields.querySelector("[data-meeting-fields]");
      const room = meeting.querySelector("[data-room-link]");
      const closers = meeting.querySelector("[data-meeting-closers-field]");
      const legacyCloser = meeting.querySelector("[data-legacy-meeting-professional]");
      const schedule = fields.querySelector("[data-meeting-schedule]");
      const policy = schedule.querySelector("select");
      if (saved.attendance_mode === "local_agenda_with_room_link" && saved.scheduling_policy === void 0) policy.value = "customer_preference";
      const previousChatWithoutPhone = existing?.objective_type === "qualify_handoff" && existing.steps.attendance_mode === "chat" && !existing.steps.whatsapp_phone;
      if (previousChatWithoutPhone) {
        const hint = phoneField.querySelector("[data-qualification-phone-hint]");
        hint.id = "funnelQualificationPhoneHint";
        hint.hidden = false;
        phone.setAttribute("aria-describedby", hint.id);
      }
      let loaded = false;
      phone.addEventListener("input", digitsOnly);
      mode.addEventListener("change", syncMode2);
      closers.addEventListener("change", syncCloserSummary);
      fields.querySelector("[data-refresh-professionals]").addEventListener("click", () => void refreshMeetingOptions());
      syncMode2();
    }
  }
  function readDetails() {
    const steps = { ...readPlaybook(detailsForm), ...catalogMode ? readCatalogChoice() : {} };
    for (const field of editableFields(fields)) {
      if (field.disabled || field.name === "professional_ids") continue;
      steps[field.name] = field.name === "professional_id" ? field.value ? Number(field.value) : null : field.value.trim();
    }
    if (steps.attendance_mode === "local_agenda_with_room_link") steps.professional_ids = selectedMeetingClosers();
    return steps;
  }
  function syncVoiceFields() {
    const voiceSelect = behaviorFields?.querySelector('[name="voice_replies"]');
    const pctField = behaviorFields?.querySelector("[data-voice-percentage-field]");
    const pctSelect = behaviorFields?.querySelector('[name="voice_reply_percentage"]');
    if (!voiceSelect || !pctField || !pctSelect) return;
    const enabled = voiceSelect.value === "true";
    pctField.hidden = !enabled;
    pctSelect.disabled = !enabled;
    if (enabled && !pctSelect.value) pctSelect.value = "50";
  }
  function syncBehaviorVisibility() {
    if (!pricingHandoffCard) return;
    const hideCard = objective === "qualify_handoff";
    const support = objective === "support_triage";
    pricingHandoffCard.hidden = hideCard;
    pricingHandoffCard.querySelector("legend").textContent = support ? "Encaminhamento" : "Pre\xE7os e encaminhamento";
    const container = pricingHandoffCard.querySelector("[data-pricing-behavior-field]");
    if (!container) return;
    const hidePricing = hideCard || support || objective === "schedule_free" || objective === "schedule_paid" && catalogMode && hasOnlyFreeServices;
    container.hidden = hidePricing;
    const options = objective === "sell_link" ? "product" : "general";
    for (const label of Array.from(container.querySelectorAll("[data-pricing-options]"))) {
      label.hidden = label.dataset.pricingOptions !== options;
      label.querySelector("select").disabled = hidePricing || label.hidden;
    }
    syncHandoffFields();
  }
  function syncHandoffFields() {
    const fallbackSelect = behaviorFields?.querySelector('[name="unfilled_fallback"]');
    const phoneField = behaviorFields?.querySelector("[data-handoff-phone-field]");
    const phoneInput = phoneField?.querySelector('[name="handoff_phone"]');
    if (!fallbackSelect || !phoneField || !phoneInput) return;
    fallbackSelect.disabled = Boolean(pricingHandoffCard?.hidden);
    const showPhone = !fallbackSelect.disabled && fallbackSelect.value === "contato_suporte";
    phoneField.hidden = !showPhone;
    phoneInput.disabled = !showPhone;
    phoneInput.required = showPhone;
  }
  behaviorFields?.querySelector('[name="voice_replies"]')?.addEventListener("change", syncVoiceFields);
  behaviorFields?.querySelector('[name="unfilled_fallback"]')?.addEventListener("change", syncHandoffFields);
  behaviorFields?.querySelector('[name="handoff_phone"]')?.addEventListener("input", digitsOnly);
  function loadBehavior(behavior = {}) {
    for (const field of editableFields(behaviorFields)) {
      const value = behavior[field.name];
      if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = value === true;
      else if (field.name === "voice_replies") field.value = value === true ? "true" : "";
      else if (field.name === "price_strategy" && field instanceof HTMLSelectElement) {
        field.value = Array.from(field.options).some((option) => option.value === value) ? String(value) : "direto";
      } else if (field.name === "unfilled_fallback") field.value = value === "contato_suporte" ? "contato_suporte" : "aguardar_especialista";
      else field.value = value === void 0 ? "" : String(value);
    }
    syncVoiceFields();
    syncBehaviorVisibility();
  }
  function readBehavior() {
    const saved = existing?.behavior;
    const values = pricingHandoffCard?.hidden && saved ? {
      price_strategy: saved.price_strategy,
      unfilled_fallback: saved.unfilled_fallback,
      handoff_phone: saved.handoff_phone
    } : {};
    if (objective === "support_triage" && existing?.objective_type === objective) values.price_strategy = saved?.price_strategy;
    for (const field of editableFields(behaviorFields)) {
      if (field.disabled) continue;
      if (field instanceof HTMLInputElement && field.type === "checkbox") {
        if (field.checked) values[field.name] = true;
      } else if (field.name === "voice_replies") {
        if (field.value === "true") values.voice_replies = true;
      } else if (field.value.trim()) {
        values[field.name] = field.name === "response_delay_seconds" || field.name === "voice_reply_percentage" || field instanceof HTMLInputElement && field.type === "number" ? Number(field.value.trim()) : field.value;
      }
    }
    return validateFunnelBehavior(values);
  }
  function showDirectoryStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }
  function renderList(records) {
    const sorted = [...records].sort((a, b) => collator.compare(a.name, b.name));
    list2.innerHTML = sorted.map((funnel) => `<tr role="row">
    <th scope="row" role="rowheader">
      <button class="pazo-funnel-name" type="button" data-funnel-id="${escapeHtml(funnel.id)}">${escapeHtml(funnel.name)}</button>
    </th>
    <td role="cell">${funnelDescriptions[funnel.objective_type].label}</td>
    <td role="cell"><div class="pazo-funnel-channels">${funnel.channels.length ? funnel.channels.map(({ channel, enabled }) => `<span><strong>${channelNames[channel]}</strong> \xB7 IA ${enabled ? "habilitada" : "desabilitada"}</span>`).join("") : "Sem canal vinculado"}</div></td>
  </tr>`).join("");
    table.hidden = !records.length;
    showDirectoryStatus(records.length ? "" : "Nenhum funil cadastrado.");
  }
  async function loadDirectory(focusId) {
    const revision = ++requestVersion;
    const activeWorkspace = workspace;
    ++editorVersion;
    editor.hidden = true;
    existing = void 0;
    origin = void 0;
    dirty = false;
    overview.hidden = false;
    showDirectoryStatus("Carregando funis\u2026");
    table.hidden = true;
    list2.replaceChildren();
    const current = () => requestVersion === revision && funnelWorkspace() === activeWorkspace && document.body.dataset.view === "funis";
    try {
      const result = await funnelsApi.list(activeWorkspace);
      if (!current()) return;
      window.refreshFunnelOptions?.(result);
      window.refreshSimulationFunnels?.(result);
      renderList(result);
    } catch (error) {
      if (current()) showDirectoryStatus(error.message);
    }
    if (focusId !== void 0 && current()) {
      const opener = Array.from(list2.querySelectorAll("[data-funnel-id]")).find((button) => button.dataset.funnelId === focusId);
      (opener || create).focus();
    }
  }
  function inEditor(revision, activeWorkspace) {
    return revision === editorVersion && funnelWorkspace() === activeWorkspace && document.body.dataset.view === "funis";
  }
  async function openEditor(options = {}) {
    const activeWorkspace = workspace;
    const revision = ++editorVersion;
    ++requestVersion;
    const funnelId = options.funnelId;
    overview.hidden = false;
    editor.hidden = true;
    if (funnelId) showDirectoryStatus("Carregando funil\u2026");
    try {
      const result = funnelId ? await funnelsApi.get(activeWorkspace, funnelId) : void 0;
      if (!inEditor(revision, activeWorkspace)) return;
      existing = result;
      origin = existing ? options.returnChannel : void 0;
      objective = existing?.objective_type;
      catalogMode = catalogObjective(existing?.objective_type) && Boolean(catalogSelection(existing));
      nameInput.value = existing?.name || "";
      loadBehavior(existing?.behavior);
      if (existing) renderDetails(existing.steps);
      else {
        fields.replaceChildren();
        replies.replaceChildren();
      }
      dirty = false;
      showDirectoryStatus("");
      window.pauseAttendanceSimulation?.();
      overview.hidden = true;
      editor.hidden = false;
      if (existing) setStep(2);
      else showObjectivePicker();
    } catch (error) {
      if (inEditor(revision, activeWorkspace)) showDirectoryStatus(error.message);
    }
  }
  function showObjectivePicker() {
    for (const input of editableFields(objectiveForm)) input.checked = input.value === groupedObjective(objective);
    setStep(1);
  }
  function leaveEditor() {
    if (origin) {
      const channel = origin;
      ++editorVersion;
      editor.hidden = true;
      origin = void 0;
      selectNavigationTab("atendimento-ia", { returnChannel: channel, focus: "channelFunnel" + (channel === "instagram" ? "-instagram" : "") });
      return;
    }
    return loadDirectory(existing?.id ?? "");
  }
  function fieldProblem(field) {
    const value = field.value.trim();
    if (field.required && !value) return "Preencha este campo.";
    if (value && field instanceof HTMLInputElement && field.type === "url" && !funnelWebUrl(value, field.maxLength)) {
      return "Informe um link HTTP ou HTTPS v\xE1lido.";
    }
    return "";
  }
  function validateDetailsForm() {
    const inputs = Array.from(detailsForm.querySelectorAll("input, select, textarea"));
    for (const field of inputs) {
      if (!field.willValidate) continue;
      const message = fieldProblem(field);
      if (field.validity.valid && !message) continue;
      showSection(field.closest('[role="tabpanel"]').id);
      if (!field.validity.valid) return window.pazoUI.validateField(field);
      return window.pazoUI.showFieldErrors([{ field, message, resolved: () => !fieldProblem(field) }]);
    }
    return true;
  }
  async function confirmDeletion(funnel, channels) {
    if (!channels.length) {
      return confirmFunnelAction("Excluir funil?", "O funil \u201C" + funnel.name + "\u201D ser\xE1 exclu\xEDdo.", "Excluir funil", remove);
    }
    const names = channels.map((item) => channelNames[item.channel]).join(" e ");
    return confirmFunnelAction("Excluir funil vinculado?", "Este funil est\xE1 vinculado a " + names + ". Exclu\xED-lo vai desvincular o funil e pausar o atendimento autom\xE1tico nesses canais.", "Excluir funil", remove);
  }
  window.loadFunnelsView = (options = {}) => {
    const scope = funnelWorkspace();
    if (!overview || !scope) return;
    if (scope !== workspace) {
      workspace = scope;
      editor.hidden = true;
      table.hidden = true;
      list2.replaceChildren();
      showDirectoryStatus("");
    }
    if (options.resumeCatalog && !editor.hidden && scope === workspace && fields.querySelector('[name="service_id"]')) {
      return refreshMeetingOptions();
    }
    if (options.resumeCatalog && !editor.hidden && catalogMode && scope === workspace) {
      const saved = readCatalogChoice();
      const picker = fields.querySelector("[data-catalog-picker]");
      if (picker) {
        picker.replaceWith(picker.cloneNode(false));
        return renderCatalogChoices(saved);
      }
    }
    if (options.createFunnel || options.funnelId) return openEditor(options);
    return loadDirectory();
  };
  if (overview) {
    create.addEventListener("click", () => {
      if (!writing) selectNavigationTab("funis", { createFunnel: true });
    });
    for (const id of ["funnelBack", "changeFunnelObjective"]) {
      document.getElementById(id).addEventListener("click", () => {
        if (!writing) showObjectivePicker();
      });
    }
    for (const tab of tabs) {
      const selectTab = (next) => showSection(next.getAttribute("aria-controls"));
      tab.addEventListener("click", () => selectTab(tab));
      tab.addEventListener("keydown", (event) => {
        const available = tabs.filter((item) => !item.hidden);
        const index = available.indexOf(tab);
        let next;
        switch (event.key) {
          case "ArrowLeft":
            next = available[(index + available.length - 1) % available.length];
            break;
          case "ArrowRight":
            next = available[(index + 1) % available.length];
            break;
          case "Home":
            next = available[0];
            break;
          case "End":
            next = available[available.length - 1];
            break;
          default:
            return;
        }
        event.preventDefault();
        selectTab(next);
        next.focus();
      });
    }
    detailsForm.addEventListener("input", () => {
      dirty = true;
    });
    detailsForm.addEventListener("change", () => {
      dirty = true;
    });
    detailsForm.addEventListener("click", (event) => {
      if (event.target.closest("[data-playbook-add], [data-playbook-remove]")) dirty = true;
    });
    const cancel = async () => {
      if (writing) return;
      const revision = editorVersion;
      const activeWorkspace = workspace;
      if (dirty && !await confirmFunnelAction("Descartar altera\xE7\xF5es?", "Os dados editados nesta tela ser\xE3o descartados.", "Descartar")) return;
      if (inEditor(revision, activeWorkspace)) await leaveEditor();
    };
    document.getElementById("cancelFunnelObjective").addEventListener("click", () => {
      if (existing) setStep(2);
      else void cancel();
    });
    document.getElementById("cancelFunnelDetails").addEventListener("click", () => void cancel());
    objectiveForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const choice = objectiveForm.querySelector(":checked")?.value;
      if (!choice || writing) return;
      const revision = editorVersion;
      const activeWorkspace = workspace;
      if (choice !== groupedObjective(objective)) {
        const draft = readDetails();
        const losesValues = Object.entries(draft).some(([key, value]) => key !== "faq_items" && (key !== "objections" || choice === "support_triage") && (Array.isArray(value) ? value.length > 0 : Boolean(value)));
        if (objective && losesValues && !await confirmFunnelAction(
          "Trocar objetivo?",
          "Os campos espec\xEDficos de \u201C" + funnelDescriptions[objective].label + "\u201D ser\xE3o descartados. O nome, as perguntas frequentes e os ajustes da IA ser\xE3o mantidos." + (choice === "support_triage" && Array.isArray(draft.objections) && draft.objections.length ? " As obje\xE7\xF5es tamb\xE9m ser\xE3o descartadas." : ""),
          "Trocar objetivo"
        )) return;
        if (!inEditor(revision, activeWorkspace)) return;
        objective = choice;
        catalogMode = Boolean(catalogObjective(choice));
        renderDetails({ faq_items: draft.faq_items, objections: draft.objections });
        dirty = true;
      }
      setStep(2);
    });
    detailsForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (writing) return;
      showError("");
      if (!validateDetailsForm()) return;
      if (catalogMode && !fields.querySelector("[data-catalog-choice]:checked")) {
        showSection("funnelConfig");
        showError("Selecione pelo menos um item do cat\xE1logo.");
        fields.querySelector("[data-catalog-picker]")?.focus();
        return;
      }
      const activeWorkspace = workspace;
      const revision = editorVersion;
      const current = () => inEditor(revision, activeWorkspace);
      const previous = existing;
      writing = true;
      save.disabled = true;
      remove.disabled = true;
      try {
        const definition = validateFunnelDefinition(objective, readDetails());
        const payload = {
          ...definition,
          behavior: readBehavior(),
          name: nameInput.value.trim(),
          ...previous ? { updated_at: previous.updated_at } : {}
        };
        const send = (body) => funnelsApi.write(activeWorkspace, previous?.id, previous ? "PATCH" : "POST", body);
        let response = await send(payload);
        let result = await response.json();
        if (!current()) return;
        if (result.code === "FUNNEL_CONFIRMATION") {
          if (!await confirmFunnelImpact(result) || !current()) return;
          response = await send({ ...payload, confirmation: result.confirmation });
          result = await response.json();
        }
        if (!current()) return;
        if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel salvar o funil.");
        dirty = false;
        void loadOnboarding();
        const leaving = leaveEditor();
        showToast(previous ? "Edi\xE7\xE3o do funil conclu\xEDda" : "Cria\xE7\xE3o do funil conclu\xEDda");
        await leaving;
      } catch (error) {
        if (current()) showError(error.message);
      } finally {
        writing = false;
        save.disabled = false;
        remove.disabled = false;
      }
    });
    list2.addEventListener("click", (event) => {
      const button = event.target.closest("[data-funnel-id]");
      if (button && !writing) void openEditor({ funnelId: button.dataset.funnelId });
    });
    remove.addEventListener("click", async () => {
      if (writing || !existing) return;
      const funnel = existing;
      const activeWorkspace = workspace;
      const revision = editorVersion;
      const current = () => inEditor(revision, activeWorkspace);
      writing = true;
      try {
        if (!await confirmDeletion(funnel, funnel.channels) || !current()) return;
        remove.disabled = true;
        save.disabled = true;
        showError("");
        const payload = { updated_at: funnel.updated_at };
        let response = await funnelsApi.write(activeWorkspace, funnel.id, "DELETE", payload);
        let result = await response.json();
        if (!current()) return;
        if (result.code === "FUNNEL_DELETE_CONFIRMATION") {
          const serverChannels = result.channels;
          const changed = serverChannels.length !== funnel.channels.length || serverChannels.some((item) => !funnel.channels.some((saved) => saved.channel === item.channel));
          if (changed && (!await confirmDeletion(funnel, serverChannels) || !current())) return;
          response = await funnelsApi.write(activeWorkspace, funnel.id, "DELETE", { ...payload, confirmation: result.confirmation });
          result = await response.json();
        }
        if (!current()) return;
        if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel excluir o funil.");
        void loadOnboarding();
        await leaveEditor();
      } catch (error) {
        if (current()) showError(error.message);
      } finally {
        writing = false;
        remove.disabled = false;
        save.disabled = false;
      }
    });
  }
})();
