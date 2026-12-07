import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeProofReference,
  parseReceiptExtractionJson,
  verifyPaymentProof,
} from '../../src/payments';

test('Leitura de comprovante extrai valor, recebedor, data e código normalizado', () => {
  const extracted = parseReceiptExtractionJson(`\`\`\`json
  {
    "is_receipt": true,
    "amount_cents": 9400,
    "recipient_name": "Pizzaria Bella Ltda",
    "paid_at": "2026-12-07T19:10:00-03:00",
    "reference_code": " e1234 5678 90abc ",
    "notes": "Pix enviado"
  }
  \`\`\``);
  assert.equal(extracted.is_receipt, true);
  assert.equal(extracted.amount_cents, 9400);
  assert.equal(extracted.recipient_name, 'Pizzaria Bella Ltda');
  assert.equal(extracted.reference_code, 'E1234567890ABC');
  assert.equal(normalizeProofReference('abc'), null);
});

test('Conferência de comprovante valida valor, recebedor, data e bloqueia duplicidade ou não-comprovante', () => {
  const nowMs = Date.parse('2026-12-07T20:00:00-03:00');
  const ok = verifyPaymentProof(
    {
      is_receipt: true,
      amount_cents: 9400,
      recipient_name: 'Pizzaria Bella Ltda',
      paid_at: '2026-12-07T19:45:00-03:00',
      reference_code: 'E1234567890ABC',
      notes: null,
    },
    { amountCents: 9400, recipientName: 'Pizzaria Bella', nowMs },
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.checks.amount_match, true);
  assert.equal(ok.checks.recipient_match, true);
  assert.equal(ok.checks.date_ok, true);
  assert.deepEqual(ok.warnings, []);

  const mismatch = verifyPaymentProof(
    {
      is_receipt: true,
      amount_cents: 5000,
      recipient_name: 'Outra Empresa',
      paid_at: '2026-11-01T10:00:00-03:00',
      reference_code: 'E9999999999XYZ',
      notes: null,
    },
    { amountCents: 9400, recipientName: 'Pizzaria Bella', nowMs },
  );
  assert.equal(mismatch.valid, true);
  assert.equal(mismatch.checks.amount_match, false);
  assert.equal(mismatch.checks.recipient_match, false);
  assert.equal(mismatch.checks.date_ok, false);
  assert.equal(mismatch.warnings.length, 3);

  const dup = verifyPaymentProof(
    {
      is_receipt: true,
      amount_cents: 9400,
      recipient_name: 'Pizzaria Bella',
      paid_at: '2026-12-07T19:45:00-03:00',
      reference_code: 'E1234567890ABC',
      notes: null,
    },
    { amountCents: 9400, duplicateReference: true, nowMs },
  );
  assert.equal(dup.valid, false);
  assert.equal(dup.blockedReason, 'duplicate_reference');

  const notReceipt = verifyPaymentProof(
    {
      is_receipt: false,
      amount_cents: null,
      recipient_name: null,
      paid_at: null,
      reference_code: null,
      notes: null,
    },
    { amountCents: 9400, nowMs },
  );
  assert.equal(notReceipt.valid, false);
  assert.equal(notReceipt.blockedReason, 'not_receipt');
});
