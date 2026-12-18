import { teamInviteHtml } from '../../src/views/team-auth';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML } from '../../src/views/inbox';
import { REGISTER_HTML } from '../../src/views/register';
import { LOGIN_HTML } from '../../src/views/login';
import { LANDING_HTML } from '../../src/views/landing';
import { ADMIN_HTML } from '../../src/views/admin';
import { loadScripts } from '../helpers/panel-scripts';
import { fakeSystemAppearance } from '../helpers/system-appearance';
import { isVisible } from '../helpers/visibility';

test('Pages no longer publish demo credentials or imply signup starts the trial', () => {
  assert.ok(!LOGIN_HTML.includes('admin123'));
  assert.ok(!LOGIN_HTML.includes('admin@clinica.com'));
  assert.ok(!REGISTER_HTML.includes('Iniciar Teste Grátis'));
  assert.ok(LANDING_HTML.includes('Ative o WhatsApp quando estiver tudo pronto'));
  assert.ok(!INBOX_HTML.includes('type="datetime-local"'));
  for (const section of ['como-funciona', 'recursos', 'planos', 'duvidas']) {
    assert.ok(LANDING_HTML.includes('id="' + section + '"'));
    assert.ok(LANDING_HTML.includes('href="#' + section + '"'));
  }
  assert.ok(LANDING_HTML.includes('R$ 1.970 por ano'));
  assert.ok(LANDING_HTML.includes('R$ 4.970 por ano'));
  assert.ok(LANDING_HTML.includes('Plano Free'));
  assert.ok(LANDING_HTML.includes('R$ 197/mês'));
  assert.ok(LANDING_HTML.includes('R$ 497/mês'));
  assert.ok(LANDING_HTML.includes('href="/register"'));
  assert.ok(LANDING_HTML.includes('Todas as contas incluem suporte e simulação de atendimento.'));
  assert.ok(LANDING_HTML.includes('Planos por quantidade de negócios'));
  assert.ok(
    LANDING_HTML.includes(
      'O plano Free oferece <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp e Instagram.',
    ),
  );
  assert.ok(LANDING_HTML.includes('Crie um negócio gratuitamente'));
  assert.ok(!LANDING_HTML.includes('importar os horários ocupados como bloqueios via CSV'));
  for (const page of [LANDING_HTML, REGISTER_HTML, INBOX_HTML])
    assert.doesNotMatch(page, /30 (mensagens|respostas)|Test Drive|Simulador da IA/i);
  assert.ok(LANDING_HTML.includes('até 50 respostas automáticas com IA por mês'));
});

test('Admin mostra as métricas das DLQs e mantém as ocorrências como texto', async () => {
  const window = await dom(ADMIN_HTML, []);
  try {
    const requests: string[] = [];
    window.fetch = async (input) => {
      requests.push(String(input));
      return new window.Response(
        JSON.stringify({
          tenants: [],
          stats: { dlq_24h: 2, dlq_7d: 7 },
          dead_letters: [
            {
              queue_name: 'pz-inbox-dlq',
              channel: 'instagram',
              job_kind: 'reply',
              created_at: Date.UTC(2026, 10, 28, 22),
            },
          ],
        }),
      );
    };
    loadScripts(window, ['admin']);
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await window.happyDOM.whenAsyncComplete();

    assert.deepEqual(requests, ['/api/admin/overview']);
    assert.match(window.document.getElementById('stats')?.textContent ?? '', /24 h: 2/);
    assert.match(window.document.getElementById('stats')?.textContent ?? '', /7 dias: 7/);
    const occurrence = window.document.querySelector('#adminDeadLetters li');
    assert.match(
      occurrence?.textContent ?? '',
      /19:00 · Instagram · Resposta automática · pz-inbox-dlq/,
    );
    assert.equal(occurrence?.children.length, 0);
  } finally {
    await window.happyDOM.close();
  }
});

