"use strict";
(() => {
  // src/client/chat-message-view.ts
  function formatAudioSeconds(sec) {
    if (!isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return mins + ":" + (secs < 10 ? "0" : "") + secs;
  }
  function createChatAudioPlayers(getRoot) {
    const find = (id) => {
      const element = document.getElementById(id);
      return element && getRoot()?.contains(element) ? element : null;
    };
    let currentlyPlayingAudioId = null;
    function toggleAudioPlayback2(id) {
      const msgId = String(id);
      const audio = find("audioEl_" + msgId);
      const icon = find("audioIcon_" + msgId);
      if (!audio || !icon) return;
      if (currentlyPlayingAudioId && currentlyPlayingAudioId !== msgId) {
        const prevAudio = find("audioEl_" + currentlyPlayingAudioId);
        const prevIcon = find("audioIcon_" + currentlyPlayingAudioId);
        if (prevAudio) prevAudio.pause();
        if (prevIcon) prevIcon.className = "fa-solid fa-play text-[11px] ml-0.5";
      }
      if (audio.paused) {
        const playPromise = audio.play();
        currentlyPlayingAudioId = msgId;
        icon.className = "fa-solid fa-pause text-[11px]";
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {
            icon.className = "fa-solid fa-play text-[11px] ml-0.5";
            showToast("N\xE3o foi poss\xEDvel reproduzir este formato diretamente; use o \xEDcone de download.", "amber");
          });
        }
      } else {
        audio.pause();
        icon.className = "fa-solid fa-play text-[11px] ml-0.5";
      }
    }
    function toggleAudioTranscript2(msgId) {
      const box = find("transcriptBox_" + msgId);
      const lbl = find("btnTranscriptText_" + msgId);
      if (!box || !lbl) return;
      const willShow = box.classList.contains("hidden");
      if (willShow) {
        box.classList.remove("hidden");
        lbl.innerText = "Ocultar transcri\xE7\xE3o";
      } else {
        box.classList.add("hidden");
        lbl.innerText = "Exibir transcri\xE7\xE3o";
      }
    }
    function bindAudioPlayers2() {
      const audios = getRoot()?.querySelectorAll("audio[data-msg-id]");
      audios?.forEach((audio) => {
        const msgId = audio.getAttribute("data-msg-id");
        const range = find("audioRange_" + msgId);
        const timeLbl = find("audioTime_" + msgId);
        const icon = find("audioIcon_" + msgId);
        const controls = find("audioControls_" + msgId);
        const expiredBadge = find("audioExpired_" + msgId);
        audio.addEventListener("loadedmetadata", () => {
          if (timeLbl && isFinite(audio.duration)) {
            timeLbl.innerText = formatAudioSeconds(audio.duration);
          }
        });
        audio.addEventListener("timeupdate", () => {
          if (range && isFinite(audio.duration) && audio.duration > 0) {
            range.value = String(Math.round(audio.currentTime / audio.duration * 100));
          }
          if (timeLbl) {
            const totalStr = isFinite(audio.duration) ? " / " + formatAudioSeconds(audio.duration) : "";
            timeLbl.innerText = formatAudioSeconds(audio.currentTime) + totalStr;
          }
        });
        audio.addEventListener("ended", () => {
          if (icon) icon.className = "fa-solid fa-play text-[11px] ml-0.5";
          if (range) range.value = "0";
          if (timeLbl && isFinite(audio.duration)) {
            timeLbl.innerText = formatAudioSeconds(audio.duration);
          }
          if (currentlyPlayingAudioId === msgId) currentlyPlayingAudioId = null;
        });
        audio.addEventListener("pause", () => {
          if (icon) icon.className = "fa-solid fa-play text-[11px] ml-0.5";
        });
        audio.addEventListener("error", () => {
          if (controls) controls.classList.add("hidden");
          if (expiredBadge) expiredBadge.classList.remove("hidden");
        });
        if (range) {
          range.addEventListener("input", () => {
            if (isFinite(audio.duration) && audio.duration > 0) {
              audio.currentTime = Number(range.value) / 100 * audio.duration;
            }
          });
        }
      });
    }
    function pause() {
      getRoot()?.querySelectorAll("audio").forEach((audio) => {
        if (!audio.paused) audio.pause();
      });
      currentlyPlayingAudioId = null;
    }
    return { bindAudioPlayers: bindAudioPlayers2, toggleAudioPlayback: toggleAudioPlayback2, toggleAudioTranscript: toggleAudioTranscript2, pause };
  }
  function renderChatMessageBody(m, mediaUrl2, unavailable = "expirado (reten\xE7\xE3o de 30 dias)") {
    if (m.media_type === "audio") {
      const rawBody = String(m.body || "");
      const transcript = rawBody.replace(/^\[Áudio transcrito\]:\s*/i, "").trim();
      const hasTranscript = rawBody.toLowerCase().startsWith("[\xE1udio transcrito]:") && transcript.length > 0;
      const hasMedia = !!m.media_key;
      let html = '<div class="w-60 sm:w-72 max-w-full space-y-2">';
      if (hasMedia) {
        html += '<div id="audioControls_' + m.id + '" class="flex items-center gap-2.5 py-1"><button type="button" data-chat-action="play" data-msg-id="' + m.id + '" class="w-9 h-9 rounded-full pazo-filled flex items-center justify-center shrink-0 shadow-sm transition active:scale-95" title="Reproduzir \xE1udio"><i id="audioIcon_' + m.id + '" class="fa-solid fa-play text-[11px] ml-0.5"></i></button><div class="flex-1 min-w-0"><input id="audioRange_' + m.id + '" type="range" min="0" max="100" value="0" class="w-full h-1.5 bg-pazo-soft rounded-lg appearance-none cursor-pointer accent-[var(--pazo-accent)]"><div class="flex items-center justify-between text-[10px] text-pazo-muted mt-1"><span id="audioTime_' + m.id + '" class="font-mono">0:00</span><span class="flex items-center gap-1.5"><i class="fa-solid fa-microphone text-[var(--pazo-accent)]"></i><a href="' + mediaUrl2(m.id, void 0, true) + '" download title="Baixar \xE1udio" class="hover:text-[var(--pazo-accent)] transition"><i class="fa-solid fa-download"></i></a></span></div></div><audio id="audioEl_' + m.id + '" data-msg-id="' + m.id + '" preload="metadata" src="' + mediaUrl2(m.id) + '"></audio></div><div id="audioExpired_' + m.id + '" class="hidden text-[11px] text-pazo-muted italic py-1"><i class="fa-regular fa-clock mr-1"></i>\xC1udio ' + unavailable + "</div>";
      } else {
        html += '<div class="text-[11px] text-pazo-muted italic py-1"><i class="fa-solid fa-microphone-slash mr-1"></i>\xC1udio indispon\xEDvel</div>';
      }
      if (hasTranscript) {
        html += '<button type="button" data-chat-action="transcript" data-msg-id="' + m.id + '" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-pazo-soft hover:bg-pazo-accent-soft border border-pazo-line text-[11px] font-semibold text-pazo-text transition"><i class="fa-regular fa-file-lines text-[10px] text-[var(--pazo-accent)]"></i><span id="btnTranscriptText_' + m.id + '">Exibir transcri\xE7\xE3o</span></button><div id="transcriptBox_' + m.id + '" class="hidden p-2.5 rounded-xl bg-pazo-soft border border-pazo-line text-[11px] text-pazo-text leading-relaxed whitespace-pre-wrap break-words">' + escapeHtml(transcript) + "</div>";
      } else if (m.channel === "instagram" && rawBody && !rawBody.startsWith("[Mensagem de \xE1udio recebida]")) {
        html += '<div class="whitespace-pre-wrap break-words">' + escapeHtml(rawBody) + "</div>";
      }
      if (m.caption) html += '<div class="whitespace-pre-wrap break-words">' + escapeHtml(m.caption) + "</div>";
      html += "</div>";
      return html;
    }
    if (m.media_type === "image") {
      const caption = String(m.body || "").trim();
      const showCaption = caption && caption !== "[Imagem enviada pelo paciente]";
      let html = '<div class="space-y-2 max-w-[260px] sm:max-w-[300px]">';
      if (m.media_key) {
        html += '<div class="relative group"><img src="' + mediaUrl2(m.id) + '" alt="Foto enviada pelo paciente" data-chat-action="image" data-msg-id="' + m.id + '" class="w-full max-h-64 object-cover rounded-xl cursor-zoom-in border border-pazo-line bg-pazo-soft"><div class="hidden px-3 py-2 rounded-lg bg-pazo-soft border border-pazo-line text-[11px] text-pazo-muted italic"><i class="fa-regular fa-clock mr-1"></i>Foto ' + (unavailable.startsWith("expirado") ? "expirada (reten\xE7\xE3o de 30 dias)" : "indispon\xEDvel") + '</div></div><div class="flex items-center justify-between gap-2 text-[11px]"><button type="button" data-chat-action="image" data-msg-id="' + m.id + '" class="inline-flex items-center gap-1 text-pazo-muted hover:text-[var(--pazo-accent)] font-semibold transition"><i class="fa-solid fa-magnifying-glass-plus text-[10px]"></i><span>Ampliar</span></button><a href="' + mediaUrl2(m.id, void 0, true) + '" download class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-pazo-soft hover:bg-pazo-accent-soft border border-pazo-line text-pazo-text font-semibold transition"><i class="fa-solid fa-download text-[10px] text-[var(--pazo-accent)]"></i><span>Baixar foto</span></a></div>';
      } else {
        html += '<div class="text-[11px] text-pazo-muted italic">[Imagem indispon\xEDvel]</div>';
      }
      if (showCaption) {
        html += '<div class="whitespace-pre-wrap break-words">' + escapeHtml(caption) + "</div>";
      }
      html += "</div>";
      return html;
    }
    if (m.media_key && (m.media_type === "document" || m.media_type === "video")) {
      const label = m.media_type === "video" ? "Baixar v\xEDdeo" : "Baixar arquivo";
      return '<div class="space-y-1"><div class="whitespace-pre-wrap break-words">' + escapeHtml(m.body ?? "") + '</div><a href="' + mediaUrl2(m.id, void 0, true) + '" download class="underline">' + label + "</a></div>";
    }
    return '<div class="whitespace-pre-wrap break-words">' + escapeHtml(m.body ?? "") + "</div>";
  }
  function renderChatBubble({ isPatient, isHumanAgent = false, bodyHtml, timeStr, delivery }) {
    if (isPatient) {
      return `
      <div class="flex flex-col items-start max-w-[85%] md:max-w-[70%]">
        <div class="bg-pazo-panel text-pazo-text p-3 rounded-2xl rounded-tl-sm border border-pazo-line text-xs leading-relaxed">
          ${bodyHtml}
          <div class="text-[10px] text-pazo-muted text-right mt-1 font-mono tabular-nums">${timeStr}</div>
        </div>
      </div>
    `;
    } else {
      return `
      <div class="flex flex-col items-end max-w-[85%] md:max-w-[70%] ml-auto">
        <div class="${isHumanAgent ? "bg-pazo-soft border-pazo-line text-pazo-text" : "bg-pazo-accent-soft border-pazo-accent-line text-pazo-text"} p-3 rounded-2xl rounded-tr-sm border text-xs leading-relaxed">
          <div class="text-[10px] font-semibold mb-1 ${isHumanAgent ? "text-pazo-muted" : "text-pazo-accent"}">
            ${isHumanAgent ? "Voc\xEA" : "Atendente IA"}
          </div>
          ${bodyHtml}
          <div class="text-[10px] text-pazo-muted text-right mt-1 font-mono tabular-nums flex items-center justify-end gap-1">
            <span>${timeStr}</span>
            ${delivery ? `<i class="fa-solid fa-check-double text-[9px] text-pazo-accent" title="${delivery}" aria-hidden="true"></i>` : ""}
          </div>
        </div>
      </div>
    `;
    }
  }

  // src/shared/dashboard-navigation.ts
  function conversationTab(channel) {
    return channel === "instagram" ? "conversas/instagram" : "conversas";
  }

  // src/client/crm-widgets.ts
  var money = (cents) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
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
    const status = el("p", "", "pazo-field-hint");
    status.setAttribute("role", "status");
    form.append(field("Est\xE1gio", stage), estimateField, lostFields, gain, field("Tags separadas por v\xEDrgulas", tags), submit, status);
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
      status.textContent = "";
      try {
        await save(body, "record_sale" in body ? saleRequest?.key : void 0);
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : "Falha ao salvar.";
      } finally {
        submit.disabled = false;
      }
    });
    return form;
  }

  // src/client/chat-crm.ts
  function renderChatCrm(id, crm, followup, refresh, channel = "whatsapp") {
    const panel = document.getElementById("chatCrmDetail");
    const cadence = document.getElementById("chatFollowupDetail");
    if (!panel || !cadence) return;
    panel.hidden = !id || !crm || currentAccess?.modules?.crm !== true;
    cadence.hidden = !id || !followup || currentAccess?.modules?.followup !== true;
    panel.replaceChildren();
    cadence.replaceChildren();
    if (!id) return;
    const save = async (data, key) => {
      await workspaceApi("/api/channels/" + channel + "/conversations/" + encodeURIComponent(id) + "/crm", "PATCH", data, key);
      await refresh();
    };
    if (crm && !panel.hidden) {
      const stage = crm.stages.find((item) => item.id === crm.stage_id);
      panel.append(el("h4", "Oportunidade", "font-bold"));
      panel.append(el("p", stage?.name ?? "\u2014", "crm-chip"));
      if (crm.stage_kind === "won") panel.append(el("p", crm.sale_count ? money(crm.sales_total_cents) : "Sem venda registrada", "pazo-field-hint"));
      if (crm.tags.length) {
        const tags = el("div", void 0, "flex flex-wrap gap-1");
        for (const tag of crm.tags) tags.append(el("span", tag.name + (tag.applied_by === "ai" ? " \xB7 IA" : ""), "crm-chip"));
        panel.append(tags);
      }
      const editor = editOpportunity(crm, crm.stages, crm.lost_reasons, save);
      editor.hidden = true;
      const edit = button("Editar est\xE1gio e tags", () => {
        editor.hidden = !editor.hidden;
        edit.setAttribute("aria-expanded", String(!editor.hidden));
      });
      edit.setAttribute("aria-expanded", "false");
      panel.append(edit, editor);
    }
    if (followup && !cadence.hidden) {
      cadence.append(el("h4", "Follow-up", "font-bold"));
      const status = el("p", "", "pazo-field-hint");
      status.setAttribute("role", "status");
      if (followup.next_scheduled_at) cadence.append(el("p", "Pr\xF3ximo envio \xB7 " + localDate(followup.next_scheduled_at), "pazo-field-hint"));
      const consent = followup.followup_opt_out ? "Contato descadastrado" : followup.consent_active ? "Autoriza\xE7\xE3o ativa" : "Aguardando autoriza\xE7\xE3o";
      cadence.append(el("p", consent, "pazo-field-hint"));
      if (followup.consent_active && followup.followup_consent_source) cadence.append(el("p", followup.followup_consent_source, "pazo-field-hint"));
      const act = async (control, data) => {
        if (control.disabled) return;
        control.disabled = true;
        status.textContent = "";
        try {
          await save(data);
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : "Falha ao salvar.";
        } finally {
          control.disabled = false;
        }
      };
      const toggle = button(followup.followup_paused ? "Retomar follow-up" : "Pausar follow-up", () => void act(toggle, { followup_paused: !followup.followup_paused }));
      cadence.append(toggle);
      if (followup.followup_paused) cadence.append(el("p", "Ao retomar, a cad\xEAncia aguarda uma nova intera\xE7\xE3o eleg\xEDvel.", "pazo-field-hint"));
      if (followup.consent_active) {
        const revoke = button("Registrar descadastro", () => void act(revoke, { followup_opt_out: true }));
        cadence.append(revoke);
      } else {
        const form = el("form", void 0, "space-y-2");
        const source = el("input");
        source.required = true;
        source.maxLength = 160;
        source.placeholder = "Ex. autoriza\xE7\xE3o na conversa";
        const submit = el("button", "Registrar autoriza\xE7\xE3o", "pazo-primary");
        submit.type = "submit";
        form.append(field("Origem da autoriza\xE7\xE3o do contato", source), submit);
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          void act(submit, { followup_consent_source: source.value.trim() });
        });
        cadence.append(form);
      }
      cadence.append(status);
    }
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

  // src/client/chat-page.ts
  var listRequest = 0;
  var sending = false;
  var contactSearch = { query: "", results: [] };
  var contactSearchTimer;
  var olderMessages = [];
  var currentMessages = [];
  var olderCursor = null;
  function resetMessageHistory() {
    olderMessages = [];
    currentMessages = [];
    olderCursor = null;
  }
  function combineMessages(...pages) {
    const messages = /* @__PURE__ */ new Map();
    for (const page of pages) for (const message of page) messages.set(message.id, message);
    return [...messages.values()].sort((a, b) => (parseIsoDate(a.created_at)?.getTime() ?? 0) - (parseIsoDate(b.created_at)?.getTime() ?? 0) || a.id - b.id);
  }
  var activeChatChannel = () => dashboardState.activeChannel ?? "whatsapp";
  var attachmentInput = () => document.getElementById("chatAttachInput");
  function chatAiAvailable() {
    return currentAccess?.channels?.[activeChatChannel()]?.can_operate ?? currentAccess?.can_operate === true;
  }
  function updateChatComposer() {
    const selected = dashboardState.conversations?.find((c) => c.id === dashboardState.activeConversationId);
    const instagram = activeChatChannel() === "instagram";
    const available = Boolean(selected && (!instagram || selected.can_send));
    const input = document.getElementById("messageInput");
    if (input) {
      input.disabled = !available || sending || Boolean(attachmentInput()?.files?.length);
      input.placeholder = selected && !available ? "Conta do Instagram desconectada" : "Escreva sua mensagem";
    }
    const button2 = document.getElementById("sendBtn");
    if (button2) button2.disabled = !available || sending;
    const attach = document.getElementById("chatAttachButton");
    if (attach) {
      attach.hidden = !instagram;
      attach.disabled = !available || sending;
    }
  }
  function resetAttachment() {
    const input = attachmentInput();
    if (input) input.value = "";
    const button2 = document.getElementById("chatAttachButton");
    button2?.setAttribute("aria-label", "Anexar foto ou \xE1udio");
    const status = document.getElementById("chatAttachmentStatus");
    if (status) {
      status.textContent = "";
      status.hidden = true;
    }
  }
  function resetChatChannel(channel) {
    contactSearch = { query: "", results: [] };
    clearTimeout(contactSearchTimer);
    resetMessageHistory();
    dashboardState.activeChannel = channel;
    dashboardState.conversations = [];
    dashboardState.activeConversationId = null;
    dashboardState.activePhone = null;
    dashboardState.activeAiPaused = false;
    dashboardState.highestKnownMsgId = 0;
    dashboardState.highestActiveMsgId = 0;
    resetAttachment();
    closeImageLightbox();
    resetChatTracking();
    const search = document.getElementById("searchInput");
    search.value = "";
    search.placeholder = channel === "instagram" ? "Pesquisar conversa ou @usu\xE1rio\u2026" : "Pesquisar conversa ou telefone\u2026";
    document.getElementById("messageInput").value = "";
    document.getElementById("activeContactName").textContent = "Nenhuma conversa selecionada";
    document.getElementById("sideContactName").textContent = "Nenhuma conversa selecionada";
    for (const id of ["activeContactPhone", "sideContactPhone", "activeAvatar", "sideAvatar"]) document.getElementById(id).textContent = "\u2014";
    for (const id of ["activeAiBadge", "toggleAiBtn", "sideToggleAiBtn", "chatHandoffNotice", "sideHandoffNotice"]) {
      document.getElementById(id)?.classList.add("hidden");
    }
    for (const id of ["btnClearChat", "btnScheduleThisPatient"]) document.getElementById(id).disabled = true;
    document.getElementById("sideAiStatusText").textContent = "Aguardando sele\xE7\xE3o";
    document.getElementById("sideProcedureDetected").replaceChildren();
    document.getElementById("messagesArea").replaceChildren();
    updateChatComposer();
    document.getElementById("conversationList").innerHTML = '<p class="p-8 text-center text-pazo-muted text-xs" role="status">Sincronizando conversas\u2026</p>';
  }
  async function loadConversations(isAutoRefresh = false) {
    const request = ++listRequest;
    const channel = activeChatChannel();
    const revision = dashboardState.channelRevision;
    try {
      const res = await chatApi.list(channel);
      const data = await res.json();
      if (request !== listRequest || revision !== dashboardState.channelRevision) return;
      if (!res.ok) throw new Error(data.error || "Conversas indispon\xEDveis.");
      if (data.server_time) syncServerTime(data.server_time);
      dashboardState.conversations = (data.conversations || []).map((c) => ({ ...c, contact_wa_id: c.external_contact_id, last_status: c.last_status || "received" }));
      const countSpan = document.getElementById("chatCount");
      if (countSpan) countSpan.innerText = `${dashboardState.conversations.length} conversas ativas`;
      renderConversationList();
      updateChatComposer();
      if (dashboardState.activeConversationId) {
        const current = dashboardState.conversations.find((c) => c.id === dashboardState.activeConversationId);
        if (current && typeof current.ai_paused !== "undefined") {
          dashboardState.activeAiPaused = current.ai_paused === 1;
          updateAiStatusUI();
        }
      }
      if (!dashboardState.activeConversationId && dashboardState.conversations.length > 0 && !isAutoRefresh) {
        selectChat(dashboardState.conversations[0].id);
      }
    } catch (err) {
      if (request !== listRequest || revision !== dashboardState.channelRevision) return;
      console.error("Erro ao carregar conversas:", err);
      const list = dashboardState.conversations || [];
      const container = document.getElementById("conversationList");
      if (container && list.length === 0) {
        container.innerHTML = '<div class="p-8 text-center text-pazo-danger text-xs" role="alert">Erro ao sincronizar conversas. Tentando reconectar\u2026</div>';
      }
    }
  }
  function renderConversationList() {
    const container = document.getElementById("conversationList");
    const search = (document.getElementById("searchInput")?.value || "").toLowerCase().trim();
    const list = dashboardState.conversations || [];
    const filtered = list.filter(
      (c) => (c.contact_name || "").toLowerCase().includes(search) || ("@" + (c.contact_username || "")).toLowerCase().includes(search) || (c.contact_wa_id || "").includes(search) || (c.last_body || "").toLowerCase().includes(search)
    );
    const contacts = activeChatChannel() === "whatsapp" && search && search === contactSearch.query ? contactSearch.results.filter((contact) => !list.some((row) => row.external_contact_id === contact.contact_id)) : [];
    if (filtered.length === 0 && contacts.length === 0) {
      container.innerHTML = '<div class="p-8 text-center text-pazo-muted text-xs">Nenhuma conversa encontrada.</div>';
      return;
    }
    const channelAvailable = chatAiAvailable();
    const instagram = activeChatChannel() === "instagram";
    container.innerHTML = filtered.map((c) => {
      const trainingComplete = channelAvailable && (!instagram || Boolean(c.can_send));
      const isSelected = c.id === dashboardState.activeConversationId;
      const initial = (c.contact_name || c.contact_wa_id)[0].toUpperCase();
      const timeStr = formatConversationItemTime(c.last_created_at);
      const isAiOn = trainingComplete && c.ai_paused === 0;
      const statusDotClass = !trainingComplete ? "bg-rose-500" : isAiOn ? "bg-[var(--pazo-accent)]" : "bg-amber-500";
      const statusBadgeClass = !trainingComplete ? "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/40" : isAiOn ? "bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] border border-[var(--pazo-accent-line)] " : "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/40";
      const statusBadgeText = !trainingComplete ? "IA Desligada" : isAiOn ? "IA respondendo" : "IA Pausada";
      const campaign = currentAccess?.modules?.tracking && (c.attribution_campaign || (c.attribution_source === "meta_ctwa" ? "An\xFAncio Meta" : ""));
      return `
          <div data-chat-id="${c.id}"
            class="p-3.5 flex items-center gap-3 cursor-pointer transition select-none ${isSelected ? "bg-pazo-accent-soft border-l-2 border-pazo-accent" : "hover:bg-pazo-soft"}">
            <div class="relative shrink-0">
              <div class="w-10 h-10 rounded-full bg-pazo-soft border border-pazo-line text-pazo-text flex items-center justify-center font-semibold text-sm uppercase">
                ${escapeHtml(initial)}
              </div>
              <span class="absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-pazo-panel ${statusDotClass}"></span>
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2 mb-0.5">
                <h4 class="text-xs font-semibold text-pazo-text truncate">${escapeHtml(c.contact_name || c.contact_wa_id)}</h4>
                <span class="text-[10px] text-pazo-muted font-medium tabular-nums shrink-0">${timeStr}</span>
              </div>
              <p class="text-[11px] text-pazo-muted truncate">
                ${c.last_direction === "out" ? '<span class="text-pazo-text/70">Voc\xEA: </span>' : ""}${escapeHtml((c.last_body || "Sem mensagens").replace(/^\[Áudio transcrito\]:\s*/i, "\xC1udio: "))}
              </p>
              <div class="flex items-center gap-1.5 mt-1.5">
                <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${statusBadgeClass}">
                  ${statusBadgeText}
                </span>
                ${campaign ? `<span class="truncate rounded-md bg-pazo-soft border border-pazo-line px-1.5 py-0.5 text-[10px] font-medium text-pazo-muted">${escapeHtml(campaign)}</span>` : ""}
              </div>
            </div>
          </div>
        `;
    }).join("") + (contacts.length ? '<h3 class="px-3 pt-3 text-xs font-semibold">Contatos do WhatsApp</h3>' + contacts.map((contact) => `<button type="button" data-imported-contact="${escapeHtml(contact.contact_id)}"
          class="block w-full px-3 py-2 text-left text-xs hover:bg-pazo-soft">
          ${escapeHtml(contact.name || contact.username || contact.phone || "Contato do WhatsApp")}
          ${contact.phone ? '<span class="block text-pazo-muted">' + escapeHtml(contact.phone) + "</span>" : ""}
        </button>`).join("") : "");
  }
  async function selectChat(conversationId) {
    if (dashboardState.activeConversationId === conversationId && dashboardState.highestActiveMsgId > 0) return;
    const target = dashboardState.conversations.find((c) => c.id === conversationId);
    if (!target) return;
    resetMessageHistory();
    dashboardState.activeConversationId = conversationId;
    dashboardState.activePhone = target.external_contact_id || target.contact_wa_id;
    resetAttachment();
    document.getElementById("messageInput").value = "";
    dashboardState.highestActiveMsgId = 0;
    resetChatTracking();
    const phone = activeChatChannel() === "instagram" && target.contact_username ? "@" + target.contact_username : dashboardState.activePhone;
    const name = target.contact_name || phone;
    const initial = name[0].toUpperCase();
    document.getElementById("activeContactName").innerText = name;
    document.getElementById("activeContactPhone").innerText = phone;
    document.getElementById("activeAvatar").innerText = initial;
    document.getElementById("sideContactName").innerText = name;
    document.getElementById("sideContactPhone").innerText = phone;
    document.getElementById("sideAvatar").innerText = initial;
    applyCommercialLocks();
    updateChatComposer();
    document.getElementById("btnScheduleThisPatient").disabled = currentAccess?.modules?.agenda !== true;
    document.getElementById("btnClearChat").disabled = false;
    dashboardState.activeAiPaused = target ? target.ai_paused === 1 : false;
    updateAiStatusUI();
    renderConversationList();
    document.getElementById("messagesArea").innerHTML = `
        <div class="h-full flex items-center justify-center text-pazo-muted text-xs">
          <i class="fa-solid fa-circle-notch fa-spin text-sm mr-2 text-pazo-accent" aria-hidden="true"></i> Abrindo conversa\u2026
        </div>
      `;
    await loadActiveMessages();
  }
  async function loadActiveMessages() {
    const conversationId = dashboardState.activeConversationId;
    if (!conversationId) return;
    const channel = activeChatChannel();
    const revision = dashboardState.channelRevision;
    try {
      const res = await chatApi.messages(conversationId, channel);
      const data = await res.json();
      if (!res.ok || revision !== dashboardState.channelRevision || conversationId !== dashboardState.activeConversationId) return;
      if (data.server_time) syncServerTime(data.server_time);
      const msgs = data.messages || [];
      dashboardState.activeAiPaused = data.conversation?.ai_paused === 1;
      const target = dashboardState.conversations.find((item) => item.id === conversationId);
      if (target && data.conversation) {
        target.ai_paused = data.conversation.ai_paused;
        target.handoff_reason = data.conversation.handoff_reason ?? null;
        target.handoff_at = data.conversation.handoff_at ?? null;
      }
      updateAiStatusUI();
      if (msgs.length > 0) {
        dashboardState.highestActiveMsgId = data.latest_id ?? Math.max(...msgs.map((m) => m.id));
      }
      if (channel === "whatsapp") {
        if (!msgs.length) resetMessageHistory();
        currentMessages = msgs;
        if (!olderMessages.length) olderCursor = data.before ?? null;
        renderMessages(combineMessages(olderMessages, currentMessages));
      } else renderMessages(msgs);
      detectProcedureFromChat(msgs);
      renderChatTracking(data.attribution, data.conversions, Boolean(data.followup || data.crm));
      renderChatCrm(conversationId, data.crm, data.followup, async () => {
        if (revision === dashboardState.channelRevision && conversationId === dashboardState.activeConversationId) await loadActiveMessages();
      }, channel);
    } catch (err) {
      console.error("Erro ao carregar mensagens:", err);
    }
  }
  var conversionForm = document.getElementById("chatConversionForm");
  var conversionToggle = document.getElementById("toggleChatConversion");
  var trackingDialog = document.getElementById("chatTrackingDialog");
  var amountFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  var saleDateFormat = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
  var conversionDraft;
  var trackingConversation = null;
  var currentSaleCount = 0;
  function syncChatTrackingView() {
    const modules = currentAccess?.modules;
    const enabled = Boolean(dashboardState.activeConversationId && (modules?.tracking || modules?.crm || modules?.followup));
    const card = document.getElementById("chatTrackingCard");
    const mobileButton = document.getElementById("openChatTracking");
    const visible = enabled && trackingConversation === dashboardState.activeConversationId;
    if (card) card.hidden = !visible;
    if (mobileButton) mobileButton.hidden = !visible;
    for (const [id, allowed] of [["chatCrmDetail", modules?.crm], ["chatFollowupDetail", modules?.followup], ["chatAttributionDetails", modules?.tracking]]) {
      if (!allowed) document.getElementById(id)?.setAttribute("hidden", "");
    }
    if (!enabled && trackingDialog?.open) trackingDialog.close();
  }
  function resetChatTracking() {
    trackingConversation = null;
    conversionDraft = void 0;
    currentSaleCount = 0;
    renderChatCrm(null, null, null, loadActiveMessages);
    if (conversionForm) {
      conversionForm.reset();
      conversionForm.hidden = true;
    }
    conversionToggle?.setAttribute("aria-expanded", "false");
    const status = document.getElementById("chatConversionStatus");
    if (status) status.textContent = "";
    syncChatTrackingView();
  }
  function renderChatTracking(attribution, conversions, hasCrmDetails = false) {
    const details = document.getElementById("chatAttributionDetails");
    const total = document.getElementById("chatConversionTotal");
    const history = document.getElementById("chatConversionList");
    if (!details || !total || !history) return;
    trackingConversation = conversions || hasCrmDetails ? dashboardState.activeConversationId : null;
    currentSaleCount = conversions?.count ?? 0;
    details.hidden = currentAccess?.modules?.tracking !== true;
    document.getElementById("chatTrackingHeading").textContent = details.hidden ? "Oportunidade e follow-up" : "Origem do tr\xE1fego";
    document.getElementById("chatSales").hidden = !conversions;
    syncChatTrackingView();
    if (!conversions) return;
    details.replaceChildren();
    const source = attribution?.source;
    for (const [label, value] of [
      ["Origem", source === "meta_ctwa" ? "An\xFAncio Meta" : source === "text_rule" ? attribution.source_label || "Regra de mensagem" : source === "organic" ? "Org\xE2nica" : "Sem atribui\xE7\xE3o"],
      ["Campanha", attribution?.campaign_label],
      ["An\xFAncio", attribution?.ad_headline || attribution?.ad_source_id],
      ["Clique do WhatsApp", attribution?.has_ctwa_clid ? "Capturado" : "Sem identifica\xE7\xE3o"]
    ]) {
      if (!value) continue;
      const term = document.createElement("dt");
      term.className = "font-semibold";
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = value;
      details.append(term, description);
    }
    total.textContent = conversions.count ? conversions.count + (conversions.count === 1 ? " venda \xB7 " : " vendas \xB7 ") + amountFormat.format(conversions.total_cents / 100) : "Nenhuma venda registrada.";
    history.replaceChildren();
    for (const sale of conversions.recent) {
      const row = document.createElement("li");
      row.className = "rounded-lg border border-pazo-line bg-pazo-panel p-2 break-words";
      const date = /* @__PURE__ */ new Date(sale.created_at.replace(" ", "T") + "Z");
      const description = document.createElement("strong");
      description.textContent = amountFormat.format(sale.value_cents / 100) + " \xB7 " + sale.actor_name;
      const meta = document.createElement("p");
      meta.textContent = Number.isNaN(date.valueOf()) ? "" : saleDateFormat.format(date);
      row.append(description, meta);
      if (sale.notes) {
        const note = document.createElement("p");
        note.textContent = sale.notes;
        row.append(note);
      }
      history.append(row);
    }
  }
  conversionToggle?.addEventListener("click", async () => {
    if (!conversionForm) return;
    const id = dashboardState.activeConversationId;
    const opening = conversionForm.hidden;
    if (opening) await loadActiveMessages();
    if (id !== dashboardState.activeConversationId) return;
    conversionForm.hidden = !opening;
    conversionToggle.setAttribute("aria-expanded", String(opening));
    if (opening) conversionForm.querySelector("input")?.focus();
  });
  conversionForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const conversationId = dashboardState.activeConversationId;
    const status = document.getElementById("chatConversionStatus");
    const submit = event.submitter;
    if (!conversationId || !status || submit?.disabled || !currentAccess?.modules?.tracking && !currentAccess?.modules?.crm) return;
    const fields = new FormData(conversionForm);
    const value = Number(fields.get("value"));
    const notes = String(fields.get("notes") || "").trim();
    if (conversionDraft?.conversationId !== conversationId || conversionDraft.value !== value || conversionDraft.notes !== notes) {
      conversionDraft = { conversationId, value, notes, key: crypto.randomUUID(), expectedCount: currentSaleCount };
    }
    if (submit) submit.disabled = true;
    status.textContent = "Salvando venda\u2026";
    try {
      const response = await chatApi.conversion(conversationId, value, notes, conversionDraft.key, conversionDraft.expectedCount, activeChatChannel());
      const data = await response.json();
      if (conversationId !== dashboardState.activeConversationId) return;
      if (!response.ok) {
        if (response.status === 409) {
          conversionDraft = void 0;
          await loadActiveMessages();
        }
        throw new Error(data.error || "N\xE3o foi poss\xEDvel salvar a venda.");
      }
      conversionDraft = void 0;
      conversionForm.reset();
      conversionForm.hidden = true;
      conversionToggle?.setAttribute("aria-expanded", "false");
      status.textContent = "Venda registrada.";
      await loadActiveMessages();
    } catch (error) {
      if (conversationId === dashboardState.activeConversationId) status.textContent = error instanceof Error ? error.message : "N\xE3o foi poss\xEDvel salvar a venda.";
    } finally {
      if (submit) submit.disabled = false;
    }
  });
  document.getElementById("openChatTracking")?.addEventListener("click", () => {
    const card = document.getElementById("chatTrackingCard");
    if (!card || !trackingDialog || trackingDialog.open) return;
    document.getElementById("chatTrackingMobile")?.append(card);
    trackingDialog.showModal();
  });
  trackingDialog?.addEventListener("close", () => {
    const card = document.getElementById("chatTrackingCard");
    if (card) document.getElementById("chatTrackingHome")?.append(card);
  });
  var { bindAudioPlayers, toggleAudioPlayback, toggleAudioTranscript } = createChatAudioPlayers(() => document.getElementById("messagesArea"));
  function mediaUrl(id, attachment, download = false) {
    const query = new URLSearchParams({ msg_id: String(id) });
    const workspace = window.__PAZO_CONTEXT__?.workspaceSlug;
    if (workspace) query.set("w", workspace);
    if (attachment !== void 0) query.set("attachment", String(attachment));
    if (download) query.set("download", "1");
    return "/api/media?" + query.toString();
  }
  function openImageLightbox(msgId, attachment) {
    const modal = document.getElementById("imageLightboxModal");
    const img = document.getElementById("lightboxImg");
    const dl = document.getElementById("lightboxDownloadBtn");
    if (!modal || !img || !dl) return;
    delete modal.dataset.simulation;
    img.src = mediaUrl(msgId, attachment);
    dl.href = mediaUrl(msgId, attachment, true);
    modal.classList.remove("hidden");
  }
  function closeImageLightbox() {
    const modal = document.getElementById("imageLightboxModal");
    const img = document.getElementById("lightboxImg");
    if (modal) modal.classList.add("hidden");
    if (img) img.src = "";
  }
  async function loadOlderMessages(button2) {
    const id = dashboardState.activeConversationId;
    const before = olderCursor;
    if (!id || !before || activeChatChannel() !== "whatsapp" || button2.disabled) return;
    const revision = dashboardState.channelRevision;
    button2.disabled = true;
    try {
      const response = await chatApi.messages(id, "whatsapp", before);
      const data = await response.json();
      if (!response.ok) throw new Error();
      if (id !== dashboardState.activeConversationId || revision !== dashboardState.channelRevision) return;
      olderMessages = combineMessages(data.messages ?? [], olderMessages);
      olderCursor = data.before ?? null;
      renderMessages(combineMessages(olderMessages, currentMessages), true);
      document.querySelector('[data-chat-action="older"]')?.focus();
    } catch {
      showToast("N\xE3o foi poss\xEDvel carregar as mensagens anteriores.", "rose");
    } finally {
      button2.disabled = false;
    }
  }
  function renderMessages(msgs, keepScroll = false) {
    const area = document.getElementById("messagesArea");
    if (msgs.length === 0) {
      area.innerHTML = '<div class="h-full flex items-center justify-center text-pazo-muted text-xs">Nenhuma mensagem nesta conversa ainda.</div>';
      return;
    }
    const previousHeight = area.scrollHeight;
    const previousTop = area.scrollTop;
    let lastDateKey = null;
    const htmlParts = olderCursor && activeChatChannel() === "whatsapp" ? ['<button type="button" class="pazo-secondary self-center" data-chat-action="older">Carregar mensagens anteriores</button>'] : [];
    msgs.forEach((m) => {
      const d = parseIsoDate(m.created_at);
      const dateKey = d ? getBrasiliaDateKey(d) : "sem_data";
      if (d && dateKey !== lastDateKey) {
        lastDateKey = dateKey;
        const dividerLabel = getWhatsAppDateDividerLabel(d);
        htmlParts.push(`
            <div class="flex justify-center my-3.5 sticky top-1 z-10 select-none">
              <span class="px-3.5 py-1 rounded-lg text-[10px] font-semibold uppercase tracking-wider bg-pazo-panel text-pazo-muted border border-pazo-line">
                ${escapeHtml(dividerLabel)}
              </span>
            </div>
          `);
      }
      const isPatient = m.direction === "in";
      const isHumanAgent = m.status === "human";
      const timeStr = formatMessageTime(m.created_at);
      const extras = (m.attachments || []).map((file) => {
        const position = Number(file.position);
        const url = mediaUrl(m.id, position);
        return file.media_type === "image" ? `<img loading="lazy" src="${url}" alt="Foto da conversa" data-chat-action="image" data-msg-id="${m.id}" data-attachment="${position}" class="max-w-full max-h-64 rounded-xl cursor-zoom-in"><span class="hidden">Foto indispon\xEDvel</span>` : `<audio controls preload="metadata" src="${url}" class="max-w-full" aria-label="\xC1udio da conversa"></audio>`;
      }).join("");
      const bodyHtml = renderChatMessageBody(m, mediaUrl) + extras;
      htmlParts.push(renderChatBubble({
        isPatient,
        isHumanAgent,
        bodyHtml,
        timeStr,
        delivery: m.wa_origin === "business_app" ? "Enviada pelo celular" : m.wa_origin === "history" ? "Hist\xF3rico importado" : m.channel === "instagram" ? "Envio confirmado pela Meta" : "Entregue e sincronizado"
      }));
    });
    area.innerHTML = htmlParts.join("");
    bindAudioPlayers();
    area.scrollTop = keepScroll ? area.scrollHeight - previousHeight + previousTop : area.scrollHeight;
  }
  function updateAiStatusUI() {
    const badge = document.getElementById("activeAiBadge");
    const toggleBtn = document.getElementById("toggleAiBtn");
    const toggleText = document.getElementById("toggleAiText");
    const toggleIcon = document.getElementById("toggleAiIcon");
    const sideText = document.getElementById("sideAiStatusText");
    const sideBtn = document.getElementById("sideToggleAiBtn");
    const target = dashboardState.conversations.find((item) => item.id === dashboardState.activeConversationId);
    const reason = dashboardState.activeAiPaused ? target?.handoff_reason : null;
    for (const id of ["chatHandoffNotice", "sideHandoffNotice"]) {
      const notice = document.getElementById(id);
      if (!notice) continue;
      notice.classList.toggle("hidden", !reason);
      notice.querySelector("[data-handoff-reason]").textContent = typeof reason === "string" ? reason : "";
    }
    badge.classList.remove("hidden");
    toggleBtn.classList.remove("hidden");
    if (currentAccess && !chatAiAvailable() || activeChatChannel() === "instagram" && !target?.can_send) {
      badge.className = "text-xs text-pazo-muted";
      badge.textContent = "IA indispon\xEDvel neste canal";
      toggleBtn.classList.add("hidden");
      sideText.textContent = "IA indispon\xEDvel neste canal";
      sideBtn.classList.add("hidden");
      return;
    }
    if (currentUser?.canManageWorkspace && !isCrucialTrainingComplete(activeChatChannel())) {
      badge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60";
      badge.innerText = "Preencha os dados do neg\xF3cio";
      toggleBtn.className = "text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 transition shadow-sm";
      toggleIcon.className = "fa-solid fa-lock text-[10px]";
      toggleText.innerText = "Preencher informa\xE7\xF5es";
      sideText.innerText = "Aguardando dados do neg\xF3cio";
      sideText.className = "font-bold text-rose-600 dark:text-rose-400";
      sideBtn.classList.add("hidden");
      return;
    }
    sideBtn.classList.remove("hidden");
    if (dashboardState.activeAiPaused) {
      badge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60";
      badge.innerText = "Com a equipe";
      toggleBtn.className = "text-xs font-semibold px-3 py-1.5 rounded-xl pazo-filled flex items-center gap-1.5 transition shadow-sm";
      toggleIcon.className = "fa-solid fa-play text-[10px]";
      toggleText.innerText = "Reativar IA neste Chat";
      sideText.innerText = "IA Pausada (Voc\xEA no controle)";
      sideText.className = "font-bold text-amber-600 dark:text-amber-400";
    } else {
      badge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] border border-[var(--pazo-accent-line)] ";
      badge.innerText = "IA dispon\xEDvel";
      toggleBtn.className = "text-xs font-semibold px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1.5 transition shadow-sm";
      toggleIcon.className = "fa-solid fa-pause text-[10px]";
      toggleText.innerText = "Pausar IA (Assumir)";
      sideText.innerText = "IA dispon\xEDvel nesta conversa";
      sideText.className = "font-bold text-[var(--pazo-accent)] ";
    }
  }
  async function handleSendMessage(e) {
    e.preventDefault();
    const input = document.getElementById("messageInput");
    const conversationId = dashboardState.activeConversationId;
    const revision = dashboardState.channelRevision;
    const channel = activeChatChannel();
    const message = channel === "instagram" && attachmentInput()?.files?.[0] || input.value.trim();
    if (sending || !message || !conversationId) return;
    const isCurrent = () => revision === dashboardState.channelRevision && conversationId === dashboardState.activeConversationId;
    sending = true;
    updateChatComposer();
    try {
      const res = await chatApi.send(conversationId, message, channel);
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const data = await res.json();
      if (!isCurrent()) return;
      if (data.success || data.sent_parts || data.uncertain) {
        if (typeof message === "string") input.value = "";
        resetAttachment();
      }
      if (data.ai_paused) {
        dashboardState.activeAiPaused = true;
        const target = dashboardState.conversations.find((c) => c.id === conversationId);
        if (target) target.ai_paused = 1;
        updateAiStatusUI();
        renderConversationList();
      }
      if (data.warning) showToast(data.warning, "amber");
      else if (!res.ok || !data.success) throw new Error(data.error || "Erro ao enviar mensagem");
      if (data.success || data.sent_parts) await loadActiveMessages();
      if (isCurrent()) await loadConversations(true);
    } catch (err) {
      if (isCurrent()) showToast(err instanceof Error ? err.message : "Erro ao enviar mensagem", "rose");
    } finally {
      sending = false;
      updateChatComposer();
    }
  }
  async function handleToggleAi() {
    const conversationId = dashboardState.activeConversationId;
    if (!conversationId) return;
    if (currentUser?.canManageWorkspace && !isCrucialTrainingComplete(activeChatChannel())) {
      goToTrainingAndHighlightMissing();
      return;
    }
    const targetState = !dashboardState.activeAiPaused;
    const revision = dashboardState.channelRevision;
    try {
      const res = await chatApi.pause(conversationId, targetState, activeChatChannel());
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (revision !== dashboardState.channelRevision || conversationId !== dashboardState.activeConversationId) return;
      dashboardState.activeAiPaused = data.ai_paused ?? targetState;
      const target = dashboardState.conversations.find((c) => c.id === conversationId);
      if (target) {
        target.ai_paused = dashboardState.activeAiPaused ? 1 : 0;
        target.handoff_reason = data.handoff_reason ?? null;
        target.handoff_at = data.handoff_at ?? null;
      }
      updateAiStatusUI();
      renderConversationList();
      await loadConversations(true);
    } catch (err) {
      showToast("N\xE3o foi poss\xEDvel alterar o status da IA.", "rose");
    }
  }
  function detectProcedureFromChat(msgs) {
    const container = document.getElementById("sideProcedureDetected");
    const allText = msgs.map((m) => m.body).join(" ").toLowerCase();
    const procedures = [
      "botox",
      "toxina botul\xEDnica",
      "preenchimento",
      "harmoniza\xE7\xE3o",
      "clareamento",
      "aparelho",
      "invisalign",
      "implante",
      "lentes",
      "canal",
      "limpeza",
      "siso",
      "papada"
    ];
    const found = procedures.filter((p) => allText.includes(p));
    if (found.length > 0) {
      container.innerHTML = found.map(
        (p) => `<span class="inline-block px-2 py-0.5 rounded-md bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] font-bold text-[10px] mr-1 mb-1 capitalize border border-[var(--pazo-accent-line)] ">${p}</span>`
      ).join("");
    } else {
      container.innerText = "Em an\xE1lise pela conversa...";
    }
  }
  function openAppointmentModalForCurrentPatient() {
    if (!dashboardState.activePhone) return;
    const target = dashboardState.conversations.find((c) => c.id === dashboardState.activeConversationId);
    const name = target?.contact_name || "";
    document.getElementById("appPatientName").value = name;
    document.getElementById("appPatientPhone").value = activeChatChannel() === "instagram" ? "" : dashboardState.activePhone;
    if (activeChatChannel() === "instagram") {
      openAppointmentModal("", "", "09:00", dashboardState.activeConversationId, "instagram");
    } else openAppointmentModal("", "", "09:00", dashboardState.activeConversationId);
  }
  async function handleClearCurrentChat() {
    const conversationId = dashboardState.activeConversationId;
    const revision = dashboardState.channelRevision;
    if (!conversationId) return;
    const channel = activeChatChannel();
    await window.pazoUI.runConfirmedAction({
      title: "Apagar hist\xF3rico de mensagens?",
      action: "Apagar hist\xF3rico",
      danger: true
    }, async () => {
      try {
        const res = await chatApi.clear(conversationId, channel);
        if (!res.ok) throw new Error("N\xE3o foi poss\xEDvel limpar o hist\xF3rico.");
        if (revision !== dashboardState.channelRevision || conversationId !== dashboardState.activeConversationId) return;
        await loadActiveMessages();
        await loadConversations(true);
      } catch (err) {
        showToast("N\xE3o foi poss\xEDvel limpar o hist\xF3rico.", "rose");
      }
    });
  }
  function filterChats() {
    clearTimeout(contactSearchTimer);
    renderConversationList();
    const query = (document.getElementById("searchInput")?.value || "").toLowerCase().trim();
    if (activeChatChannel() !== "whatsapp" || query.length < 2) return;
    const revision = dashboardState.channelRevision;
    contactSearchTimer = setTimeout(async () => {
      try {
        const response = await chatApi.contacts(query);
        if (!response.ok) return;
        const data = await response.json();
        if (revision !== dashboardState.channelRevision || (document.getElementById("searchInput")?.value || "").toLowerCase().trim() !== query) return;
        contactSearch = { query, results: data.contacts ?? [] };
        renderConversationList();
      } catch {
      }
    }, 250);
  }
  async function openImportedContact(contact) {
    const revision = dashboardState.channelRevision;
    try {
      const response = await chatApi.openContact(contact);
      const data = await response.json();
      if (!response.ok) throw new Error();
      if (revision !== dashboardState.channelRevision) return;
      await loadConversations(true);
      if (revision === dashboardState.channelRevision) await selectChat(data.conversation_id);
    } catch {
      showToast("N\xE3o foi poss\xEDvel abrir o contato.", "rose");
    }
  }
  document.getElementById("chatAttachButton")?.addEventListener("click", () => {
    if (attachmentInput()?.files?.length) {
      resetAttachment();
      updateChatComposer();
    } else attachmentInput()?.click();
  });
  attachmentInput()?.addEventListener("change", () => {
    const file = attachmentInput()?.files?.[0];
    const status = document.getElementById("chatAttachmentStatus");
    if (status && file) {
      status.textContent = file.name + " \xB7 Clique no clipe para remover.";
      status.hidden = false;
      document.getElementById("chatAttachButton")?.setAttribute("aria-label", "Remover anexo");
    } else resetAttachment();
    updateChatComposer();
  });
  document.getElementById("searchInput")?.addEventListener("input", filterChats);
  document.getElementById("chatSendForm")?.addEventListener("submit", handleSendMessage);
  for (const id of ["toggleAiBtn", "sideToggleAiBtn"])
    document.getElementById(id)?.addEventListener("click", handleToggleAi);
  document.getElementById("btnScheduleThisPatient")?.addEventListener("click", openAppointmentModalForCurrentPatient);
  document.getElementById("btnClearChat")?.addEventListener("click", handleClearCurrentChat);
  document.getElementById("conversationList")?.addEventListener("click", (event) => {
    const row = event.target.closest("[data-chat-id]");
    if (row) selectChat(row.dataset.chatId);
    else {
      const contact = event.target.closest("[data-imported-contact]")?.dataset.importedContact;
      if (contact) void openImportedContact(contact);
    }
  });
  document.getElementById("messagesArea")?.addEventListener("click", (event) => {
    const control = event.target.closest("[data-chat-action]");
    if (!control) return;
    const id = Number(control.dataset.msgId);
    if (control.dataset.chatAction === "older") void loadOlderMessages(control);
    if (control.dataset.chatAction === "play") toggleAudioPlayback(id);
    if (control.dataset.chatAction === "transcript") toggleAudioTranscript(id);
    if (control.dataset.chatAction === "image") openImageLightbox(id, control.dataset.attachment === void 0 ? void 0 : Number(control.dataset.attachment));
  });
  document.getElementById("messagesArea")?.addEventListener("error", (event) => {
    if (event.target.matches('img[data-chat-action="image"]')) {
      event.target.classList.add("hidden");
      event.target.nextElementSibling?.classList.remove("hidden");
    }
  }, true);
  document.getElementById("viewChat")?.addEventListener("click", (event) => {
    const action = event.target.closest("[data-chat-nav]")?.dataset.chatNav;
    if (action === "business-config") goToTrainingAndHighlightMissing();
  });
  async function openChannelChat(channel, conversationId) {
    if (activeChatChannel() !== channel) resetChatChannel(channel);
    if (!currentAccess?.can_read_history) return;
    const revision = dashboardState.channelRevision;
    await loadConversations(Boolean(conversationId));
    if (conversationId && revision === dashboardState.channelRevision && document.body.dataset.view === "chat") {
      await selectChat(conversationId);
    }
  }
  async function openCrmChat(id, channel = "whatsapp") {
    await window.selectNavigationTab?.(conversationTab(channel), { conversationId: id });
  }
  Object.assign(window, { openChannelChat, openCrmChat, updateChatComposer, loadConversations, renderConversationList, selectChat, loadActiveMessages, syncChatTrackingView, toggleAudioPlayback, toggleAudioTranscript, openImageLightbox, closeImageLightbox, updateAiStatusUI, handleSendMessage, handleToggleAi, openAppointmentModalForCurrentPatient, handleClearCurrentChat, filterChats });
})();
