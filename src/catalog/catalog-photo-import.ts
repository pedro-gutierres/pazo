import { askAssistantClaude, ClaudeRequestError } from '../shared/claude';
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';
import type { VerticalId } from '../shared/vertical-contract';

export interface ImportedCatalogDraft {
  name: string;
  description: string;
  category: string;
  price_cents: number | null;
  duration_minutes: number | null;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const CATALOG_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const MAX_IMPORTED_ITEMS = 40;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function parsePhotoImportDrafts(rawText: string): ImportedCatalogDraft[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : [];
  const drafts: ImportedCatalogDraft[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 120) : '';
    if (name.length < 2) continue;
    const description =
      typeof record.description === 'string' ? record.description.trim().slice(0, 300) : '';
    const category = typeof record.category === 'string' ? record.category.trim().slice(0, 60) : '';
    const rawPrice = record.price_cents;
    const price_cents =
      typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice >= 0
        ? Math.round(rawPrice)
        : null;
    const rawDuration = record.duration_minutes;
    const duration_minutes =
      typeof rawDuration === 'number' &&
      Number.isFinite(rawDuration) &&
      rawDuration >= 5 &&
      rawDuration <= 480
        ? Math.round(rawDuration)
        : null;
    drafts.push({ name, description, category, price_cents, duration_minutes });
    if (drafts.length >= MAX_IMPORTED_ITEMS) break;
  }
  return drafts;
}

export async function extractCatalogFromPhoto(params: {
  env: Env;
  bytes: Uint8Array;
  mimeType: string;
  vertical: VerticalId;
}): Promise<{ items: ImportedCatalogDraft[] }> {
  const mime = params.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_IMAGE_TYPES.has(mime)) {
    throw new AppError(400, undefined, 'Envie uma foto em JPG, PNG ou WebP.');
  }
  if (!params.bytes.byteLength || params.bytes.byteLength > CATALOG_PHOTO_MAX_BYTES) {
    throw new AppError(400, undefined, 'A foto precisa ter até 5 MB.');
  }

  const kindHint =
    params.vertical === 'agenda'
      ? 'serviços, procedimentos ou consultas (com duração em minutos se aparecer)'
      : params.vertical === 'store'
        ? 'produtos à venda'
        : 'itens, serviços, planos ou produtos oferecidos';

  const system = [
    'Você lê fotos de tabelas de preços, cardápios e listas de serviços/produtos de pequenos negócios brasileiros.',
    `Extraia apenas os ${kindHint} realmente visíveis na imagem.`,
    'Responda SOMENTE com JSON válido no formato:',
    '{"items":[{"name":"string","description":"string","category":"string","price_cents":1234,"duration_minutes":30}]}',
    'Regras:',
    '- price_cents é o preço em centavos inteiros (ex.: R$ 45,00 -> 4500; se não houver preço visível, use null).',
    '- duration_minutes é a duração em minutos inteiros quando visível (caso contrário, use null).',
    '- category é a seção/categoria do item na imagem (ou "" se não houver).',
    '- Nunca invente itens que não estejam na imagem. Máximo de 40 itens.',
  ].join('\n');

  let reply: string;
  try {
    reply = await askAssistantClaude(
      params.env,
      'simulation',
      system,
      [{ role: 'user', content: 'Leia esta foto e devolva o JSON com os itens encontrados.' }],
      { mimeType: mime, base64Data: bytesToBase64(params.bytes) },
    );
  } catch (error) {
    if (error instanceof ClaudeRequestError && error.code === 'CLAUDE_SUPPORT_NOT_CONFIGURED') {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'A leitura de fotos ainda não está pronta neste ambiente. Você pode adicionar manualmente.',
      );
    }
    throw new AppError(
      502,
      undefined,
      'Não consegui ler esta foto agora. Tente outra imagem mais nítida ou adicione manualmente.',
    );
  }

  const items = parsePhotoImportDrafts(reply);
  if (!items.length) {
    throw new AppError(
      422,
      undefined,
      'Não encontrei itens legíveis nessa foto. Tente uma imagem mais nítida ou adicione manualmente.',
    );
  }
  return { items };
}
