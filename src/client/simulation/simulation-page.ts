import { dashboardMounts } from '../dashboard/mounts';
import { registerSimulationHooks } from './simulation-hooks';
import { activeAttendanceContext, currentAccess, currentUser } from '../core/state';
import { businessAttendanceId } from '../../attendance/profiles/attendance-selection-contract';
import { dashboardContext } from '../core/context';
import { loadScreen } from '../core/screens';
import { apiFetch } from '../core/fetch';
import { createRef, h } from 'preact';
import type { SimulationAction } from '../../attendance/simulation/simulation-contract';
import type { ListedRule, RuleDefinition } from '../../rules/contract';
import type { SupportedChannel } from '../../shared/types';
import {
  SIMULATION_MEDIA_HINT,
  SIMULATION_MEDIA_LIMIT,
  simulationFileType,
} from '../../attendance/simulation/simulation-contract';
import { mountScreen } from '../components';
import { startSimulationRecording } from './simulation-recording';
import { simulationClientExample } from './simulation-personas';
import {
  type RecordingState,
  SimulationPanel,
  type SimulationTurn,
  simulationActionLabels,
} from './simulation-panel';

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
const newSession = (ruleVersion = ''): Session => ({
  ruleVersion,
  turns: [],
  draft: '',
  sending: false,
  error: '',
  retry: false,
});

