import { audioSeconds } from '../../shared/audio-duration';
import type { SimulationAttachment } from '../../shared/claude';
import { AppError } from '../../shared/errors';
import { parseMultipartBytes, readBounded } from '../../shared/http';
import {
  SIMULATION_AUDIO_SECONDS,
  SIMULATION_MEDIA_HINT,
  SIMULATION_MEDIA_LIMIT,
  simulationFileType,
  type SimulationInput,
  simulationRoute,
} from './simulation-contract';
import { redactAssistantText } from '../engine/text';
import {
  ASSISTANT_RESPONSE_HEADERS,
  assistantError,
  sameOriginRequest,
  parseAssistantBody,
  readAssistantBody,
} from '../../shared/assistant-http';
import type { Env } from '../../shared/types';
import { arrayBufferToBase64 } from '../../shared/media';

export type SimulationFile = NonNullable<ReturnType<typeof simulationFileType>> & {
  bytes: ArrayBuffer;
};
export class SimulationMediaError extends AppError {
  constructor(message: string, status = 400) {
    super(status, undefined, message, ASSISTANT_RESPONSE_HEADERS);
  }
}

export async function readSimulationInput(request: Request): Promise<{
  body: SimulationInput;
  file: SimulationFile | null;
}> {
  const maxMetadata = simulationRoute.bodyLimit;
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\s*(;|$)/i.test(contentType)) {
    const body = await readAssistantBody(request, simulationRoute.body, maxMetadata);
    return { body, file: null };
  }
  if (!sameOriginRequest(request)) {
    throw assistantError(403, 'Origem da solicitação inválida.');
  }
  const maxBody = SIMULATION_MEDIA_LIMIT.audio + maxMetadata + 16 * 1024;
  try {
    if (Number(request.headers.get('content-length')) > maxBody) throw new RangeError();
    const bytes = await readBounded(request.body, maxBody);
    const form = await parseMultipartBytes(bytes, contentType);
    const data = form.get('data');
    const attachment = form.get('file');
    if (
      typeof data !== 'string' ||
      form.getAll('data').length !== 1 ||
      data.length > maxMetadata ||
      form.getAll('file').length > 1 ||
      typeof attachment === 'string'
    ) {
      throw assistantError(400, 'Envie uma mensagem e até um anexo.');
    }
    const body: unknown = JSON.parse(data);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw assistantError(400, 'Mensagem inválida.');
    }
    return {
      body: parseAssistantBody(simulationRoute.body, body),
      file: attachment ? await validateFile(attachment) : null,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof RangeError) {
      throw assistantError(413, 'Arquivo maior que o limite permitido.');
    }
    throw assistantError(400, 'Não foi possível ler a mensagem ou o anexo.');
  }
}

async function validateFile(file: File): Promise<SimulationFile> {
  const format = simulationFileType(file);
  if (!format || !file.size) throw new SimulationMediaError(SIMULATION_MEDIA_HINT);
  if (file.size > SIMULATION_MEDIA_LIMIT[format.kind])
    throw new SimulationMediaError(SIMULATION_MEDIA_HINT, 413);
  const bytes = await file.arrayBuffer();
  const header = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
  const prefix = new TextDecoder().decode(header);
  const matches = (...signature: number[]) =>
    signature.every((byte, index) => header[index] === byte);
  if (
    format.kind === 'image' &&
    !(format.mime === 'image/jpeg'
      ? matches(255, 216, 255)
      : matches(137, 80, 78, 71, 13, 10, 26, 10))
  ) {
    throw new SimulationMediaError('A imagem não corresponde ao formato selecionado.');
  }
  if (format.kind === 'pdf' && !prefix.startsWith('%PDF-'))
    throw new SimulationMediaError('Envie um PDF válido.');
  if (format.kind === 'audio') {
    const duration = audioSeconds(bytes, format.mime);
    const validFormat = format.mime.includes('wav')
      ? prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WAVE'
      : format.mime.endsWith('ogg')
        ? prefix.startsWith('OggS')
        : format.mime === 'audio/mpeg'
          ? prefix.startsWith('ID3') || (header[0] === 255 && ((header[1] ?? 0) & 224) === 224)
          : prefix.slice(4, 8) === 'ftyp';
    if (!validFormat || duration === null)
      throw new SimulationMediaError('Envie um áudio válido em WAV, MP3, M4A ou OGG/Opus.');
    if (duration > SIMULATION_AUDIO_SECONDS)
      throw new SimulationMediaError('O áudio deve ter até 2 minutos.', 413);
  }
  if (format.kind === 'text') decodeText(bytes);
  return { ...format, bytes };
}

function decodeText(bytes: ArrayBuffer) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes).trim();
    if (text && !text.includes('\0')) return text;
  } catch {}
  throw new SimulationMediaError('Envie um TXT UTF-8 com conteúdo legível.');
}

export async function prepareSimulationMedia(
  env: Env,
  file: SimulationFile | null,
): Promise<{
  attachment?: SimulationAttachment;
  transcript?: string;
  text?: string;
}> {
  if (!file) return {};
  if (file.kind === 'text') return { text: redactAssistantText(decodeText(file.bytes)) };
  if (file.kind === 'image' || file.kind === 'pdf') {
    return { attachment: { mimeType: file.mime, base64Data: arrayBufferToBase64(file.bytes) } };
  }
  if (!env.AI)
    throw new SimulationMediaError(
      'A transcrição está indisponível. Tente novamente em instantes.',
      503,
    );
  const result = (await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
    audio: arrayBufferToBase64(file.bytes),
    language: 'pt',
    vad_filter: true,
  })) as { text?: string };
  const transcript = redactAssistantText(result.text?.trim() ?? '').slice(0, 4000);
  if (!transcript)
    throw new SimulationMediaError('Não foi possível entender o áudio. Tente outra gravação.', 422);
  return { transcript, text: transcript };
}
