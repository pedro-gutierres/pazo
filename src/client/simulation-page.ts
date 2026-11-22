import type { SimulationAction } from '../attendance-actions';
import { channelNames } from '../dashboard-navigation';
import type { SupportedChannel } from '../channels';
import { escapeHtml } from '../http';
import { SIMULATION_MEDIA_HINT, SIMULATION_MEDIA_LIMIT, simulationFileType } from '../simulation-media';
import { createChatAudioPlayers, renderChatBubble, renderChatMessageBody } from './chat-message-view';
import { startSimulationRecording } from './simulation-recording';

type Media = { file: File; url: string; kind: 'audio' | 'image' | 'pdf' | 'text' };
type Turn = { id: string; role: 'user' | 'assistant'; content: string; context: string; time: string; attachment?: Media; transcript?: string; action?: SimulationAction };
type Attempt = { id: string; text: string; attachment?: Media };
type Progress = 'pending' | 'tested' | 'skipped';
type Session = { progress: Progress; turns: Turn[]; draft: string; attachment?: Media; attempt?: Attempt; sending: boolean; error: string; retry: boolean; cancelPending?: () => void };
const simulationActionLabels: Record<SimulationAction, string> = {
  handoff: 'Encaminhamento simulado',
  schedule: 'Agendamento simulado',
  confirm: 'Confirmação de horário simulada',
};
const newSession = (): Session => ({ progress:'pending', turns:[], draft:'', sending:false, error:'', retry:false });

