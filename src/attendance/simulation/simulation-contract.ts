// Contratos e regras puras de anexos do simulador de atendimento (painel e Worker).
// Não importe dependências do Worker.

import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import {
  assistantMessage,
  assistantRequestId,
  invalidAssistantMessage,
} from '../../shared/assistant-contract';
import { businessAttendanceId } from '../../shared/vertical-contract';

export type SimulationAction = 'handoff' | 'schedule' | 'confirm';

export const SIMULATION_AUDIO_SECONDS = 120;
export const SIMULATION_ATTACHMENT_ACCEPT = '.jpg,.jpeg,.png,.wav,.mp3,.m4a,.ogg,.opus,.pdf,.txt';

const formats = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'application/pdf': 'pdf',
  'text/plain': 'text',
  'audio/wav': 'audio',
  'audio/x-wav': 'audio',
  'audio/wave': 'audio',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/x-m4a': 'audio',
  'audio/ogg': 'audio',
  'application/ogg': 'audio',
} as const;

const extensions: Record<string, keyof typeof formats> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
  txt: 'text/plain',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
};

export const SIMULATION_MEDIA_LIMIT = {
  image: 5 * 1024 ** 2,
  pdf: 5 * 1024 ** 2,
  text: 32 * 1024,
  audio: 10 * 1024 ** 2,
};

export const SIMULATION_MEDIA_HINT =
  'Use JPEG, PNG ou PDF de até 5 MB, TXT de até 32 KB ou áudio WAV, MP3, M4A ou OGG/Opus de até 2 minutos e 10 MB.';

export function simulationFileType(file: Pick<File, 'name' | 'type'>) {
  const declared = (file.type.split(';', 1)[0] ?? '').trim().toLowerCase();
  const mime =
    declared && declared !== 'application/octet-stream'
      ? declared
      : extensions[file.name.split('.').pop()?.toLowerCase() ?? ''];
  if (!mime || !Object.hasOwn(formats, mime)) return null;
  return { mime, kind: formats[mime as keyof typeof formats] };
}

const invalidRule = 'Selecione uma regra existente.';
const invalidAttendance = 'Selecione um atendimento válido.';
const invalidConnection = 'Selecione uma conexão válida.';

const simulationBody = v.object({
  requestId: assistantRequestId,
  previousRequestId: v.nullish(assistantRequestId),
  threadId: v.nullish(
    v.pipe(v.string(invalidAssistantMessage), v.maxLength(100, invalidAssistantMessage)),
  ),
  message: v.optional(assistantMessage, ''),
  channel: v.picklist(['whatsapp', 'instagram'], 'Canal indisponível para simulação.'),
  attendanceId: v.optional(
    v.pipe(v.string(invalidAttendance), v.regex(/^[a-zA-Z0-9_-]{1,80}$/, invalidAttendance)),
  ),
  channelAccountId: v.optional(
    v.pipe(
      v.number(invalidConnection),
      v.safeInteger(invalidConnection),
      v.minValue(1, invalidConnection),
    ),
  ),
  ruleId: v.optional(
    v.union(
      [v.literal(businessAttendanceId), v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]{1,80}$/))],
      invalidRule,
    ),
  ),
  /** Regra ainda não guardada; o domínio das regras confere e aponta o campo errado. */
  draftRule: v.optional(v.unknown()),
  returningCustomer: v.optional(v.boolean(invalidAssistantMessage)),
  history: v.optional(
    v.array(
      v.object({
        role: v.picklist(['user', 'assistant'], invalidAssistantMessage),
        content: v.string(invalidAssistantMessage),
      }),
      invalidAssistantMessage,
    ),
    [],
  ),
});
export type SimulationInput = v.InferOutput<typeof simulationBody>;

export interface SimulationReply {
  reply: string;
  action?: SimulationAction;
  /** O que a IA leu: texto, anexo transcrito e aviso de mídia. Volta no próximo envio. */
  userContext: string;
  transcript?: string;
}

/** Com anexo, vai em formulário: `data` leva o mesmo JSON e `file` leva o arquivo. */
export const simulationRoute = defineRoute({
  method: 'POST',
  path: '/api/attendance/simulation',
  body: simulationBody,
  multipart: true,
  bodyLimit: 96 * 1024,
  response: responseOf<SimulationReply>(),
});
