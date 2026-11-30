import type { SimulationAction } from '../attendance/actions';
import type { RuleDefinition } from '../rules/contract';
import type { SupportedChannel } from '../channels/core/channels';
import {
  SIMULATION_MEDIA_HINT,
  SIMULATION_MEDIA_LIMIT,
  simulationFileType,
} from '../attendance/simulation-media';
import {
  createChatAudioPlayers,
  renderChatBubble,
  renderChatMessageBody,
} from './chat-message-view';
import { html, renderHtml, type TrustedHtml } from './html';
import { startSimulationRecording } from './simulation-recording';

type Media = { file: File; url: string; kind: 'audio' | 'image' | 'pdf' | 'text' };
type Turn = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  context: string;
  time: string;
  attachment?: Media;
  transcript?: string;
  action?: SimulationAction;
};
type Attempt = { id: string; text: string; attachment?: Media };
type Session = {
  ruleVersion: string;
  previousRequestId?: string;
  turns: Turn[];
  draft: string;
  attachment?: Media;
  attempt?: Attempt;
  sending: boolean;
  error: string;
  retry: boolean;
  cancelPending?: () => void;
};
const simulationActionLabels: Record<SimulationAction, string> = {
  handoff: 'Encaminhamento simulado',
  schedule: 'Agendamento simulado',
  confirm: 'Confirmação de horário simulada',
};
const newSession = (ruleVersion = ''): Session => ({
  ruleVersion,
  turns: [],
  draft: '',
  sending: false,
  error: '',
  retry: false,
});