test('Registration sends a code, verifies email, then creates an empty account', async () => {
  const window = await dom(REGISTER_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    const field = (id: string) => window.document.getElementById(id) as any;
    const calls: { url: string; body: any }[] = [];
    window.fetch = (async (url: string, options: any) => {
      const body = JSON.parse(options.body);
      calls.push({ url, body });
      if (url.endsWith('/code'))
        return new window.Response(JSON.stringify({ success: true }), { status: 200 });
      if (url.endsWith('/verify'))
        return new window.Response(
          JSON.stringify({ success: true, verificationToken: 'verified-token' }),
          { status: 200 },
        );
      return new window.Response(JSON.stringify({ success: true, redirect: '/u_test/negocios' }), {
        status: 201,
      });
    }) as any;
    field('email').value = 'invalido';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls.length, 0);
    field('email').value = 'mariana@example.test';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls[0].url, '/api/auth/register/code');
    assert.equal(field('quizStepLabel').textContent, 'Etapa 2 de 3');
    field('verificationCode').value = '123456';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls[1].url, '/api/auth/register/verify');
    assert.equal(field('quizStepLabel').textContent, 'Etapa 3 de 3');
    field('password').value = 'curta';
    window.document
      .getElementById('registerQuiz')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls.length, 2);
    field('password').value = 'senha-segura';
    window.document
      .getElementById('registerQuiz')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls[2].url, '/api/auth/register');
    assert.deepEqual(Object.keys(calls[2].body).sort(), ['email', 'password', 'verificationToken']);
    assert.equal(window.location.pathname, '/u_test/negocios');
    assert.ok(!REGISTER_HTML.includes('businessKind'));
    assert.ok(!REGISTER_HTML.includes('adminName'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Login reports invalid credentials and restores its submit button', async () => {
  const window = await dom(LOGIN_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    (window.document.getElementById('email') as any).value = 'pessoa@example.test';
    (window.document.getElementById('password') as any).value = 'senha-de-teste';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/login');
      assert.equal(JSON.parse(options.body).email, 'pessoa@example.test');
      return new window.Response(JSON.stringify({ error: 'Credenciais inválidas.' }), {
        status: 401,
      });
    }) as any;
    window.document
      .getElementById('loginForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(
      window.document.getElementById('errorMessage')!.textContent,
      'Credenciais inválidas.',
    );
    assert.equal((window.document.getElementById('submitBtn') as any).disabled, false);
    window.document.getElementById('togglePassword')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal((window.document.getElementById('password') as any).type, 'text');
  } finally {
    await window.happyDOM.close();
  }
});

