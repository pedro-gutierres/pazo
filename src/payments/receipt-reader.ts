import { askAssistantClaude, ClaudeRequestError, type ImageAttachment } from '../shared/claude';
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';

// Pagamentos nível 0: leitura e conferência de comprovantes Pix/transferência.
// A IA extrai valor, recebedor, data e código de autenticação e confere contra a cobrança.
// Ela NUNCA confirma o pagamento sozinha — apenas marca "informado" para o dono confirmar em um toque.

export interface ExtractedReceiptProof {
  is_receipt: boolean;
  amount_cents: number | null;
  recipient_name: string | null;
  paid_at: string | null;
  reference_code: string | null;
  notes: string | null;
}

export interface ProofVerificationExpected {
  amountCents: number | null;
  recipientName?: string | null;
  duplicateReference?: boolean;
  nowMs?: number;
}

export interface ProofVerificationResult {
  valid: boolean;
  blockedReason: 'not_receipt' | 'duplicate_reference' | null;
  checks: {
    amount_match: boolean | null;
    recipient_match: boolean | null;
    date_ok: boolean | null;
    duplicate_reference: boolean;
  };
  warnings: string[];
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function normalizeProofReference(value?: string | null): string | null {
  if (!value) return null;
  const cleaned = value.trim().replace(/\s+/g, '').toUpperCase().slice(0, 120);
  return cleaned.length >= 6 ? cleaned : null;
}

export function parseReceiptExtractionJson(rawText: string): ExtractedReceiptProof {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  try {
    const parsed = JSON.parse(slice) as Record<string, unknown>;
    const rawAmount = parsed.amount_cents;
    const amount_cents =
      typeof rawAmount === 'number' && Number.isFinite(rawAmount) && rawAmount > 0
        ? Math.round(rawAmount)
        : null;
    return {
      is_receipt: parsed.is_receipt === true,
      amount_cents,
      recipient_name:
        typeof parsed.recipient_name === 'string' && parsed.recipient_name.trim()
          ? parsed.recipient_name.trim().slice(0, 160)
          : null,
      paid_at:
        typeof parsed.paid_at === 'string' && parsed.paid_at.trim()
          ? parsed.paid_at.trim().slice(0, 64)
          : null,
      reference_code: normalizeProofReference(
        typeof parsed.reference_code === 'string' ? parsed.reference_code : null,
      ),
      notes:
        typeof parsed.notes === 'string' && parsed.notes.trim()
          ? parsed.notes.trim().slice(0, 240)
          : null,
    };
  } catch {
    return {
      is_receipt: false,
      amount_cents: null,
      recipient_name: null,
      paid_at: null,
      reference_code: null,
      notes: null,
    };
  }
}

export function verifyPaymentProof(
  extracted: ExtractedReceiptProof,
  expected: ProofVerificationExpected,
): ProofVerificationResult {
  const warnings: string[] = [];
  if (!extracted.is_receipt) {
    return {
      valid: false,
      blockedReason: 'not_receipt',
      checks: {
        amount_match: null,
        recipient_match: null,
        date_ok: null,
        duplicate_reference: false,
      },
      warnings: ['A imagem não parece ser um comprovante de pagamento.'],
    };
  }

  const duplicate = expected.duplicateReference === true;
  if (duplicate) {
    return {
      valid: false,
      blockedReason: 'duplicate_reference',
      checks: {
        amount_match: null,
        recipient_match: null,
        date_ok: null,
        duplicate_reference: true,
      },
      warnings: ['Este código de comprovante já foi usado em outro pagamento.'],
    };
  }

  let amountMatch: boolean | null = null;
  if (expected.amountCents !== null && expected.amountCents > 0) {
    if (extracted.amount_cents === null) {
      amountMatch = false;
      warnings.push('Não consegui ler o valor no comprovante.');
    } else if (extracted.amount_cents !== expected.amountCents) {
      amountMatch = false;
      const got = (extracted.amount_cents / 100).toFixed(2).replace('.', ',');
      const exp = (expected.amountCents / 100).toFixed(2).replace('.', ',');
      warnings.push(`Valor no comprovante (R$ ${got}) difere do esperado (R$ ${exp}).`);
    } else {
      amountMatch = true;
    }
  }

  let recipientMatch: boolean | null = null;
  if (expected.recipientName?.trim()) {
    if (!extracted.recipient_name) {
      recipientMatch = false;
      warnings.push('Não consegui ler o nome do recebedor no comprovante.');
    } else {
      const expectedTokens = normalizeText(expected.recipientName)
        .split(' ')
        .filter((token) => token.length >= 3);
      const gotNorm = normalizeText(extracted.recipient_name);
      const matched = expectedTokens.filter((token) => gotNorm.includes(token));
      const ok =
        expectedTokens.length === 0 ? true : matched.length >= Math.min(2, expectedTokens.length);
      recipientMatch = ok;
      if (!ok) {
        warnings.push(`Recebedor no comprovante (${extracted.recipient_name}) difere do cadastro.`);
      }
    }
  }

  let dateOk: boolean | null = null;
  if (extracted.paid_at) {
    const parsedMs = Date.parse(extracted.paid_at);
    const nowMs = expected.nowMs ?? Date.now();
    if (Number.isFinite(parsedMs)) {
      const ageMs = nowMs - parsedMs;
      const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
      const maxFutureMs = 24 * 60 * 60 * 1000;
      if (ageMs > maxAgeMs) {
        dateOk = false;
        warnings.push('A data do comprovante tem mais de 7 dias.');
      } else if (ageMs < -maxFutureMs) {
        dateOk = false;
        warnings.push('A data do comprovante está no futuro.');
      } else {
        dateOk = true;
      }
    }
  }

  if (!extracted.reference_code) {
    warnings.push('Código da transação não ficou legível no comprovante.');
  }

  return {
    valid: true,
    blockedReason: null,
    checks: {
      amount_match: amountMatch,
      recipient_match: recipientMatch,
      date_ok: dateOk,
      duplicate_reference: false,
    },
    warnings,
  };
}

export async function extractPaymentProofFromImage(
  env: Env,
  image: ImageAttachment,
): Promise<ExtractedReceiptProof> {
  const system = [
    'Você lê comprovantes de pagamento brasileiros (Pix, transferência bancária, cartão).',
    'Extraia os dados realmente visíveis na imagem e responda SOMENTE com JSON válido:',
    '{"is_receipt":true,"amount_cents":5990,"recipient_name":"Nome","paid_at":"2026-12-07T18:30:00-03:00","reference_code":"E123...","notes":""}',
    'Regras:',
    '- is_receipt: true apenas se a imagem for claramente um comprovante de pagamento.',
    '- amount_cents: valor em centavos inteiros (ex.: R$ 59,90 -> 5990), ou null se ilegível.',
    '- recipient_name: nome do recebedor/favorecido, ou null.',
    '- paid_at: data/hora ISO 8601 quando visível, ou null.',
    '- reference_code: ID da transação / E2E / código de autenticação, ou null.',
    '- Nunca invente dados que não estejam na imagem.',
  ].join('\n');

  try {
    const reply = await askAssistantClaude(
      env,
      'simulation',
      system,
      [{ role: 'user', content: 'Leia este comprovante e devolva o JSON.' }],
      image,
    );
    return parseReceiptExtractionJson(reply);
  } catch (error) {
    if (error instanceof ClaudeRequestError && error.code === 'CLAUDE_SUPPORT_NOT_CONFIGURED') {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'Leitura automática indisponível neste ambiente.',
      );
    }
    throw new AppError(502, undefined, 'Não consegui ler o comprovante agora.');
  }
}
