import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/errors';
import {
  formatLog,
  LOG_CODE_LIMIT,
  LOG_ERROR_MESSAGE_LIMIT,
  log,
  normalizeLogError,
} from '../../src/shared/log';

test('Log estruturado escreve um único objeto JSON por linha com os campos tipados', () => {
  const line = formatLog('warn', 'CHANNEL_SEND_REJECTED', {
    tenant_id: 'tenant-a',
    conversation_id: 'conv-1',
    channel: 'whatsapp',
    queue: 'pazo-inbox',
    attempt: 3,
    duration_ms: 120,
    details: { retryable: false, http_status: 400, reason: 'graph_rejected' },
  });
  assert.equal(line.includes('\n'), false);
  assert.deepEqual(JSON.parse(line), {
    level: 'warn',
    event: 'CHANNEL_SEND_REJECTED',
    tenant_id: 'tenant-a',
    conversation_id: 'conv-1',
    channel: 'whatsapp',
    queue: 'pazo-inbox',
    attempt: 3,
    duration_ms: 120,
    retryable: false,
    http_status: 400,
    reason: 'graph_rejected',
  });
});

test('Log estruturado omite campos ausentes e não deixa extras substituírem os campos principais', () => {
  const entry = JSON.parse(
    formatLog('info', 'CRON_TASK_DONE', {
      tenant_id: undefined,
      details: { level: 'debug', event: 'OUTRO', tenant_id: 'tenant-b', skipped: undefined },
    }),
  );
  assert.deepEqual(entry, { level: 'info', event: 'CRON_TASK_DONE' });
});

test('Log estruturado oculta textos livres, e-mails e telefones nos campos de código', () => {
  const entry = JSON.parse(
    formatLog('info', 'SAMPLE_EVENT', {
      channel: 'whatsapp',
      details: {
        email: 'cliente@exemplo.com',
        phone: '+55 11 99999-0000',
        message: 'Oi, quero marcar um horário',
        long_code: 'x'.repeat(LOG_CODE_LIMIT + 1),
        message_id: 'wamid.HBgMNTUxMTk5OTk5OTk5FQIAERgSQ0Y',
        not_a_number: Number.NaN,
      },
    }),
  );
  assert.equal(entry.email, '[redacted]');
  assert.equal(entry.phone, '[redacted]');
  assert.equal(entry.message, '[redacted]');
  assert.equal(entry.long_code, '[redacted]');
  assert.equal(entry.message_id, 'wamid.HBgMNTUxMTk5OTk5OTk5FQIAERgSQ0Y');
  assert.equal(entry.not_a_number, null);
});

test('Log estruturado normaliza o erro em nome, código e mensagem cortada', () => {
  const long = 'falha '.repeat(100);
  assert.deepEqual(normalizeLogError(new AppError(400, 'INVALID_BODY', 'Campo inválido.')), {
    name: 'AppError',
    code: 'INVALID_BODY',
    message: 'Campo inválido.',
  });
  const cut = normalizeLogError(new TypeError(long));
  assert.equal(cut.name, 'TypeError');
  assert.equal(cut.code, undefined);
  assert.equal(cut.message.length, LOG_ERROR_MESSAGE_LIMIT);
  assert.deepEqual(normalizeLogError('timeout'), { name: 'NonError', message: 'timeout' });
  const withNumericCode = Object.assign(new Error('rate'), { code: 429 });
  assert.equal(normalizeLogError(withNumericCode).code, '429');

  const entry = JSON.parse(formatLog('error', 'CRON_TASK_FAILED', { error: new Error('boom') }));
  assert.deepEqual(entry.error, { name: 'Error', message: 'boom' });
});

test('Log estruturado usa o console do nível correspondente', () => {
  const calls: Array<[string, string]> = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = (line: string) => calls.push(['log', line]);
  console.warn = (line: string) => calls.push(['warn', line]);
  console.error = (line: string) => calls.push(['error', line]);
  try {
    log('debug', 'A_DEBUG');
    log('info', 'A_INFO');
    log('warn', 'A_WARN');
    log('error', 'A_ERROR');
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(
    calls.map(([method, line]) => [method, JSON.parse(line).event]),
    [
      ['log', 'A_DEBUG'],
      ['log', 'A_INFO'],
      ['warn', 'A_WARN'],
      ['error', 'A_ERROR'],
    ],
  );
});
