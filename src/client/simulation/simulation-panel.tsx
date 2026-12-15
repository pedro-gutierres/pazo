import type { Ref } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { SupportedChannel } from '../../shared/types';
import { SIMULATION_ATTACHMENT_ACCEPT } from '../../attendance/simulation/simulation-contract';
import { channelNames } from '../../shared/dashboard-navigation';
import {
  Badge,
  Button,
  ChatAudio,
  ChatBubble,
  ChatFile,
  ChatImage,
  ChatText,
  cx,
  emptyCaptionTrack,
  InstagramIcon,
  SelectControl,
  WhatsAppIcon,
} from '../components';
import { MicIcon, PaperclipIcon, SendIcon, StopIcon } from '../components/icons';
import type { SimulationPersonaExample } from './simulation-personas';

export type SimulationMedia = {
  name: string;
  url: string;
  kind: 'audio' | 'image' | 'pdf' | 'text';
};
export type SimulationTurn = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  time: string;
  attachment?: SimulationMedia;
  transcript?: string;
  action?: string;
};
export type RecordingState = 'idle' | 'waiting' | 'recording' | 'converting';
export type SimulationPanelState = {
  channel: SupportedChannel;
  rules: { value: string; label: string }[];
  rule: string;
  /** Simulando um rascunho do editor: a regra vem dele, não da lista. */
  draft: boolean;
  fixedAttendance?: boolean;
  ruleName: string;
  returning: boolean;
  turns: SimulationTurn[];
  pending?: SimulationTurn;
  message: string;
  ready: boolean;
  editable: boolean;
  recording: RecordingState;
  status: string;
  retry: boolean;
  resetVisible: boolean;
  resetDisabled: boolean;
  attachment?: SimulationMedia;
  sending: boolean;
  personaExample?: SimulationPersonaExample;
};
export type SimulationPanelActions = {
  onRule: (rule: string) => void;
  onChannel: (channel: SupportedChannel) => void;
  onReturning: (returning: boolean) => void;
  onReset: () => void;
  onMessage: (message: string) => void;
  onSubmit: () => void;
  onFile: (file: File | undefined) => void;
  onRecord: () => void;
  onCancelRecording: () => void;
  onRetry: () => void;
  onRemoveAttachment: () => void;
  onImage: (url: string) => void;
  onUsePersonaExample?: () => void;
};

export const simulationActionLabels: Record<string, string> = {
  handoff: 'Encaminhamento simulado',
  schedule: 'Agendamento simulado',
  confirm: 'Confirmação de horário simulada',
};

function TurnBody({ turn, onImage }: { turn: SimulationTurn; onImage: (url: string) => void }) {
  const media = turn.attachment;
  return (
    <>
      {media?.kind === 'audio' ? (
        <ChatAudio
          id={turn.id}
          src={media.url}
          transcript={turn.transcript}
          caption={turn.transcript ? undefined : turn.content || undefined}
          unavailable="Áudio indisponível"
        />
      ) : media?.kind === 'image' ? (
        <ChatImage
          id={turn.id}
          src={media.url}
          caption={turn.content || undefined}
          onOpen={() => onImage(media.url)}
        />
      ) : (
        <>
          {media && <ChatFile name={media.name} href={media.url} />}
          {turn.content && <ChatText text={turn.content} />}
        </>
      )}
      {turn.action && (
        <span class="mt-1 self-start">
          <Badge tone="ai" marker>
            {simulationActionLabels[turn.action] ?? turn.action}
          </Badge>
        </span>
      )}
    </>
  );
}

