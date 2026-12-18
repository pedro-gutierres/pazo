import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { type AccountActions, AccountScreen } from '../../src/client/business/account-screen';
import { AgendaReadiness, NewAppointmentButton } from '../../src/client/business/agenda-readiness';
import { preactDom } from '../helpers/preact-dom';

/** Roda o gesto dentro de `act` e espera as promessas que ele disparou, como a gravação. */
const settle = (gesture: () => unknown) =>
  act(async () => {
    gesture();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function accountScreen(overrides: Partial<AccountActions> = {}) {
  const dom = preactDom();
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const actions: AccountActions = {
    saveName: record('name'),
    sendEmailCode: record('code'),
    confirmEmail: record('email'),
    savePassword: record('password'),
    logoutEverywhere: () => void calls.push(['logout']),
    ...overrides,
  };
  const draw = (ownAccount = true, name = 'Ana') =>
    render(
      h(AccountScreen, {
        name,
        email: 'ana@example.com',
        since: 'dezembro de 2026',
        ownAccount,
        actions,
      }),
      dom.container,
    );
  draw();
  const field = (id: string) =>
    dom.document.getElementById(id) as unknown as HTMLInputElement | null;
  return {
    ...dom,
    calls,
    draw,
    field,
    click: (id: string) => settle(() => field(id)!.click()),
    type: (id: string, value: string) =>
      settle(() => {
        field(id)!.value = value;
        field(id)!.dispatchEvent(
          new dom.window.Event('input', { bubbles: true }) as unknown as Event,
        );
      }),
    submit: (id: string) =>
      settle(() =>
        field(id)!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
        ),
      ),
  };
}

test('Meus dados mostra tudo numa lista e abre uma linha por vez', async () => {
  const screen = accountScreen();
  try {
    assert.match(screen.container.textContent!, /No Pazo desde dezembro de 2026/);
    assert.equal(screen.document.querySelector('input'), null, 'fechada, só mostra os dados');
    await screen.click('accountNameEdit');
    assert.equal(screen.document.activeElement?.id, 'accountName');
    await screen.click('togglePasswordFields');
    assert.equal(screen.field('accountName'), null);
    assert.equal(screen.document.activeElement?.id, 'spCurrentPassword');
    await screen.click('togglePasswordFields');
    assert.equal(screen.field('ownPasswordForm'), null);
    await screen.click('accountLogoutEverywhere');
    assert.deepEqual(screen.calls, [['logout']]);
    assert.equal(screen.field('accountDelete')!.getAttribute('href'), '/exclusao-de-dados');
    await settle(() => screen.draw(false));
    assert.equal(screen.field('accountEmailEdit'), null, 'no endereço da equipe, só mostra');
    assert.equal(screen.field('accountDelete'), null);
  } finally {
    screen.cleanup();
  }
});

test('Meus dados salva o nome e recusa nome curto', async () => {
  const screen = accountScreen();
  try {
    await screen.click('accountNameEdit');
    await screen.type('accountName', 'A');
    await screen.submit('accountNameForm');
    assert.deepEqual(screen.calls, []);
    assert.match(screen.container.textContent!, /2 a 80 letras/);
    await screen.type('accountName', 'Ana Souza');
    await screen.submit('accountNameForm');
    assert.deepEqual(screen.calls, [['name', 'Ana Souza']]);
    assert.equal(screen.field('accountNameForm'), null);
  } finally {
    screen.cleanup();
  }
});

test('Trocar o e-mail pede senha e código, e a recusa mantém o que foi digitado', async () => {
  let refuse = true;
  const screen = accountScreen({
    async confirmEmail(email, code) {
      screen.calls.push(['email', email, code]);
      if (refuse) throw new Error('Código inválido.');
    },
  });
  try {
    await screen.click('accountEmailEdit');
    assert.equal(screen.document.activeElement?.id, 'accountEmail');
    await screen.type('accountEmail', 'nova@example.com');
    await screen.submit('accountEmailForm');
    assert.deepEqual(screen.calls, [], 'sem a senha, nada é enviado');
    await screen.type('accountEmailPassword', 'senha-123');
    await screen.submit('accountEmailForm');
    assert.deepEqual(screen.calls, [['code', 'nova@example.com', 'senha-123']]);
    assert.match(screen.container.textContent!, /Código enviado para nova@example.com/);
    assert.equal(screen.document.activeElement?.id, 'accountEmailCode');

    await screen.click('accountEmailBack');
    assert.equal(screen.field('accountEmail')!.value, 'nova@example.com');
    await screen.submit('accountEmailForm');
    await screen.click('accountEmailResend');
    assert.equal(screen.calls.length, 3);

    await screen.type('accountEmailCode', '123456');
    await screen.submit('accountEmailCodeForm');
    assert.match(screen.container.textContent!, /Código inválido/);
    assert.equal(screen.field('accountEmailCode')!.value, '123456');
    refuse = false;
    await screen.submit('accountEmailCodeForm');
    assert.deepEqual(screen.calls.at(-1), ['email', 'nova@example.com', '123456']);
    assert.equal(screen.field('accountEmailCodeForm'), null);
  } finally {
    screen.cleanup();
  }
});

test('Trocar a senha fica aberta quando a confirmação diverge e fecha após salvar', async () => {
  const screen = accountScreen();
  try {
    await screen.click('togglePasswordFields');
    await screen.type('spCurrentPassword', 'anterior-123');
    await screen.type('spNewPassword', 'curta');
    await screen.type('spConfirmPassword', 'curta');
    await screen.submit('ownPasswordForm');
    assert.match(screen.container.textContent!, /pelo menos 8 caracteres/);
    await screen.type('spNewPassword', 'proxima-123');
    await screen.type('spConfirmPassword', 'outra-123');
    await screen.submit('ownPasswordForm');
    assert.deepEqual(screen.calls, []);
    assert.equal(screen.document.activeElement?.id, 'spConfirmPassword');
    assert.equal(screen.field('spConfirmPassword')!.getAttribute('aria-invalid'), 'true');
    await screen.type('spConfirmPassword', 'proxima-123');
    await screen.submit('ownPasswordForm');
    assert.deepEqual(screen.calls, [['password', 'anterior-123', 'proxima-123']]);
    await screen.click('togglePasswordFields');
    assert.equal(screen.field('spCurrentPassword')!.value, '');
  } finally {
    screen.cleanup();
  }
});

test('Agenda mostra as pendências a quem pode corrigi-las e distingue o bloqueio do módulo', () => {
  const { document, container, cleanup } = preactDom();
  try {
    let configured = 0;
    let opened = 0;
    const draw = (missing: string[], canManage: boolean, enabled: boolean) =>
      render(
        h(
          'div',
          {},
          h(NewAppointmentButton, { enabled, complete: !missing.length, onOpen: () => opened++ }),
          h(AgendaReadiness, { missing, solo: true, canManage, onConfigure: () => configured++ }),
        ),
        container,
      );
    draw(['Seu nome'], true, true);
    const banner = document.getElementById('agendaCrucialLockBanner')!;
    const button = document.getElementById('btnNewAppointmentAgenda')!;
    assert.equal(banner.hidden, false);
    assert.match(banner.textContent, /Complete suas informações em Configurações/);
    assert.match(banner.textContent, /Complete em Configurações: Seu nome/);
    assert.match(button.title, /Preencha as informações/);
    document.getElementById('agendaCrucialLockBtn')!.click();
    button.click();
    assert.equal(configured, 1);
    assert.equal(opened, 1);
    draw(['Seu nome'], false, false);
    assert.equal(banner.hidden, true);
    button.click();
    assert.equal(opened, 1);
    draw([], true, true);
    assert.equal(banner.hidden, true);
    assert.equal(button.title, 'Criar agendamento');
  } finally {
    cleanup();
  }
});