const root = dashboardMounts.attendanceSimulation;
if (root) {
  const container: HTMLElement = root;
  const draftSlot = dashboardMounts.draftSimulationSlot;
  const activationSlot = dashboardMounts.activationSimulationSlot;
  let hostSlot: 'rules' | 'activation' = 'rules';
  const input = createRef<HTMLInputElement>();
  let preview = '';
  const playing = new Set<HTMLMediaElement>();
  const home = container.parentElement;
  let draftRule: (RuleDefinition & { name: string }) | undefined;
  let draftError: ((fields: Record<string, string>) => void) | undefined;
  let rules: ListedRule[] = [];
  let ruleId = '';
  let returning = false;
  const sessions = { whatsapp: newSession(), instagram: newSession() };
  let workspace = '';
  let channel: SupportedChannel = 'whatsapp';
  let selectedChannel: SupportedChannel = 'whatsapp';
  let blocker = '';
  let canManage = false;
  let ruleName = '';
  let recording:
    | { controller: AbortController; stop?: () => void; converting?: boolean }
    | undefined;
  let mediaId = 0;
  const audioSupported = () =>
    Boolean(
      typeof navigator.mediaDevices?.getUserMedia === 'function' &&
        window.MediaRecorder &&
        window.OfflineAudioContext,
    );
  const active = () => sessions[channel];
  const time = () =>
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

  function discardRecording() {
    recording?.controller.abort();
    recording = undefined;
  }

  function clearSession(state: Session) {
    state.cancelPending?.();
    if (state.attachment) URL.revokeObjectURL(state.attachment.url);
    for (const item of state.turns) if (item.attachment) URL.revokeObjectURL(item.attachment.url);
  }

  const view = (media?: Media) =>
    media ? { name: media.file.name, url: media.url, kind: media.kind } : undefined;

  function recordingState(): RecordingState {
    if (!recording) return 'idle';
    if (recording.converting) return 'converting';
    return recording.stop ? 'recording' : 'waiting';
  }

  function render() {
    const state = active();
    const ready = !blocker;
    const editable = canManage && ready && !state.sending;
    // Sem regras nem ofertas salvas, o simulador não tem o que testar; no editor ele testa o rascunho.
    const hasBusinessAttendance = ruleId === businessAttendanceId && !blocker;
    container.hidden = !canManage || (!draftRule && !rules.length && !hasBusinessAttendance);
    container.dataset.channelTheme = channel;
    const resetDisabled =
      !state.turns.length &&
      !state.draft &&
      !state.attachment &&
      !state.sending &&
      !recording &&
      !state.error;
    const status = recording
      ? recording.converting
        ? 'Preparando áudio…'
        : recording.stop
          ? 'Gravando…'
          : 'Aguardando acesso ao microfone…'
      : state.sending
        ? 'A IA está respondendo…'
        : state.error;
    const pending = state.sending ? state.attempt : undefined;
    const turns: SimulationTurn[] = state.turns.map((turn) => ({
      id: turn.id,
      role: turn.role,
      content: turn.content,
      time: turn.time,
      attachment: view(turn.attachment),
      transcript: turn.transcript,
      action: turn.action,
    }));
    mountScreen(
      container,
      h(SimulationPanel, {
        state: {
          channel,
          rules: rules.map((rule) => ({ value: rule.id, label: rule.name })),
          rule: ruleId,
          draft: Boolean(draftRule),
          fixedAttendance: ruleId === businessAttendanceId && !draftRule,
          ruleName,
          returning,
          turns,
          pending: pending
            ? {
                id: 'sim-pending',
                role: 'user',
                content: pending.text,
                attachment: view(pending.attachment),
                time: time(),
              }
            : undefined,
          message: state.draft,
          ready,
          personaExample: simulationClientExample(
            currentAccess.value?.vertical,
            currentAccess.value?.niche_template,
          ),
          editable,
          recording: recordingState(),
          status,
          retry: state.retry,
          resetVisible: ready || !resetDisabled,
          resetDisabled,
          attachment: view(state.attachment),
          sending: state.sending,
        },
        actions,
        inputRef: input,
        preview,
        onClosePreview: () => {
          preview = '';
          render();
        },
        onPlayback: (media, active) => {
          if (active) playing.add(media);
          else playing.delete(media);
        },
      }),
    );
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
    const context = activeAttendanceContext.value;
    const profile =
      context?.workspace === (dashboardContext.workspaceSlug || currentUser.value?.tenantId)
        ? context
        : null;
    const data = {
      ...(!draftRule && ruleId === businessAttendanceId && profile
        ? { attendanceId: profile.profileId }
        : {}),
      ...(draftRule ? { draftRule } : { ruleId }),
      ...(returning ? { returningCustomer: true } : {}),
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
      const response = await apiFetch('/api/attendance/simulation', {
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
        if (result.code === 'TRAINING_REQUIRED') void loadScreen('atendimento');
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
    for (const audio of playing) audio.pause();
    playing.clear();
    preview = '';
  };

  function refresh() {
    const user = currentUser.value;
    canManage = user?.canManageWorkspace === true;
    const scope =
      canManage && user
        ? [user.userId ?? user.id, user.tenantId, dashboardContext.workspaceSlug].join(':')
        : '';
    const workspaceChanged = scope !== workspace;
    if (workspaceChanged && workspace) {
      if (draftRule) {
        draftRule = undefined;
        draftError = undefined;
        home?.append(container);
      }
      returning = false;
      rules = [];
      ruleId = '';
    }
    workspace = scope;
    const context = activeAttendanceContext.value;
    const workspaceSlug = dashboardContext.workspaceSlug || user?.tenantId;
    const profile =
      hostSlot === 'activation' && context?.workspace === workspaceSlug ? context : null;
    const businessAttendance = currentAccess.value?.channels[selectedChannel].rule;
    if (!draftRule && (profile || businessAttendance?.id === businessAttendanceId))
      ruleId = businessAttendanceId;
    else if (ruleId === businessAttendanceId) ruleId = '';
    const selected =
      businessAttendance?.id === ruleId && ruleId === businessAttendanceId
        ? businessAttendance
        : rules.find((rule) => rule.id === ruleId);
    const version = JSON.stringify([
      returning,
      context?.workspace === workspaceSlug
        ? context
        : currentAccess.value?.channels[selectedChannel].connection,
      draftRule ??
        (profile
          ? profile.selectionRevision
          : selected
            ? selected.id + ':' + selected.updated_at
            : ''),
    ]);
    const changed =
      workspaceChanged || selectedChannel !== channel || sessions[channel].ruleVersion !== version;
    if (changed) {
      discardRecording();
      closeMedia();
      for (const key of ['whatsapp', 'instagram'] as const) {
        clearSession(sessions[key]);
        sessions[key] = newSession(version);
      }
    }
    channel = selectedChannel;
    blocker =
      draftRule || (profile ? profile.ready : selected)
        ? ''
        : 'Escolha o que a IA deve oferecer antes de testar.';
    ruleName = draftRule
      ? 'Rascunho · ' + draftRule.name
      : (profile?.profileName ?? selected?.name ?? '');
    render();
  }

  const actions = {
    onRule: (next: string) => {
      ruleId = next;
      refresh();
    },
    onChannel: (next: SupportedChannel) => {
      selectedChannel = next;
      refresh();
    },
    onReturning: (next: boolean) => {
      returning = next;
      refresh();
    },
    onReset: () => {
      discardRecording();
      closeMedia();
      clearSession(active());
      sessions[channel] = newSession(active().ruleVersion);
      render();
      input.current?.focus();
    },
    onMessage: (message: string) => {
      const state = active();
      state.draft = message;
      if (state.attempt) {
        state.attempt = undefined;
        state.retry = false;
        state.error = '';
      }
      render();
    },
    onSubmit: () => void submit(),
    onFile: (file: File | undefined) => {
      if (file) setAttachment(file);
    },
    onRecord: () => void record(),
    onCancelRecording: () => {
      discardRecording();
      render();
    },
    onRetry: () => void submit(),
    onRemoveAttachment: () => setAttachment(undefined),
    onImage: (url: string) => {
      preview = url;
      render();
    },
    onUsePersonaExample: () => {
      const example = simulationClientExample(
        currentAccess.value?.vertical,
        currentAccess.value?.niche_template,
      );
      const state = active();
      state.draft = example.message;
      render();
      input.current?.focus();
    },
  };

  function pause() {
    discardRecording();
    closeMedia();
    render();
  }

  registerSimulationHooks({
    setDraft(draft, onError) {
      if (!draft && !draftRule) return;
      draftRule = draft;
      draftError = onError;
      const target = draft ? draftSlot : hostSlot === 'activation' ? activationSlot : home;
      target?.append(root);
      refresh();
      if (draft) {
        root.hidden = false;
        input.current?.focus();
      }
    },
    mountAt(slot) {
      hostSlot = slot;
      if (!draftRule) {
        (slot === 'activation' ? activationSlot : home)?.append(root);
      }
      refresh();
    },
    focus() {
      root.scrollIntoView?.({ block: 'center' });
      input.current?.focus();
    },
    refresh,
    pause,
    setRules(items) {
      refresh();
      rules = items;
      if (!items.some((item) => item.id === ruleId)) ruleId = '';
      refresh();
    },
  });
  window.addEventListener('pagehide', pause);
  refresh();
}