/** Conversa de teste com a IA, usando a regra escolhida ou o rascunho do editor. */
export function SimulationPanel({
  state,
  actions,
  inputRef,
  preview,
  onClosePreview,
  onPlayback,
}: {
  state: SimulationPanelState;
  actions: SimulationPanelActions;
  inputRef?: Ref<HTMLInputElement>;
  preview?: string;
  onClosePreview?: () => void;
  onPlayback?: (media: HTMLMediaElement, playing: boolean) => void;
}) {
  const previewDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = previewDialog.current;
    if (preview && dialog && !dialog.open) dialog.showModal();
    if (!preview && dialog?.open) dialog.close();
  }, [preview]);
  const log = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const count = state.turns.length + (state.pending ? 1 : 0);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [count]);
  const recording = state.recording !== 'idle';
  const turns = state.pending ? [...state.turns, state.pending] : state.turns;
  const ChannelIcon = state.channel === 'instagram' ? InstagramIcon : WhatsAppIcon;
  return (
    <div
      onPlayCapture={(event) => onPlayback?.(event.target as HTMLMediaElement, true)}
      onPauseCapture={(event) => onPlayback?.(event.target as HTMLMediaElement, false)}
      class="flex h-[clamp(420px,70vh,680px)] min-w-0 flex-col overflow-hidden rounded-xl border border-pz-line bg-pz-panel"
    >
      <header class="flex flex-col gap-3 border-b border-pz-line px-4 py-3.5 sm:px-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            <span
              class={cx(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                state.channel === 'instagram'
                  ? 'bg-pz-instagram-soft text-pz-instagram'
                  : 'bg-pz-whatsapp-soft text-pz-whatsapp',
              )}
            >
              <ChannelIcon size={18} />
            </span>
            <div class="flex min-w-0 flex-col">
              <h3 id="simulationHeading" class="m-0 text-base font-semibold text-pz-ink">
                Simulador de atendimento
              </h3>
              <p id="simulationRule" class="m-0 truncate text-[13px] text-pz-muted">
                {state.ruleName}
              </p>
            </div>
          </div>
          <Button
            id="simulationReset"
            variant="ghost"
            hidden={!state.resetVisible}
            disabled={state.resetDisabled}
            onClick={actions.onReset}
          >
            Reiniciar conversa
          </Button>
        </div>
        <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem] sm:items-start">
          <div hidden={state.draft || state.fixedAttendance}>
            <SelectControl
              id="simulationRuleSelect"
              aria-label="Regra da simulação"
              value={state.rule}
              onChange={(event) => actions.onRule(event.currentTarget.value)}
              options={[{ value: '', label: 'Selecione uma regra' }, ...state.rules]}
            />
          </div>
          <SelectControl
            id="simulationChannel"
            aria-label="Canal da simulação"
            aria-describedby="simulationChannelHint"
            value={state.channel}
            onChange={(event) =>
              actions.onChannel(
                event.currentTarget.value === 'instagram' ? 'instagram' : 'whatsapp',
              )
            }
            options={Object.entries(channelNames).map(([value, label]) => ({ value, label }))}
          />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <label class="flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input
              type="checkbox"
              id="simulationReturningCustomer"
              checked={state.returning}
              onChange={(event) => actions.onReturning(event.currentTarget.checked)}
              class="h-4 w-4 accent-[var(--pz-primary)]"
            />
            Simular como cliente antigo
          </label>
          <p
            id="simulationChannelHint"
            class="m-0 text-[12px] leading-snug text-pz-muted sm:max-w-sm sm:text-right"
          >
            O canal escolhido apenas contextualiza a simulação e não indica qual regra está em uso
            no atendimento real.
          </p>
        </div>
      </header>
      <div
        id="simulationMessages"
        ref={log}
        role="log"
        aria-label="Mensagens da simulação"
        class="flex flex-1 flex-col gap-3 overflow-y-auto bg-pz-bg p-4 md:p-6"
      >
        {turns.length ? (
          turns.map((turn) => (
            <ChatBubble
              key={turn.id}
              author={turn.role === 'user' ? 'customer' : 'ai'}
              time={turn.time}
            >
              <TurnBody turn={turn} onImage={actions.onImage} />
            </ChatBubble>
          ))
        ) : (
          <div class="m-auto flex max-w-md flex-col items-center gap-3 text-center">
            <p class="m-0 text-sm text-pz-muted">Escreva como se fosse um cliente do negócio.</p>
            {state.personaExample && actions.onUsePersonaExample && state.editable && (
              <button
                type="button"
                id="simulationPersonaStarter"
                onClick={actions.onUsePersonaExample}
                class="rounded-xl border border-pz-control bg-pz-panel px-3.5 py-2 text-left text-[13px] text-pz-ink transition-colors hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
              >
                <span class="block text-[11px] font-semibold text-pz-muted">
                  {state.personaExample.personaLabel}
                </span>
                “{state.personaExample.message}”
              </button>
            )}
          </div>
        )}
      </div>
      <div
        id="simulationComposer"
        class="flex flex-col gap-2 border-t border-pz-line px-3 py-3 sm:px-4"
      >
        <form
          id="simulationForm"
          class="flex items-center gap-2"
          tabindex={state.ready ? undefined : 0}
          aria-label={state.ready ? undefined : 'Selecione uma regra para começar.'}
          onSubmit={(event) => {
            event.preventDefault();
            actions.onSubmit();
          }}
        >
          <input
            type="text"
            id="simulationInput"
            ref={inputRef}
            maxLength={2000}
            aria-label="Mensagem"
            placeholder={state.ready ? 'Escreva sua mensagem' : 'Selecione uma regra para começar'}
            disabled={!state.editable}
            value={state.message}
            onInput={(event) => actions.onMessage(event.currentTarget.value)}
            class="h-11 min-w-0 flex-1 rounded-full border border-pz-control bg-pz-panel px-4 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:opacity-60"
          />
          <button
            type="button"
            id="simulationAttach"
            aria-label="Anexar arquivo"
            disabled={!state.editable || recording}
            onClick={() => file.current?.click()}
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-pz-muted hover:bg-pz-soft hover:text-pz-ink disabled:opacity-40"
          >
            <PaperclipIcon />
          </button>
          <input
            type="file"
            id="simulationFile"
            ref={file}
            hidden
            accept={SIMULATION_ATTACHMENT_ACCEPT}
            onChange={(event) => {
              const input = event.currentTarget;
              const picked = input.files?.[0];
              input.value = '';
              actions.onFile(picked);
            }}
          />
          <button
            type="button"
            id="simulationRecord"
            aria-label={recording ? 'Concluir gravação' : 'Gravar áudio'}
            disabled={
              !state.editable || state.recording === 'waiting' || state.recording === 'converting'
            }
            onClick={actions.onRecord}
            class={cx(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40',
              recording
                ? 'bg-pz-danger-soft text-pz-danger'
                : 'text-pz-muted hover:bg-pz-soft hover:text-pz-ink',
            )}
          >
            {recording ? <StopIcon /> : <MicIcon />}
          </button>
          <button
            type="submit"
            id="simulationSend"
            aria-label="Enviar"
            disabled={!state.editable || recording || (!state.message.trim() && !state.attachment)}
            class="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:opacity-40"
          >
            <span class="hidden sm:inline">Enviar</span>
            <SendIcon size={16} />
          </button>
        </form>
        <p
          id="simulationNotice"
          role="status"
          hidden={!state.status}
          class="m-0 px-1 text-[13px] text-pz-muted"
        >
          {state.status}
        </p>
        <div
          id="simulationAttachment"
          hidden={!state.attachment || state.sending}
          class="flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-[13px] text-pz-ink"
        >
          {state.attachment && (
            <>
              <span class="break-all font-medium">{state.attachment.name}</span>
              <Button
                variant="ghost"
                class="h-8 min-h-0 px-2"
                disabled={!state.editable || recording}
                onClick={actions.onRemoveAttachment}
              >
                Remover anexo
              </Button>
              {state.attachment.kind === 'audio' && (
                <audio
                  controls
                  src={state.attachment.url}
                  aria-label="Ouvir áudio antes de enviar"
                  class="h-8 max-w-full"
                >
                  <track kind="captions" srclang="pt-BR" src={emptyCaptionTrack} />
                </audio>
              )}
            </>
          )}
        </div>
        <div class="flex flex-wrap items-center gap-2 px-1 empty:hidden">
          <Button
            id="simulationCancelRecording"
            variant="ghost"
            class="h-8 min-h-0 px-2"
            hidden={!recording}
            onClick={actions.onCancelRecording}
          >
            Descartar gravação
          </Button>
          <Button
            id="simulationRetry"
            variant="ghost"
            class="h-8 min-h-0 px-2"
            hidden={!(state.editable && state.retry && !recording)}
            onClick={actions.onRetry}
          >
            Tentar novamente
          </Button>
        </div>
      </div>
      <dialog
        ref={previewDialog}
        aria-label="Imagem da simulação"
        class="pz-native-modal"
        onCancel={onClosePreview}
      >
        {preview && (
          <div class="pz-root font-pz flex w-full max-w-4xl flex-col items-center gap-3">
            <div class="flex w-full items-center justify-between gap-3 text-white">
              <span>Imagem da conversa</span>
              <div class="flex items-center gap-3">
                <a href={preview} download class="text-white underline">
                  Baixar foto
                </a>
                <button type="button" aria-label="Fechar imagem" onClick={onClosePreview}>
                  Fechar
                </button>
              </div>
            </div>
            <img
              src={preview}
              alt="Foto ampliada"
              class="max-h-[80vh] max-w-full rounded-xl object-contain"
            />
          </div>
        )}
      </dialog>
    </div>
  );
}