const root = document.getElementById('attendanceSimulation');
if (root) {
  const field = (id: string) => document.getElementById(id);
  const option = (label: string, value: string) => {
    const item = document.createElement('option');
    item.textContent = label;
    item.value = value;
    return item;
  };
  const home = root.parentElement;
  const returningCustomer = field('simulationReturningCustomer') as HTMLInputElement;
  let draftRule: (RuleDefinition & { name: string }) | undefined;
  let draftError: ((fields: Record<string, string>) => void) | undefined;
  const messages = field('simulationMessages');
  const input = field('simulationInput') as HTMLInputElement;
  const ruleSelect = field('simulationRuleSelect') as unknown as HTMLSelectElement;
  let rules: import('../rules/contract').ListedRule[] = [];
  const channelSelect = field('simulationChannel') as unknown as HTMLSelectElement;
  const fileInput = field('simulationFile') as HTMLInputElement;
  const attach = field('simulationAttach');
  const microphone = field('simulationRecord');
  const reset = field('simulationReset');
  const recordingCancel = field('simulationCancelRecording');
  const retry = field('simulationRetry');
  const notice = field('simulationNotice');
  const preview = field('simulationAttachment');
  const players = createChatAudioPlayers(() => messages);
  const sessions = { whatsapp: newSession(), instagram: newSession() };
  let workspace = '';
  let channel: SupportedChannel = 'whatsapp';
  let blocker = '';
  let canManage = false;
  let recording:
    | { controller: AbortController; stop?: () => void; converting?: boolean }
    | undefined;
  let previousTurns: Turn[];
  let previousPending: Attempt | undefined;
  let previousPreview: Media | undefined;
  let mediaId = 0;
  const audioSupported = () =>
    Boolean(
      navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.OfflineAudioContext,
    );
  const active = () => sessions[channel];
  const time = () =>
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  const visible = (element: HTMLElement, show: boolean) => {
    element.hidden = !show;
    element.classList.toggle('hidden', !show);
  };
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
    let bodyHtml: TrustedHtml;
    if (media?.kind === 'audio' || media?.kind === 'image') {
      bodyHtml = renderChatMessageBody(
        {
          id: turn.id,
          media_type: media.kind,
          media_key: true,
          body: turn.transcript ? '[Áudio transcrito]: ' + turn.transcript : turn.content,
          caption: media.kind === 'audio' ? turn.content : undefined,
        },
        () => media.url,
        'indisponível',
      );
    } else {
      bodyHtml = html`${
        media
          ? html`<a class="pazo-text-button" href="${media.url}" download="${media.file.name}"
              ><i class="fa-regular fa-file-lines" aria-hidden="true"></i>${media.file.name}</a
            >`
          : ''
      }<div class="whitespace-pre-wrap break-words">${turn.content}</div>`;
    }
    if (turn.action) {
      bodyHtml = html`${bodyHtml}<p class="pazo-simulation-action">
          ${simulationActionLabels[turn.action]}
        </p>`;
    }
    return renderChatBubble({ isPatient: turn.role === 'user', bodyHtml, timeStr: turn.time });
  }

  function renderMessages(state: Session) {
    const pending = state.sending ? state.attempt : undefined;
    if (previousTurns === state.turns && previousPending === pending) return;
    previousTurns = state.turns;
    previousPending = pending;
    players.pause();
    const content: TrustedHtml[] = state.turns.map(renderTurn);
    if (pending)
      content.push(
        renderTurn({
          id: 'sim-pending',
          role: 'user',
          content: pending.text,
          attachment: pending.attachment,
          time: time(),
        }),
      );
    renderHtml(
      messages,
      content.length
        ? html`${content}`
        : html`<div class="h-full flex items-center justify-center text-neutral-400 text-xs">
            Escreva como se fosse um cliente do negócio.
          </div>`,
    );
    players.bindAudioPlayers();
    messages.scrollTop = messages.scrollHeight;
  }

  function render() {
    const state = active();
    const ready = !blocker;
    const editable = canManage && ready && !state.sending;
    visible(root, canManage);
    const form = field('simulationForm');
    form.classList.toggle('pazo-simulation-locked', !ready);
    if (ready) {
      form.removeAttribute('tabindex');
      form.removeAttribute('aria-label');
    } else {
      form.tabIndex = 0;
      form.setAttribute('aria-label', 'Selecione uma regra para começar.');
    }
    field('simulationChannelIcon').className = 'fa-brands fa-' + channel;
    root.dataset.channelTheme = channel;
    input.disabled = !editable;
    attach.disabled = !editable || Boolean(recording);
    microphone.disabled =
      !editable || Boolean(recording && (!recording.stop || recording.converting));
    microphone.setAttribute('aria-label', recording ? 'Concluir gravação' : 'Gravar áudio');
    microphone.firstElementChild.className = recording
      ? 'fa-solid fa-stop'
      : 'fa-solid fa-microphone';
    field('simulationSend').disabled =
      !editable || Boolean(recording) || (!state.draft.trim() && !state.attachment);
    reset.disabled =
      !state.turns.length &&
      !state.draft &&
      !state.attachment &&
      !state.sending &&
      !recording &&
      !state.error;
    visible(reset, ready || !reset.disabled);
    const status = recording
      ? recording.converting
        ? 'Preparando áudio…'
        : recording.stop
          ? 'Gravando…'
          : 'Aguardando acesso ao microfone…'
      : state.sending
        ? 'A IA está respondendo…'
        : state.error;
    notice.textContent = status;
    visible(notice, Boolean(status));
    visible(retry, editable && state.retry && !recording);
    visible(recordingCancel, Boolean(recording));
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
      state.attachment = { file, url: URL.createObjectURL(file), kind: info.kind };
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
    if (!canManage || blocker || state.sending || recording) return;
    const message = state.draft.trim();
    if (!message && !state.attachment) return;
    if (!state.attempt) {
      state.attempt = { id: crypto.randomUUID(), text: message, attachment: state.attachment };
    }
    const attempt = state.attempt;
    state.sending = true;
    state.retry = false;
    state.error = '';
    render();
    const data = {
      ...(draftRule ? { draftRule } : { ruleId: ruleSelect.value }),
      ...(returningCustomer?.checked ? { returningCustomer: true } : {}),
      ...(state.previousRequestId ? { previousRequestId: state.previousRequestId } : {}),
      channel: origin,
      requestId: attempt.id,
      message: attempt.text,
      history: state.turns
        .slice(-12)
        .map((turn) => ({ role: turn.role, content: turn.context.slice(0, 2000) })),
    };
    const body = attempt.attachment ? new FormData() : JSON.stringify(data);
    if (body instanceof FormData && attempt.attachment) {
      body.set('data', JSON.stringify(data));
      body.set('file', attempt.attachment.file);
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 95_000);
    state.cancelPending = () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
    try {
      const response = await fetch('/api/attendance/simulation', {
        method: 'POST',
        body,
        cache: 'no-store',
        signal: controller.signal,
        headers: typeof body === 'string' ? { 'content-type': 'application/json' } : undefined,
      });
      const result = await response.json();
      if (sessions[origin] !== state) return;
      if (!response.ok) {
        if (draftRule && result.fieldErrors) draftError?.(result.fieldErrors);
        state.error = result.error || 'Não foi possível responder. Tente novamente.';
        state.retry =
          [409, 429, 500, 502, 503, 504].includes(response.status) &&
          result.code !== 'TRAINING_REQUIRED';
        if (result.code === 'TRAINING_REQUIRED') void window.loadOnboarding?.();
        return;
      }
      if (typeof result.reply !== 'string' || !result.reply.trim())
        throw new Error('Resposta inválida.');
      state.previousRequestId = attempt.id;
      const action =
        typeof result.action === 'string' && Object.hasOwn(simulationActionLabels, result.action)
          ? (result.action as SimulationAction)
          : undefined;
      const sentAt = time();
      state.turns = [
        ...state.turns,
        {
          id: 'sim-' + ++mediaId,
          role: 'user',
          content: attempt.text,
          context: result.userContext ?? attempt.text,
          attachment: attempt.attachment,
          transcript: result.transcript,
          time: sentAt,
        },
        {
          id: 'sim-' + ++mediaId,
          role: 'assistant',
          content: result.reply,
          context: result.reply,
          action,
          time: time(),
        },
      ];
      state.draft = '';
      state.attachment = undefined;
      state.attempt = undefined;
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
    if (!canManage || blocker || recording || active().sending) return;
    if (!audioSupported()) {
      active().error =
        'A gravação está indisponível neste navegador. Use o clipe para anexar um áudio.';
      render();
      return;
    }
    const capture = {
      controller: new AbortController(),
      stop: undefined as (() => void) | undefined,
      converting: false,
    };
    recording = capture;
    render();
    try {
      const started = await startSimulationRecording(capture.controller.signal);
      capture.stop = started.stop;
      render();
      const file = await started.done;
      if (recording === capture && file) setAttachment(file);
    } catch {
      if (recording === capture)
        active().error =
          'Não foi possível usar o microfone. Confira a permissão ou anexe um áudio.';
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
    const modal = document.querySelector<HTMLDialogElement>('#imageLightboxModal');
    if (modal?.dataset.simulation === 'true') {
      modal.close();
      field('lightboxImg').src = '';
      delete modal.dataset.simulation;
    }
  };

  function refresh() {
    const user = window.currentUser;
    canManage = user?.canManageWorkspace === true;
    const scope = canManage
      ? [user.userId ?? user.id, user.tenantId, window.__PAZO_CONTEXT__?.workspaceSlug].join(':')
      : '';
    const workspaceChanged = scope !== workspace;
    if (workspaceChanged && workspace) {
      if (draftRule) {
        draftRule = undefined;
        draftError = undefined;
        home?.append(root);
        ruleSelect.hidden = false;
      }
      if (returningCustomer) returningCustomer.checked = false;
      rules = [];
      ruleSelect.replaceChildren(option('Selecione uma regra', ''));
    }
    workspace = scope;
    const nextChannel = channelSelect.value === 'instagram' ? 'instagram' : 'whatsapp';
    const selected = rules.find((rule) => rule.id === ruleSelect.value);
    const version = JSON.stringify([
      returningCustomer?.checked === true,
      draftRule ?? (selected ? selected.id + ':' + selected.updated_at : ''),
    ]);
    const changed =
      workspaceChanged || nextChannel !== channel || sessions[channel].ruleVersion !== version;
    if (changed) {
      discardRecording();
      closeMedia();
      fileInput.value = '';
      for (const key of ['whatsapp', 'instagram'] as const) {
        clearSession(sessions[key]);
        sessions[key] = newSession(version);
      }
    }
    channel = nextChannel;
    blocker = selected || draftRule ? '' : 'Selecione uma regra para simular.';
    field('simulationRule').textContent = draftRule
      ? 'Rascunho · ' + draftRule.name
      : selected?.name || '';
    if (input.value !== active().draft) input.value = active().draft;
    render();
  }
  window.setAttendanceSimulationDraft = (draft, onError) => {
    if (!draft && !draftRule) return;
    draftRule = draft;
    draftError = onError;
    (draft ? field('draftSimulationSlot') : home)?.append(root);
    ruleSelect.hidden = Boolean(draft);
    refresh();
    if (draft) {
      root.hidden = false;
      input.focus();
    }
  };
  returningCustomer?.addEventListener('change', refresh);
  window.refreshAttendanceSimulation = refresh;
  window.pauseAttendanceSimulation = () => {
    discardRecording();
    closeMedia();
    render();
  };
  window.addEventListener('pagehide', window.pauseAttendanceSimulation);
  channelSelect.addEventListener('change', refresh);
  ruleSelect.addEventListener('change', refresh);
  window.refreshSimulationRules = (items) => {
    refresh();
    const selected = ruleSelect.value;
    rules = items;
    ruleSelect.replaceChildren(
      option('Selecione uma regra', ''),
      ...items.map((item) => option(item.name, item.id)),
    );
    ruleSelect.value = items.some((item) => item.id === selected) ? selected : '';
    refresh();
    window.pazoUI?.refresh();
  };

  input.addEventListener('input', () => {
    const state = active();
    state.draft = input.value;
    if (state.attempt) {
      state.attempt = undefined;
      state.retry = false;
      state.error = '';
    }
    render();
  });
  attach.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) setAttachment(file);
  });
  microphone.addEventListener('click', record);
  recordingCancel.addEventListener('click', () => {
    discardRecording();
    render();
  });
  retry.addEventListener('click', submit);
  field('simulationForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  reset.addEventListener('click', () => {
    discardRecording();
    closeMedia();
    clearSession(active());
    sessions[channel] = newSession(active().ruleVersion);
    fileInput.value = '';
    input.value = '';
    render();
    input.focus();
  });
  messages.addEventListener('click', (event) => {
    const control = event.target.closest('[data-chat-action]');
    if (!control) return;
    const id = control.dataset.msgId;
    if (control.dataset.chatAction === 'play') players.toggleAudioPlayback(id);
    if (control.dataset.chatAction === 'transcript') players.toggleAudioTranscript(id);
    if (control.dataset.chatAction === 'image') {
      const media =
        active().turns.find((turn) => turn.id === id)?.attachment ??
        (id === 'sim-pending' ? active().attempt?.attachment : undefined);
      const modal = document.querySelector<HTMLDialogElement>('#imageLightboxModal');
      if (!media || !modal) return;
      field('lightboxImg').src = media.url;
      field('lightboxDownloadBtn').href = media.url;
      modal.dataset.simulation = 'true';
      if (!modal.open) modal.showModal();
    }
  });
  refresh();
}
