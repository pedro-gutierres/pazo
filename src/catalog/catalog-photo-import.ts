import { askAssistantClaude, ClaudeRequestError } from '../shared/claude';
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';
import { offerPageForm, type PresetOfferPage } from '../shared/business-presets';

export interface ImportedOptionGroupDraft {
  name: string;
  min_select: number;
  max_select: number;
  allow_half_and_half: boolean;
  pricing_rule: 'sum' | 'max' | 'average';
  options: Array<{ name: string; price_cents: number }>;
}

export interface ImportedCatalogDraft {
  name: string;
  description: string;
  category: string;
  price_cents: number | null;
  duration_minutes: number | null;
  option_groups?: ImportedOptionGroupDraft[];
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
    const rawGroups = Array.isArray(record.option_groups) ? record.option_groups : [];
    const option_groups: ImportedOptionGroupDraft[] = [];
    for (const rawGroup of rawGroups.slice(0, 10)) {
      if (!rawGroup || typeof rawGroup !== 'object') continue;
      const g = rawGroup as Record<string, unknown>;
      const gName = typeof g.name === 'string' ? g.name.trim().slice(0, 120) : '';
      if (gName.length < 2) continue;
      const rawOpts = Array.isArray(g.options) ? g.options : [];
      const opts: Array<{ name: string; price_cents: number }> = [];
      for (const rawOpt of rawOpts.slice(0, 30)) {
        if (!rawOpt || typeof rawOpt !== 'object') continue;
        const o = rawOpt as Record<string, unknown>;
        const oName = typeof o.name === 'string' ? o.name.trim().slice(0, 120) : '';
        if (oName.length < 1) continue;
        const oPrice =
          typeof o.price_cents === 'number' && Number.isFinite(o.price_cents) && o.price_cents >= 0
            ? Math.round(o.price_cents)
            : 0;
        opts.push({ name: oName, price_cents: oPrice });
      }
      if (!opts.length) continue;
      const minSelect =
        typeof g.min_select === 'number' && Number.isInteger(g.min_select) && g.min_select >= 0
          ? Math.min(g.min_select, 10)
          : 0;
      const maxSelect =
        typeof g.max_select === 'number' && Number.isInteger(g.max_select) && g.max_select >= 1
          ? Math.max(minSelect, Math.min(g.max_select, 20))
          : Math.max(1, minSelect);
      const allowHalf = g.allow_half_and_half === true && maxSelect >= 2;
      const rule =
        g.pricing_rule === 'max' || g.pricing_rule === 'average' || g.pricing_rule === 'sum'
          ? g.pricing_rule
          : allowHalf
            ? 'max'
            : 'sum';
      option_groups.push({
        name: gName,
        min_select: minSelect,
        max_select: maxSelect,
        allow_half_and_half: allowHalf,
        pricing_rule: rule,
        options: opts,
      });
    }
    drafts.push({
      name,
      description,
      category,
      price_cents,
      duration_minutes,
      ...(option_groups.length ? { option_groups } : {}),
    });
    if (drafts.length >= MAX_IMPORTED_ITEMS) break;
  }
  return drafts;
}

export async function extractCatalogFromPhoto(params: {
  env: Env;
  bytes: Uint8Array;
  mimeType: string;
  /** Página de oferta que recebe os itens: decide o que ler na foto. */
  page: PresetOfferPage;
}): Promise<{ items: ImportedCatalogDraft[] }> {
  const mime = params.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_IMAGE_TYPES.has(mime)) {
    throw new AppError(400, undefined, 'Envie uma foto em JPG, PNG ou WebP.');
  }
  if (!params.bytes.byteLength || params.bytes.byteLength > CATALOG_PHOTO_MAX_BYTES) {
    throw new AppError(400, undefined, 'A foto precisa ter até 5 MB.');
  }

  const form = offerPageForm(params.page);
  const isOrders = form === 'order_item';
  const kindHint =
    form === 'service'
      ? 'serviços, procedimentos ou consultas (com duração em minutos se aparecer)'
      : params.page.page === 'menu'
        ? 'itens de cardápio (e seus grupos de opções: tamanhos, sabores, meio a meio, bordas ou adicionais quando visíveis)'
        : isOrders
          ? 'produtos à venda (e suas variações, como tamanhos, cores ou sabores, quando visíveis)'
          : 'produtos à venda';

  const system = [
    'Você lê fotos de tabelas de preços, cardápios e listas de serviços/produtos de pequenos negócios brasileiros.',
    `Extraia apenas os ${kindHint} realmente visíveis na imagem.`,
    'Responda SOMENTE com JSON válido no formato:',
    isOrders
      ? '{"items":[{"name":"string","description":"string","category":"string","price_cents":1234,"duration_minutes":null,"option_groups":[{"name":"Sabores","min_select":1,"max_select":2,"allow_half_and_half":true,"pricing_rule":"max","options":[{"name":"Calabresa","price_cents":5500}]}]}]}'
      : '{"items":[{"name":"string","description":"string","category":"string","price_cents":1234,"duration_minutes":30}]}',
    'Regras:',
    '- price_cents é o preço em centavos inteiros (ex.: R$ 45,00 -> 4500; se não houver preço visível, use null).',
    '- duration_minutes é a duração em minutos inteiros quando visível (caso contrário, use null).',
    '- category é a seção/categoria do item na imagem (ou "" se não houver).',
    ...(isOrders
      ? [
          '- option_groups é opcional: inclua apenas quando o item tiver variações explícitas na foto (tamanhos, sabores, bordas, adicionais).',
        ]
      : []),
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