test('Quem só trabalha em equipes ganha um botão por equipe depois da senha certa', async () => {
  const window = await dom(LOGIN_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    (window.document.getElementById('email') as any).value = 'pessoa@example.test';
    (window.document.getElementById('password') as any).value = 'senha-de-teste';
    assert.equal(window.document.getElementById('teamEntries'), null);
    window.fetch = (async () =>
      new window.Response(
        JSON.stringify({
          error: 'Você entra pelo endereço da sua equipe.',
          code: 'TEAM_ONLY_ACCOUNT',
          teams: [
            { name: 'Studio Bela', url: 'https://studio-bela.pazo.dev/login' },
            { name: 'Ateliê Sol', url: 'https://atelie-sol.pazo.dev/login' },
          ],
        }),
        { status: 403 },
      )) as any;
    window.document
      .getElementById('loginForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(
      [...window.document.querySelectorAll('#teamEntries a')].map((link) => [
        link.textContent,
        link.getAttribute('href'),
      ]),
      [
        ['Entrar em Studio Bela', 'https://studio-bela.pazo.dev/login'],
        ['Entrar em Ateliê Sol', 'https://atelie-sol.pazo.dev/login'],
      ],
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Login page supports forgot password and reset password transitions and validation', async () => {
  const window = await dom(LOGIN_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    // Initial state: loginForm visible, forgotForm hidden, resetForm hidden
    assert.equal(isVisible(window.document.getElementById('loginForm')), true);
    assert.equal(isVisible(window.document.getElementById('forgotForm')), false);
    assert.equal(isVisible(window.document.getElementById('resetForm')), false);

    // Click "Esqueci minha senha"
    window.document.getElementById('forgotPasswordBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(isVisible(window.document.getElementById('loginForm')), false);
    assert.equal(isVisible(window.document.getElementById('forgotForm')), true);
    assert.equal(window.document.getElementById('authTitle')!.textContent, 'Recuperar senha');

    // Request code
    (window.document.getElementById('forgotEmail') as any).value = 'doutor@exemplo.com';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/forgot-password');
      assert.equal(JSON.parse(options.body).email, 'doutor@exemplo.com');
      return new window.Response(JSON.stringify({ success: true }), { status: 200 });
    }) as any;

    window.document
      .getElementById('forgotForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(isVisible(window.document.getElementById('resetForm')), true);
    assert.equal((window.document.getElementById('resetEmail') as any).value, 'doutor@exemplo.com');
    assert.equal(isVisible(window.document.getElementById('successAlert')), true);

    // Mismatch passwords validation
    (window.document.getElementById('resetCode') as any).value = '123456';
    (window.document.getElementById('newPassword') as any).value = 'nova-senha-123';
    (window.document.getElementById('confirmNewPassword') as any).value = 'senha-diferente';
    window.document
      .getElementById('resetForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    const mismatch = window.document.getElementById('confirmNewPassword')!;
    assert.equal(
      window.document.getElementById(mismatch.getAttribute('aria-describedby')!)?.textContent,
      'As senhas digitadas não coincidem.',
    );

    // Successful reset
    (window.document.getElementById('confirmNewPassword') as any).value = 'nova-senha-123';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/reset-password');
      const body = JSON.parse(options.body);
      assert.equal(body.email, 'doutor@exemplo.com');
      assert.equal(body.code, '123456');
      assert.equal(body.newPassword, 'nova-senha-123');
      return new window.Response(JSON.stringify({ success: true }), { status: 200 });
    }) as any;

    window.document
      .getElementById('resetForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(isVisible(window.document.getElementById('loginForm')), true);
    assert.equal((window.document.getElementById('email') as any).value, 'doutor@exemplo.com');
    assert.equal(isVisible(window.document.getElementById('successAlert')), true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Portal mostra o convite, confirma a senha atual e mantém o vínculo com a equipe', async () => {
  const team = {
    id: 'time',
    slug: 'time',
    name: 'Equipe Teste',
    owner_user_id: 1,
    created_at: '',
    updated_at: '',
  };
  const window = await dom(teamInviteHtml(team, 'convite-teste'), []);
  try {
    let accepted: unknown;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/team/invite/convite-teste') {
        return window.Response.json({
          valid: true,
          hasExistingAccount: true,
          inviterName: 'Ana',
          invite: {
            name: '',
            email: 'membro@example.test',
            role: 'viewer',
            purpose: 'para acompanhar Studio Bela',
            workspaces: [],
          },
        });
      }
      assert.equal(path, '/api/team/invite/convite-teste/accept');
      assert.equal(new window.Headers(init?.headers).get('X-Requested-With'), 'Pazo');
      accepted = JSON.parse(String(init?.body));
      return window.Response.json({ error: 'Senha incorreta.' }, { status: 401 });
    }) as any;
    loadScripts(window, ['ui', 'auth-pages']);
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    assert.equal(doc.getElementById('inviteTitle')!.textContent, 'Convite para Equipe Teste');
    assert.match(
      doc.getElementById('inviteSummaryBox')!.textContent!,
      /Ana convidou você para acompanhar Studio Bela\./,
    );
    assert.equal(isVisible(doc.getElementById('inviteNameWrap')), false);
    const password = doc.querySelector<HTMLInputElement>('#invitePassword')!;
    password.value = 'senha-de-teste';
    doc
      .querySelector<HTMLFormElement>('#inviteAcceptForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(accepted, { password: 'senha-de-teste' });
    assert.equal(doc.getElementById('inviteErrorMsg')!.textContent, 'Senha incorreta.');
  } finally {
    await window.happyDOM.close();
  }
});

test('Returning to email requires a new code before setting a password', async () => {
  const window = await dom(REGISTER_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    window.fetch = (async (url: string) =>
      new window.Response(
        JSON.stringify(
          url.endsWith('/verify')
            ? { success: true, verificationToken: 'token' }
            : { success: true },
        ),
        { status: 200 },
      )) as any;
    const field = (id: string) => window.document.getElementById(id) as any;
    field('email').value = 'pessoa@example.test';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    field('verificationCode').value = '123456';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    window.document.getElementById('quizBackBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('quizStepLabel').textContent, 'Etapa 2 de 3');
    window.document.getElementById('quizBackBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('quizStepLabel').textContent, 'Etapa 1 de 3');
    assert.equal(field('email').value, 'pessoa@example.test');
  } finally {
    await window.happyDOM.close();
  }
});

test('Landing alterna prévia entre WhatsApp e Instagram', async () => {
  const window = await dom(LANDING_HTML, ['public/js/theme-init.js', 'public/js/landing.js']);
  try {
    const doc = window.document;
    const stage = doc.getElementById('heroStage')!;
    assert.equal(stage.getAttribute('data-channel-theme'), 'whatsapp');
    assert.equal(doc.getElementById('previewPanelWhatsapp')!.hidden, false);
    assert.equal(doc.getElementById('previewPanelInstagram')!.hidden, true);

    doc.getElementById('previewTabInstagram')!.click();
    assert.equal(stage.getAttribute('data-channel-theme'), 'instagram');
    assert.equal(doc.getElementById('previewPanelWhatsapp')!.hidden, true);
    assert.equal(doc.getElementById('previewPanelInstagram')!.hidden, false);
  } finally {
    await window.happyDOM.close();
  }
});

test('Páginas públicas seguem o claro ou escuro do aparelho, sem botão de tema', async () => {
  for (const html of [LANDING_HTML, LOGIN_HTML]) {
    const window = await dom(html, []);
    try {
      const system = fakeSystemAppearance(window, true);
      // A escolha do painel não muda as páginas públicas.
      window.localStorage.setItem('pazo_appearance', 'light');
      loadScripts(window, ['theme-init']);
      const root = window.document.documentElement;
      assert.equal(root.classList.contains('dark'), true);
      system.change(false);
      assert.equal(root.classList.contains('dark'), false);
      assert.doesNotMatch(window.document.body.innerHTML, /tema claro|tema escuro/i);
    } finally {
      await window.happyDOM.close();
    }
  }
});
