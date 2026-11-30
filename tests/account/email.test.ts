import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
  sendTransactionalEmail,
  sendSubscriptionConfirmedEmail,
} from '../../src/account/email';
import type { Env } from '../../src/shared/types';

function mockResend(
  handler: (body: any, headers: Headers) => { status?: number; data?: any; errorText?: string },
) {
  const previousFetch = globalThis.fetch;
  let calls = 0;
  let lastBody: any;
  let lastHeaders: Headers | undefined;

  globalThis.fetch = (async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://api.resend.com/emails');
    lastBody = JSON.parse(String(init?.body));
    lastHeaders = new Headers(init?.headers);

    const result = handler(lastBody, lastHeaders);
    if (result.errorText) {
      return new Response(result.errorText, { status: result.status || 400 });
    }
    return Response.json(result.data || { id: 'msg_123456' }, { status: result.status || 200 });
  }) as typeof fetch;

  return {
    restore: () => {
      globalThis.fetch = previousFetch;
    },
    getCalls: () => calls,
    getLastBody: () => lastBody,
    getLastHeaders: () => lastHeaders,
  };
}

test('sendTransactionalEmail fails closed when no Resend API key is configured', async () => {
  const env = {} as Env;
  const result = await sendTransactionalEmail(env, {
    to: 'teste@example.com',
    subject: 'Teste',
    html: '<p>Olá</p>',
  });

  assert.equal(result.success, false);
  assert.equal(result.error, 'RESEND_API_KEY_NOT_CONFIGURED');
});

test('sendVerificationEmail renders custom 6-digit code and calls Resend API', async () => {
  const env = {
    RESEND_API_KEY: 're_mock_test_key',
    EMAIL_FROM: 'Pazo <seguranca@pazo.dev>',
  } as Env;
  const mock = mockResend((body, headers) => {
    assert.equal(headers.get('authorization'), 'Bearer re_mock_test_key');
    assert.equal(headers.get('content-type'), 'application/json');
    assert.equal(body.from, 'Pazo <seguranca@pazo.dev>');
    assert.deepEqual(body.to, ['usuario@exemplo.com']);
    assert.match(body.subject, /987654/);
    assert.match(body.html, /987654/);
    assert.match(body.text, /987654/);
    return { data: { id: 'email_ok_123' } };
  });

  try {
    const result = await sendVerificationEmail(env, 'usuario@exemplo.com', '987654');
    assert.equal(result.success, true);
    assert.equal(result.id, 'email_ok_123');
    assert.equal(mock.getCalls(), 1);
  } finally {
    mock.restore();
  }
});

test('sendPasswordResetEmail renders reset button link and fallback text', async () => {
  const env = { BILLING_EMAIL_API_KEY: 're_fallback_key' } as Env; // testa fallback para a chave já existente
  const mock = mockResend((body, headers) => {
    assert.equal(headers.get('authorization'), 'Bearer re_fallback_key');
    assert.equal(body.from, 'Pazo <seguranca@pazo.dev>');
    assert.match(body.html, /https:\/\/pazo\.dev\/reset-password\?token=abc/);
    return { data: { id: 'email_reset_ok' } };
  });

  try {
    const result = await sendPasswordResetEmail(
      env,
      'usuario@exemplo.com',
      'https://pazo.dev/reset-password?token=abc',
    );
    assert.equal(result.success, true);
    assert.equal(result.id, 'email_reset_ok');
    assert.equal(mock.getCalls(), 1);
  } finally {
    mock.restore();
  }
});

test('sendPasswordResetEmail renders both 6-digit code and one-click URL when provided', async () => {
  const env = { RESEND_API_KEY: 're_key_123' } as Env;
  const mock = mockResend((body) => {
    assert.match(body.subject, /654321/);
    assert.match(body.html, /654321/);
    assert.match(body.html, /https:\/\/pazo\.dev\/login\?action=reset/);
    assert.match(body.text, /654321/);
    return { data: { id: 'email_reset_dual' } };
  });

  try {
    const result = await sendPasswordResetEmail(
      env,
      'doutor@clinica.com',
      'https://pazo.dev/login?action=reset&code=654321',
      '654321',
    );
    assert.equal(result.success, true);
    assert.equal(result.id, 'email_reset_dual');
    assert.equal(mock.getCalls(), 1);
  } finally {
    mock.restore();
  }
});

test('sendWelcomeEmail renders a multichannel greeting and dashboard login link', async () => {
  const env = { RESEND_API_KEY: 're_welcome_key' } as Env;
  const mock = mockResend((body) => {
    assert.match(body.subject, /Bem-vindo/);
    assert.match(body.html, /Dra\. Mariana/);
    assert.match(body.html, /atendimento e agendamento com IA no WhatsApp e Instagram/);
    assert.doesNotMatch(body.html, /recepção/);
    assert.match(body.html, /pazo\.dev\/login/);
    assert.match(body.text, /atendimento e agendamento com IA no WhatsApp e Instagram/);
    return { data: { id: 'welcome_123' } };
  });

  try {
    const result = await sendWelcomeEmail(env, 'mariana@clinica.com', 'Dra. Mariana');
    assert.equal(result.success, true);
    assert.equal(result.id, 'welcome_123');
  } finally {
    mock.restore();
  }
});

test('sendTransactionalEmail handles Resend HTTP error response gracefully', async () => {
  const env = { RESEND_API_KEY: 're_invalid' } as Env;
  const mock = mockResend(() => {
    return { status: 422, errorText: 'Domain not verified' };
  });

  try {
    const result = await sendTransactionalEmail(env, {
      to: 'teste@example.com',
      subject: 'Falha',
      html: '<p>Erro</p>',
    });

    assert.equal(result.success, false);
    assert.match(result.error || '', /RESEND_ERROR_422/);
  } finally {
    mock.restore();
  }
});

test('sendSubscriptionConfirmedEmail renders plan tier, cycle and benefits', async () => {
  const env = { RESEND_API_KEY: 're_subscription_key' } as Env;
  const mock = mockResend((body) => {
    assert.match(body.subject, /Assinatura confirmada: Plano Pro/);
    assert.match(body.html, /Plano Pro · Mensal/);
    assert.match(body.html, /Válido até: <strong>20\/12\/2026<\/strong>/);
    assert.match(body.html, /WhatsApp e Instagram/);
    assert.match(body.html, /Agenda inteligente/);
    assert.match(body.html, /Compreensão de texto, áudio e imagem/);
    assert.match(body.html, /Transbordo com um clique para sua equipe/);
    assert.match(body.text, /WhatsApp e Instagram/);
    assert.match(body.text, /Agenda inteligente/);
    assert.match(body.text, /compreensão de texto, áudio e imagem/);
    assert.match(body.text, /transbordo com um clique para sua equipe/);
    assert.match(body.html, /pazo\.dev\/home/);
    return { data: { id: 'sub_email_ok' } };
  });

  try {
    const result = await sendSubscriptionConfirmedEmail(env, {
      to: 'dr.carlos@clinica.com',
      name: 'Dr. Carlos',
      planName: 'Plano Pro',
      cycle: 'Mensal',
      endsAt: '20/12/2026',
    });
    assert.equal(result.success, true);
    assert.equal(result.id, 'sub_email_ok');
    assert.equal(mock.getCalls(), 1);
  } finally {
    mock.restore();
  }
});