const root = document.getElementById('attendanceSimulation');
if (root) {
  const field = (id: string) => document.getElementById(id);
  const messages = field('simulationMessages');
  const input = field('simulationInput') as HTMLInputElement;
  const fileInput = field('simulationFile') as HTMLInputElement;
  const attach = field('simulationAttach');
  const microphone = field('simulationRecord');
  const reset = field('simulationReset');
  const recordingCancel = field('simulationCancelRecording');
  const retry = field('simulationRetry');
  const notice = field('simulationNotice');
  const preview = field('simulationAttachment');
  const players = createChatAudioPlayers(() => messages);
  const sessions = { whatsapp:newSession(), instagram:newSession() };
  let owner = '';
  let revisions: Partial<Record<SupportedChannel, string>> = {};
  let channel: SupportedChannel = 'whatsapp';
  let ready = false;
  let canManage = false;
  let recording: { controller: AbortController; stop?: () => void; converting?: boolean } | undefined;
  let previousTurns: Turn[];
  let previousPending: Attempt | undefined;
  let previousPreview: Media | undefined;
  let mediaId = 0;
  const audioSupported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.OfflineAudioContext);
  const active = () => sessions[channel];
  const time = () => new Intl.DateTimeFormat('pt-BR', { timeZone:'America/Sao_Paulo', hour:'2-digit', minute:'2-digit' }).format(new Date());
  const visible = (element: HTMLElement, show: boolean) => { element.hidden = !show; element.classList.toggle('hidden', !show); };
  const progressKey = (target: SupportedChannel) => 'pazo_attendance_test:' + owner + ':' + target + ':' + (revisions[target] || '');

  function rememberProgress(target: SupportedChannel, progress: Progress) {
    sessions[target].progress = progress;
    try {
      if (progress === 'pending') sessionStorage.removeItem(progressKey(target));
      else sessionStorage.setItem(progressKey(target), progress);
    } catch {}
  }

  function discardRecording() {
    recording?.controller.abort();
    recording = undefined;
  }

  function clearSession(state: Session) {
    state.cancelPending?.();
    if (state.attachment) URL.revokeObjectURL(state.attachment.url);
    for (const item of state.turns) if (item.attachment) URL.revokeObjectURL(item.attachment.url);
  }

  function renderTurn(turn: Omit<Turn, 'context'>) {
    const media = turn.attachment;
    let bodyHtml: string;
    if (media?.kind === 'audio' || media?.kind === 'image') {
      bodyHtml = renderChatMessageBody({
        id:turn.id, media_type:media.kind, media_key:true,
        body:turn.transcript ? '[Áudio transcrito]: ' + turn.transcript : turn.content,
        caption:media.kind === 'audio' ? turn.content : undefined,
      }, () => escapeHtml(media.url), 'indisponível');
    } else {
      bodyHtml = (media ? `<a class="pazo-text-button" href="${escapeHtml(media.url)}" download="${escapeHtml(media.file.name)}"><i class="fa-regular fa-file-lines" aria-hidden="true"></i>${escapeHtml(media.file.name)}</a>` : '')
        + `<div class="whitespace-pre-wrap break-words">${escapeHtml(turn.content)}</div>`;
    }
    if (turn.action) bodyHtml += '<p class="pazo-simulation-action">' + simulationActionLabels[turn.action] + '</p>';
    return renderChatBubble({ isPatient:turn.role === 'user', bodyHtml, timeStr:turn.time });
  }

  function renderMessages(state: Session) {
    const pending = state.sending ? state.attempt : undefined;
    if (previousTurns === state.turns && previousPending === pending) return;
    previousTurns = state.turns;
    previousPending = pending;
    players.pause();
    const content = state.turns.map(renderTurn);
    if (pending) content.push(renderTurn({ id:'sim-pending', role:'user', content:pending.text, attachment:pending.attachment, time:time() }));
    messages.innerHTML = content.length ? content.join('') : '<div class="h-full flex items-center justify-center text-neutral-400 text-xs">Escreva como se fosse um cliente do negócio.</div>';
    players.bindAudioPlayers();
    messages.scrollTop = messages.scrollHeight;
  }

  function render() {
    const state = active();
    const editable = canManage && ready && !state.sending;
    visible(root, canManage);
    const compact = !ready && !state.turns.length && !state.sending;
    root.classList.toggle('pazo-simulation-compact', compact);
    visible(messages, !compact);
    visible(field('simulationForm'), ready);
    field('simulationChannelLabel').textContent = channelNames[channel];
    field('simulationChannelIcon').className = 'fa-brands fa-' + channel;
    input.disabled = !editable;
    attach.disabled = !editable || Boolean(recording);
    microphone.disabled = !editable || Boolean(recording && (!recording.stop || recording.converting));
    microphone.setAttribute('aria-label', recording ? 'Concluir gravação' : 'Gravar áudio');
    microphone.firstElementChild.className = recording ? 'fa-solid fa-stop' : 'fa-solid fa-microphone';
    field('simulationSend').disabled = !editable || Boolean(recording) || (!state.draft.trim() && !state.attachment);
    reset.disabled = !state.turns.length && !state.draft && !state.attachment && !state.sending && !recording && !state.error;
    visible(reset, ready || !reset.disabled);
    const status = !ready ? window.hasPendingFunnel?.(channel) ? 'Salve o vínculo do canal antes de simular.' : 'Conclua os dados do negócio e selecione o funil do canal para começar o teste.'
      : recording ? (recording.converting ? 'Preparando áudio…' : recording.stop ? 'Gravando…' : 'Aguardando acesso ao microfone…')
        : state.sending ? 'A IA está respondendo…' : state.error;
    notice.textContent = status;
    visible(notice, Boolean(status));
    visible(retry, editable && state.retry && !recording);
    visible(recordingCancel, Boolean(recording));
    visible(field('simulationEdit'), !ready);
    if (previousPreview !== state.attachment) {
      previousPreview = state.attachment;
      preview.replaceChildren();
      if (state.attachment) {
        const name = document.createElement('span');
        name.textContent = state.attachment.file.name;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'pazo-text-button';
        remove.textContent = 'Remover anexo';
        remove.onclick = () => setAttachment(undefined);
        preview.append(name, remove);
        if (state.attachment.kind === 'audio') {
          const player = document.createElement('audio');
          player.controls = true;
          player.src = state.attachment.url;
          player.setAttribute('aria-label', 'Ouvir áudio antes de enviar');
          preview.append(player);
        }
      }
    }
    const remove = preview.querySelector('button');
    if (remove) remove.disabled = !editable || Boolean(recording);
    visible(preview, Boolean(state.attachment) && !state.sending);
    renderMessages(state);
  }

  function setAttachment(file: File | undefined) {
    const state = active();
    if (file) {
      const info = simulationFileType(file);
      if (!info || !file.size || file.size > SIMULATION_MEDIA_LIMIT[info.kind]) {
        state.error = SIMULATION_MEDIA_HINT;
        render();
        return;
      }
      if (state.attachment) URL.revokeObjectURL(state.attachment.url);
      state.attachment = { file, url:URL.createObjectURL(file), kind:info.kind };
    } else {
      if (state.attachment) URL.revokeObjectURL(state.attachment.url);
      state.attachment = undefined;
    }
    state.error = '';
    state.retry = false;
    state.attempt = undefined;
    render();
  }

  async function submit() {
    const origin = channel;
    const state = active();
    if (!canManage || !ready || window.hasPendingFunnel?.(origin) || state.sending || recording) return;
    const message = state.draft.trim();
    if (!message && !state.attachment) return;
    const attempt = state.attempt ??= { id:crypto.randomUUID(), text:message, attachment:state.attachment };
    state.sending = true;
    state.retry = false;
    state.error = '';
    render();
    const data = { channel:origin, requestId:attempt.id, message:attempt.text,
      history:state.turns.slice(-12).map(turn => ({ role:turn.role, content:turn.context.slice(0, 2000) })) };
    const body = attempt.attachment ? new FormData() : JSON.stringify(data);
    if (body instanceof FormData && attempt.attachment) {
      body.set('data', JSON.stringify(data));
      body.set('file', attempt.attachment.file);
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 95_000);
    state.cancelPending = () => { window.clearTimeout(timeout); controller.abort(); };
    try {
      const response = await fetch('/api/attendance/simulation', {
        method:'POST', body, cache:'no-store', signal:controller.signal,
        headers:typeof body === 'string' ? { 'content-type':'application/json' } : undefined,
      });
      const result = await response.json();
      if (sessions[origin] !== state) return;
      if (!response.ok) {
        state.error = result.error || 'Não foi possível responder. Tente novamente.';
        state.retry = [409, 429, 500, 502, 503, 504].includes(response.status) && result.code !== 'TRAINING_REQUIRED';
        if (result.code === 'TRAINING_REQUIRED') void window.loadOnboarding?.();
        return;
      }
      if (typeof result.reply !== 'string' || !result.reply.trim()) throw new Error('Resposta inválida.');
      const action = typeof result.action === 'string' && Object.hasOwn(simulationActionLabels, result.action)
        ? result.action as SimulationAction : undefined;
      const sentAt = time();
      state.turns = [...state.turns, {
        id:'sim-' + ++mediaId, role:'user', content:attempt.text, context:result.userContext ?? attempt.text,
        attachment:attempt.attachment, transcript:result.transcript, time:sentAt,
      }, { id:'sim-' + ++mediaId, role:'assistant', content:result.reply, context:result.reply, action, time:time() }];
      state.draft = '';
      state.attachment = undefined;
      state.attempt = undefined;
      rememberProgress(origin, 'tested');
      window.refreshAttendanceJourney?.();
      if (origin === channel) input.value = '';
    } catch {
      if (sessions[origin] === state) {
        state.error = 'Não foi possível concluir o envio. Tente novamente.';
        state.retry = true;
      }
    } finally {
      window.clearTimeout(timeout);
      state.cancelPending = undefined;
      state.sending = false;
      if (sessions[origin] === state && origin === channel) render();
    }
  }

  async function record() {
    if (recording?.stop && !recording.converting) {
      recording.converting = true;
      recording.stop();
      render();
      return;
    }
    if (recording || !ready || active().sending) return;
    if (!audioSupported()) {
      active().error = 'A gravação está indisponível neste navegador. Use o clipe para anexar um áudio.';
      render();
      return;
    }
    const capture = { controller:new AbortController(), stop:undefined as (() => void) | undefined, converting:false };
    recording = capture;
    render();
    try {
      const started = await startSimulationRecording(capture.controller.signal);
      capture.stop = started.stop;
      render();
      const file = await started.done;
      if (recording === capture && file) setAttachment(file);
    } catch {
      if (recording === capture) active().error = 'Não foi possível usar o microfone. Confira a permissão ou anexe um áudio.';
    } finally {
      if (recording === capture) {
        recording = undefined;
        render();
      }
    }
  }

  const closeMedia = () => {
    players.pause();
    preview.querySelector('audio')?.pause();
    const modal = document.getElementById('imageLightboxModal');
    if (modal?.dataset.simulation === 'true') {
      modal.classList.add('hidden');
      field('lightboxImg').src = '';
      delete modal.dataset.simulation;
    }
  };

  window.syncAttendanceSimulation = (nextChannel: SupportedChannel, nextReady: boolean, manage: boolean,
    workspace: string, nextRevisions: Partial<Record<SupportedChannel, string>> = {}) => {
    const scopeChanged = workspace !== owner || manage !== canManage;
    const previous = revisions;
    owner = workspace;
    revisions = nextRevisions;
    for (const key of ['whatsapp', 'instagram'] as const) {
      if (!scopeChanged && previous[key] === revisions[key]) continue;
      if (key === channel) {
        discardRecording();
        closeMedia();
        fileInput.value = '';
      }
      clearSession(sessions[key]);
      sessions[key] = newSession();
      try {
        const saved = manage ? sessionStorage.getItem(progressKey(key)) : null;
        if (saved === 'tested' || saved === 'skipped') sessions[key].progress = saved;
      } catch {}
    }
    if (channel !== nextChannel) {
      discardRecording();
      closeMedia();
      fileInput.value = '';
    }
    channel = nextChannel;
    ready = nextReady;
    canManage = manage;
    input.value = active().draft;
    render();
  };
  window.attendanceSimulationProgress = (target: SupportedChannel) => sessions[target].progress;
  window.skipAttendanceSimulation = () => {
    rememberProgress(channel, 'skipped');
    window.refreshAttendanceJourney?.();
  };
  window.prepareAttendanceSimulation = (example: string) => {
    const state = active();
    if (!ready || state.sending) return;
    if (!state.draft) {
      state.draft = example;
      input.value = example;
    }
    render();
  };
  window.pauseAttendanceSimulation = () => { discardRecording(); closeMedia(); render(); };
  window.addEventListener('pagehide', window.pauseAttendanceSimulation);

  input.addEventListener('input', () => {
    const state = active();
    state.draft = input.value;
    if (state.attempt) { state.attempt = undefined; state.retry = false; state.error = ''; }
    render();
  });
  attach.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) setAttachment(file);
  });
  microphone.addEventListener('click', record);
  recordingCancel.addEventListener('click', () => { discardRecording(); render(); });
  retry.addEventListener('click', submit);
  field('simulationEdit').addEventListener('click', () => window.correctAttendanceSimulationSetup?.());
  field('simulationForm').addEventListener('submit', event => { event.preventDefault(); void submit(); });
  reset.addEventListener('click', () => {
    discardRecording();
    closeMedia();
    clearSession(active());
    sessions[channel] = newSession();
    rememberProgress(channel, 'pending');
    fileInput.value = '';
    input.value = '';
    render();
    window.refreshAttendanceJourney?.();
    input.focus();
  });
  messages.addEventListener('click', event => {
    const control = event.target.closest('[data-chat-action]');
    if (!control) return;
    const id = control.dataset.msgId;
    if (control.dataset.chatAction === 'play') players.toggleAudioPlayback(id);
    if (control.dataset.chatAction === 'transcript') players.toggleAudioTranscript(id);
    if (control.dataset.chatAction === 'image') {
      const media = active().turns.find(turn => turn.id === id)?.attachment
        ?? (id === 'sim-pending' ? active().attempt?.attachment : undefined);
      const modal = field('imageLightboxModal');
      if (!media || !modal) return;
      field('lightboxImg').src = media.url;
      field('lightboxDownloadBtn').href = media.url;
      modal.dataset.simulation = 'true';
      modal.classList.remove('hidden');
    }
  });
}
