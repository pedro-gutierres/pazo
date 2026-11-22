"use strict";
(() => {
  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };

  // src/http.ts
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/simulation-media.ts
  var SIMULATION_AUDIO_SECONDS = 120;
  var formats = {
    "image/jpeg": "image",
    "image/png": "image",
    "application/pdf": "pdf",
    "text/plain": "text",
    "audio/wav": "audio",
    "audio/x-wav": "audio",
    "audio/wave": "audio",
    "audio/mpeg": "audio",
    "audio/mp4": "audio",
    "audio/x-m4a": "audio",
    "audio/ogg": "audio",
    "application/ogg": "audio"
  };
  var extensions = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    pdf: "application/pdf",
    txt: "text/plain",
    wav: "audio/wav",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    ogg: "audio/ogg",
    opus: "audio/ogg"
  };
  var SIMULATION_MEDIA_LIMIT = {
    image: 5 * 1024 ** 2,
    pdf: 5 * 1024 ** 2,
    text: 32 * 1024,
    audio: 10 * 1024 ** 2
  };
  var SIMULATION_MEDIA_HINT = "Use JPEG, PNG ou PDF de at\xE9 5 MB, TXT de at\xE9 32 KB ou \xE1udio WAV, MP3, M4A ou OGG/Opus de at\xE9 2 minutos e 10 MB.";
  function simulationFileType(file) {
    const declared = file.type.split(";", 1)[0].trim().toLowerCase();
    const mime = declared && declared !== "application/octet-stream" ? declared : extensions[file.name.split(".").pop()?.toLowerCase() ?? ""];
    if (!mime || !Object.hasOwn(formats, mime)) return null;
    return { mime, kind: formats[mime] };
  }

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
    function toggleAudioPlayback(id) {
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
    function toggleAudioTranscript(msgId) {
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
    function bindAudioPlayers() {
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
    return { bindAudioPlayers, toggleAudioPlayback, toggleAudioTranscript, pause };
  }
  function renderChatMessageBody(m, mediaUrl, unavailable = "expirado (reten\xE7\xE3o de 30 dias)") {
    if (m.media_type === "audio") {
      const rawBody = String(m.body || "");
      const transcript = rawBody.replace(/^\[Áudio transcrito\]:\s*/i, "").trim();
      const hasTranscript = rawBody.toLowerCase().startsWith("[\xE1udio transcrito]:") && transcript.length > 0;
      const hasMedia = !!m.media_key;
      let html = '<div class="w-60 sm:w-72 max-w-full space-y-2">';
      if (hasMedia) {
        html += '<div id="audioControls_' + m.id + '" class="flex items-center gap-2.5 py-1"><button type="button" data-chat-action="play" data-msg-id="' + m.id + '" class="w-9 h-9 rounded-full pazo-filled flex items-center justify-center shrink-0 shadow-sm transition active:scale-95" title="Reproduzir \xE1udio"><i id="audioIcon_' + m.id + '" class="fa-solid fa-play text-[11px] ml-0.5"></i></button><div class="flex-1 min-w-0"><input id="audioRange_' + m.id + '" type="range" min="0" max="100" value="0" class="w-full h-1.5 bg-neutral-200 dark:bg-neutral-600 rounded-lg appearance-none cursor-pointer accent-[var(--pazo-accent)]"><div class="flex items-center justify-between text-[10px] text-neutral-500 dark:text-neutral-300 mt-1"><span id="audioTime_' + m.id + '" class="font-mono">0:00</span><span class="flex items-center gap-1.5"><i class="fa-solid fa-microphone text-[var(--pazo-accent)]"></i><a href="' + mediaUrl(m.id, void 0, true) + '" download title="Baixar \xE1udio" class="hover:text-[var(--pazo-accent)] transition"><i class="fa-solid fa-download"></i></a></span></div></div><audio id="audioEl_' + m.id + '" data-msg-id="' + m.id + '" preload="metadata" src="' + mediaUrl(m.id) + '"></audio></div><div id="audioExpired_' + m.id + '" class="hidden text-[11px] text-neutral-400 italic py-1"><i class="fa-regular fa-clock mr-1"></i>\xC1udio ' + unavailable + "</div>";
      } else {
        html += '<div class="text-[11px] text-neutral-400 italic py-1"><i class="fa-solid fa-microphone-slash mr-1"></i>\xC1udio indispon\xEDvel</div>';
      }
      if (hasTranscript) {
        html += '<button type="button" data-chat-action="transcript" data-msg-id="' + m.id + '" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-700/60 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 transition"><i class="fa-regular fa-file-lines text-[10px] text-[var(--pazo-accent)]"></i><span id="btnTranscriptText_' + m.id + '">Exibir transcri\xE7\xE3o</span></button><div id="transcriptBox_' + m.id + '" class="hidden p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200/70 dark:border-neutral-700/60 text-[11px] text-neutral-700 dark:text-neutral-200 leading-relaxed whitespace-pre-wrap break-words">' + escapeHtml(transcript) + "</div>";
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
        html += '<div class="relative group"><img src="' + mediaUrl(m.id) + '" alt="Foto enviada pelo paciente" data-chat-action="image" data-msg-id="' + m.id + '" class="w-full max-h-64 object-cover rounded-xl cursor-zoom-in border border-neutral-200/60 dark:border-neutral-700/50 bg-neutral-100 dark:bg-neutral-900"><div class="hidden px-3 py-2 rounded-lg bg-neutral-100 dark:bg-neutral-800/70 text-[11px] text-neutral-400 italic"><i class="fa-regular fa-clock mr-1"></i>Foto ' + (unavailable.startsWith("expirado") ? "expirada (reten\xE7\xE3o de 30 dias)" : "indispon\xEDvel") + '</div></div><div class="flex items-center justify-between gap-2 text-[11px]"><button type="button" data-chat-action="image" data-msg-id="' + m.id + '" class="inline-flex items-center gap-1 text-neutral-500 dark:text-neutral-300 hover:text-[var(--pazo-accent)] dark:hover:text-[var(--pazo-accent)] font-semibold transition"><i class="fa-solid fa-magnifying-glass-plus text-[10px]"></i><span>Ampliar</span></button><a href="' + mediaUrl(m.id, void 0, true) + '" download class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-700/60 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-semibold transition"><i class="fa-solid fa-download text-[10px] text-[var(--pazo-accent)]"></i><span>Baixar foto</span></a></div>';
      } else {
        html += '<div class="text-[11px] text-neutral-400 italic">[Imagem indispon\xEDvel]</div>';
      }
      if (showCaption) {
        html += '<div class="whitespace-pre-wrap break-words">' + escapeHtml(caption) + "</div>";
      }
      html += "</div>";
      return html;
    }
    return '<div class="whitespace-pre-wrap break-words">' + escapeHtml(m.body ?? "") + "</div>";
  }
  function renderChatBubble({ isPatient, isHumanAgent = false, bodyHtml, timeStr, delivery }) {
    if (isPatient) {
      return `
      <div class="flex flex-col items-start max-w-[85%] md:max-w-[70%]">
        <div class="bg-white dark:bg-[#202020] text-neutral-800 dark:text-neutral-100 p-3 rounded-2xl rounded-tl-sm shadow-sm border border-neutral-200/50 dark:border-neutral-700/30 text-xs leading-relaxed">
          ${bodyHtml}
          <div class="text-[9px] text-neutral-400 dark:text-neutral-400 text-right mt-1 font-mono">${timeStr}</div>
        </div>
      </div>
    `;
    } else {
      return `
      <div class="flex flex-col items-end max-w-[85%] md:max-w-[70%] ml-auto">
        <div class="${isHumanAgent ? "bg-neutral-50 dark:bg-neutral-950/70 border-neutral-200 dark:border-neutral-800/60 text-neutral-950 dark:text-neutral-100" : "bg-[var(--pazo-accent-soft)] border-[var(--pazo-accent-line)] text-neutral-900 dark:text-white"} p-3 rounded-2xl rounded-tr-sm shadow-sm border text-xs leading-relaxed">
          <div class="text-[9px] font-bold uppercase tracking-wider mb-1 ${isHumanAgent ? "text-neutral-600 dark:text-neutral-300" : "text-[var(--pazo-accent)] "}">
            ${isHumanAgent ? "Voc\xEA" : "Atendente IA"}
          </div>
          ${bodyHtml}
          <div class="text-[9px] opacity-75 text-right mt-1 font-mono flex items-center justify-end gap-1">
            <span>${timeStr}</span>
            ${delivery ? `<i class="fa-solid fa-check-double text-[9px] text-[var(--pazo-accent)]" title="${delivery}"></i>` : ""}
          </div>
        </div>
      </div>
    `;
    }
  }

  // src/client/simulation-recording.ts
  var sampleRate = 16e3;
  async function toWav(recorded) {
    const context = new OfflineAudioContext(1, sampleRate * SIMULATION_AUDIO_SECONDS, sampleRate);
    const decoded = await context.decodeAudioData(await recorded.arrayBuffer());
    const samples = Math.min(decoded.length, context.length);
    if (!samples) throw new Error("A grava\xE7\xE3o est\xE1 vazia.");
    const bytes = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(bytes);
    const tag = (offset, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    tag(0, "RIFF");
    view.setUint32(4, bytes.byteLength - 8, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, "data");
    view.setUint32(40, samples * 2, true);
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
    for (let i = 0; i < samples; i++) {
      const average = channels.reduce((sum, channel) => sum + channel[i], 0) / channels.length;
      view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, average)) * 32767), true);
    }
    return new File([bytes], "Grava\xE7\xE3o.wav", { type: "audio/wav" });
  }
  async function startSimulationRecording(signal) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const releaseMic = () => stream.getTracks().forEach((track) => track.stop());
    if (signal.aborted) {
      releaseMic();
      throw signal.reason;
    }
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64e3 });
      recorder.start();
    } catch (error) {
      releaseMic();
      throw error;
    }
    const chunks = [];
    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
      releaseMic();
    };
    const timer = window.setTimeout(stop, SIMULATION_AUDIO_SECONDS * 1e3);
    const done = new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        releaseMic();
      };
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        cleanup();
        if (signal.aborted) resolve(null);
        else toWav(new Blob(chunks, { type: recorder.mimeType })).then(resolve, reject);
      };
      recorder.onerror = () => {
        stop();
        cleanup();
        reject(new Error("N\xE3o foi poss\xEDvel gravar o \xE1udio."));
      };
      signal.addEventListener("abort", stop, { once: true });
    });
    return { stop, done };
  }

  // src/client/simulation-page.ts
  var simulationActionLabels = {
    handoff: "Encaminhamento simulado",
    schedule: "Agendamento simulado",
    confirm: "Confirma\xE7\xE3o de hor\xE1rio simulada"
  };
  var newSession = () => ({ progress: "pending", turns: [], draft: "", sending: false, error: "", retry: false });
  var root = document.getElementById("attendanceSimulation");
  if (root) {
    let rememberProgress2 = function(target, progress) {
      sessions[target].progress = progress;
      try {
        if (progress === "pending") sessionStorage.removeItem(progressKey(target));
        else sessionStorage.setItem(progressKey(target), progress);
      } catch {
      }
    }, discardRecording2 = function() {
      recording?.controller.abort();
      recording = void 0;
    }, clearSession2 = function(state) {
      state.cancelPending?.();
      if (state.attachment) URL.revokeObjectURL(state.attachment.url);
      for (const item of state.turns) if (item.attachment) URL.revokeObjectURL(item.attachment.url);
    }, renderTurn2 = function(turn) {
      const media = turn.attachment;
      let bodyHtml;
      if (media?.kind === "audio" || media?.kind === "image") {
        bodyHtml = renderChatMessageBody({
          id: turn.id,
          media_type: media.kind,
          media_key: true,
          body: turn.transcript ? "[\xC1udio transcrito]: " + turn.transcript : turn.content,
          caption: media.kind === "audio" ? turn.content : void 0
        }, () => escapeHtml(media.url), "indispon\xEDvel");
      } else {
        bodyHtml = (media ? `<a class="pazo-text-button" href="${escapeHtml(media.url)}" download="${escapeHtml(media.file.name)}"><i class="fa-regular fa-file-lines" aria-hidden="true"></i>${escapeHtml(media.file.name)}</a>` : "") + `<div class="whitespace-pre-wrap break-words">${escapeHtml(turn.content)}</div>`;
      }
      if (turn.action) bodyHtml += '<p class="pazo-simulation-action">' + simulationActionLabels[turn.action] + "</p>";
      return renderChatBubble({ isPatient: turn.role === "user", bodyHtml, timeStr: turn.time });
    }, renderMessages2 = function(state) {
      const pending = state.sending ? state.attempt : void 0;
      if (previousTurns === state.turns && previousPending === pending) return;
      previousTurns = state.turns;
      previousPending = pending;
      players.pause();
      const content = state.turns.map(renderTurn2);
      if (pending) content.push(renderTurn2({ id: "sim-pending", role: "user", content: pending.text, attachment: pending.attachment, time: time() }));
      messages.innerHTML = content.length ? content.join("") : '<div class="h-full flex items-center justify-center text-neutral-400 text-xs">Escreva como se fosse um cliente do neg\xF3cio.</div>';
      players.bindAudioPlayers();
      messages.scrollTop = messages.scrollHeight;
    }, render2 = function() {
      const state = active();
      const editable = canManage && ready && !state.sending;
      visible(root, canManage);
      const compact = !ready && !state.turns.length && !state.sending;
      root.classList.toggle("pazo-simulation-compact", compact);
      visible(messages, !compact);
      visible(field("simulationForm"), ready);
      field("simulationChannelLabel").textContent = channelNames[channel];
      field("simulationChannelIcon").className = "fa-brands fa-" + channel;
      input.disabled = !editable;
      attach.disabled = !editable || Boolean(recording);
      microphone.disabled = !editable || Boolean(recording && (!recording.stop || recording.converting));
      microphone.setAttribute("aria-label", recording ? "Concluir grava\xE7\xE3o" : "Gravar \xE1udio");
      microphone.firstElementChild.className = recording ? "fa-solid fa-stop" : "fa-solid fa-microphone";
      field("simulationSend").disabled = !editable || Boolean(recording) || !state.draft.trim() && !state.attachment;
      reset.disabled = !state.turns.length && !state.draft && !state.attachment && !state.sending && !recording && !state.error;
      visible(reset, ready || !reset.disabled);
      const status = !ready ? window.hasPendingFunnel?.(channel) ? "Salve o v\xEDnculo do canal antes de simular." : "Conclua os dados do neg\xF3cio e selecione o funil do canal para come\xE7ar o teste." : recording ? recording.converting ? "Preparando \xE1udio\u2026" : recording.stop ? "Gravando\u2026" : "Aguardando acesso ao microfone\u2026" : state.sending ? "A IA est\xE1 respondendo\u2026" : state.error;
      notice.textContent = status;
      visible(notice, Boolean(status));
      visible(retry, editable && state.retry && !recording);
      visible(recordingCancel, Boolean(recording));
      visible(field("simulationEdit"), !ready);
      if (previousPreview !== state.attachment) {
        previousPreview = state.attachment;
        preview.replaceChildren();
        if (state.attachment) {
          const name = document.createElement("span");
          name.textContent = state.attachment.file.name;
          const remove2 = document.createElement("button");
          remove2.type = "button";
          remove2.className = "pazo-text-button";
          remove2.textContent = "Remover anexo";
          remove2.onclick = () => setAttachment2(void 0);
          preview.append(name, remove2);
          if (state.attachment.kind === "audio") {
            const player = document.createElement("audio");
            player.controls = true;
            player.src = state.attachment.url;
            player.setAttribute("aria-label", "Ouvir \xE1udio antes de enviar");
            preview.append(player);
          }
        }
      }
      const remove = preview.querySelector("button");
      if (remove) remove.disabled = !editable || Boolean(recording);
      visible(preview, Boolean(state.attachment) && !state.sending);
      renderMessages2(state);
    }, setAttachment2 = function(file) {
      const state = active();
      if (file) {
        const info = simulationFileType(file);
        if (!info || !file.size || file.size > SIMULATION_MEDIA_LIMIT[info.kind]) {
          state.error = SIMULATION_MEDIA_HINT;
          render2();
          return;
        }
        if (state.attachment) URL.revokeObjectURL(state.attachment.url);
        state.attachment = { file, url: URL.createObjectURL(file), kind: info.kind };
      } else {
        if (state.attachment) URL.revokeObjectURL(state.attachment.url);
        state.attachment = void 0;
      }
      state.error = "";
      state.retry = false;
      state.attempt = void 0;
      render2();
    };
    rememberProgress = rememberProgress2, discardRecording = discardRecording2, clearSession = clearSession2, renderTurn = renderTurn2, renderMessages = renderMessages2, render = render2, setAttachment = setAttachment2;
    const field = (id) => document.getElementById(id);
    const messages = field("simulationMessages");
    const input = field("simulationInput");
    const fileInput = field("simulationFile");
    const attach = field("simulationAttach");
    const microphone = field("simulationRecord");
    const reset = field("simulationReset");
    const recordingCancel = field("simulationCancelRecording");
    const retry = field("simulationRetry");
    const notice = field("simulationNotice");
    const preview = field("simulationAttachment");
    const players = createChatAudioPlayers(() => messages);
    const sessions = { whatsapp: newSession(), instagram: newSession() };
    let owner = "";
    let revisions = {};
    let channel = "whatsapp";
    let ready = false;
    let canManage = false;
    let recording;
    let previousTurns;
    let previousPending;
    let previousPreview;
    let mediaId = 0;
    const audioSupported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.OfflineAudioContext);
    const active = () => sessions[channel];
    const time = () => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(/* @__PURE__ */ new Date());
    const visible = (element, show) => {
      element.hidden = !show;
      element.classList.toggle("hidden", !show);
    };
    const progressKey = (target) => "pazo_attendance_test:" + owner + ":" + target + ":" + (revisions[target] || "");
    async function submit() {
      const origin = channel;
      const state = active();
      if (!canManage || !ready || window.hasPendingFunnel?.(origin) || state.sending || recording) return;
      const message = state.draft.trim();
      if (!message && !state.attachment) return;
      const attempt = state.attempt ??= { id: crypto.randomUUID(), text: message, attachment: state.attachment };
      state.sending = true;
      state.retry = false;
      state.error = "";
      render2();
      const data = {
        channel: origin,
        requestId: attempt.id,
        message: attempt.text,
        history: state.turns.slice(-12).map((turn) => ({ role: turn.role, content: turn.context.slice(0, 2e3) }))
      };
      const body = attempt.attachment ? new FormData() : JSON.stringify(data);
      if (body instanceof FormData && attempt.attachment) {
        body.set("data", JSON.stringify(data));
        body.set("file", attempt.attachment.file);
      }
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 95e3);
      state.cancelPending = () => {
        window.clearTimeout(timeout);
        controller.abort();
      };
      try {
        const response = await fetch("/api/attendance/simulation", {
          method: "POST",
          body,
          cache: "no-store",
          signal: controller.signal,
          headers: typeof body === "string" ? { "content-type": "application/json" } : void 0
        });
        const result = await response.json();
        if (sessions[origin] !== state) return;
        if (!response.ok) {
          state.error = result.error || "N\xE3o foi poss\xEDvel responder. Tente novamente.";
          state.retry = [409, 429, 500, 502, 503, 504].includes(response.status) && result.code !== "TRAINING_REQUIRED";
          if (result.code === "TRAINING_REQUIRED") void window.loadOnboarding?.();
          return;
        }
        if (typeof result.reply !== "string" || !result.reply.trim()) throw new Error("Resposta inv\xE1lida.");
        const action = typeof result.action === "string" && Object.hasOwn(simulationActionLabels, result.action) ? result.action : void 0;
        const sentAt = time();
        state.turns = [...state.turns, {
          id: "sim-" + ++mediaId,
          role: "user",
          content: attempt.text,
          context: result.userContext ?? attempt.text,
          attachment: attempt.attachment,
          transcript: result.transcript,
          time: sentAt
        }, { id: "sim-" + ++mediaId, role: "assistant", content: result.reply, context: result.reply, action, time: time() }];
        state.draft = "";
        state.attachment = void 0;
        state.attempt = void 0;
        rememberProgress2(origin, "tested");
        window.refreshAttendanceJourney?.();
        if (origin === channel) input.value = "";
      } catch {
        if (sessions[origin] === state) {
          state.error = "N\xE3o foi poss\xEDvel concluir o envio. Tente novamente.";
          state.retry = true;
        }
      } finally {
        window.clearTimeout(timeout);
        state.cancelPending = void 0;
        state.sending = false;
        if (sessions[origin] === state && origin === channel) render2();
      }
    }
    async function record() {
      if (recording?.stop && !recording.converting) {
        recording.converting = true;
        recording.stop();
        render2();
        return;
      }
      if (recording || !ready || active().sending) return;
      if (!audioSupported()) {
        active().error = "A grava\xE7\xE3o est\xE1 indispon\xEDvel neste navegador. Use o clipe para anexar um \xE1udio.";
        render2();
        return;
      }
      const capture = { controller: new AbortController(), stop: void 0, converting: false };
      recording = capture;
      render2();
      try {
        const started = await startSimulationRecording(capture.controller.signal);
        capture.stop = started.stop;
        render2();
        const file = await started.done;
        if (recording === capture && file) setAttachment2(file);
      } catch {
        if (recording === capture) active().error = "N\xE3o foi poss\xEDvel usar o microfone. Confira a permiss\xE3o ou anexe um \xE1udio.";
      } finally {
        if (recording === capture) {
          recording = void 0;
          render2();
        }
      }
    }
    const closeMedia = () => {
      players.pause();
      preview.querySelector("audio")?.pause();
      const modal = document.getElementById("imageLightboxModal");
      if (modal?.dataset.simulation === "true") {
        modal.classList.add("hidden");
        field("lightboxImg").src = "";
        delete modal.dataset.simulation;
      }
    };
    window.syncAttendanceSimulation = (nextChannel, nextReady, manage, workspace, nextRevisions = {}) => {
      const scopeChanged = workspace !== owner || manage !== canManage;
      const previous = revisions;
      owner = workspace;
      revisions = nextRevisions;
      for (const key of ["whatsapp", "instagram"]) {
        if (!scopeChanged && previous[key] === revisions[key]) continue;
        if (key === channel) {
          discardRecording2();
          closeMedia();
          fileInput.value = "";
        }
        clearSession2(sessions[key]);
        sessions[key] = newSession();
        try {
          const saved = manage ? sessionStorage.getItem(progressKey(key)) : null;
          if (saved === "tested" || saved === "skipped") sessions[key].progress = saved;
        } catch {
        }
      }
      if (channel !== nextChannel) {
        discardRecording2();
        closeMedia();
        fileInput.value = "";
      }
      channel = nextChannel;
      ready = nextReady;
      canManage = manage;
      input.value = active().draft;
      render2();
    };
    window.attendanceSimulationProgress = (target) => sessions[target].progress;
    window.skipAttendanceSimulation = () => {
      rememberProgress2(channel, "skipped");
      window.refreshAttendanceJourney?.();
    };
    window.prepareAttendanceSimulation = (example) => {
      const state = active();
      if (!ready || state.sending) return;
      if (!state.draft) {
        state.draft = example;
        input.value = example;
      }
      render2();
    };
    window.pauseAttendanceSimulation = () => {
      discardRecording2();
      closeMedia();
      render2();
    };
    window.addEventListener("pagehide", window.pauseAttendanceSimulation);
    input.addEventListener("input", () => {
      const state = active();
      state.draft = input.value;
      if (state.attempt) {
        state.attempt = void 0;
        state.retry = false;
        state.error = "";
      }
      render2();
    });
    attach.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (file) setAttachment2(file);
    });
    microphone.addEventListener("click", record);
    recordingCancel.addEventListener("click", () => {
      discardRecording2();
      render2();
    });
    retry.addEventListener("click", submit);
    field("simulationEdit").addEventListener("click", () => window.correctAttendanceSimulationSetup?.());
    field("simulationForm").addEventListener("submit", (event) => {
      event.preventDefault();
      void submit();
    });
    reset.addEventListener("click", () => {
      discardRecording2();
      closeMedia();
      clearSession2(active());
      sessions[channel] = newSession();
      rememberProgress2(channel, "pending");
      fileInput.value = "";
      input.value = "";
      render2();
      window.refreshAttendanceJourney?.();
      input.focus();
    });
    messages.addEventListener("click", (event) => {
      const control = event.target.closest("[data-chat-action]");
      if (!control) return;
      const id = control.dataset.msgId;
      if (control.dataset.chatAction === "play") players.toggleAudioPlayback(id);
      if (control.dataset.chatAction === "transcript") players.toggleAudioTranscript(id);
      if (control.dataset.chatAction === "image") {
        const media = active().turns.find((turn) => turn.id === id)?.attachment ?? (id === "sim-pending" ? active().attempt?.attachment : void 0);
        const modal = field("imageLightboxModal");
        if (!media || !modal) return;
        field("lightboxImg").src = media.url;
        field("lightboxDownloadBtn").href = media.url;
        modal.dataset.simulation = "true";
        modal.classList.remove("hidden");
      }
    });
  }
  var rememberProgress;
  var discardRecording;
  var clearSession;
  var renderTurn;
  var renderMessages;
  var render;
  var setAttachment;
})();
