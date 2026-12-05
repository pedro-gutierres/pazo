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

test('Conta preserva o e-mail em edição após erro, permite tentar novamente e respeita o portal de equipe', async () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const saved: string[] = [];
    let fail = true;
    let email = 'ana@example.com';
    const actions: AccountActions = {
      async saveEmail(next) {
        saved.push(next);
        if (fail) throw new Error('Este e-mail já está em uso.');
        email = next;
        draw();
      },
      async savePassword() {},
    };
    const draw = (canEditEmail = true) =>
      render(h(AccountScreen, { email, canEditEmail, actions }), container);
    draw();
    const button = document.getElementById('accountEmailEdit')!;
    const field = document.getElementById('accountEmail') as unknown as HTMLInputElement;
    await settle(() => button.click());
    assert.equal(document.activeElement?.id, 'accountEmail');
    field.value = 'outra@example.com';
    await settle(() =>
      field.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event),
    );
    await settle(() => button.click());
    assert.deepEqual(saved, ['outra@example.com']);
    assert.match(container.textContent!, /Este e-mail já está em uso/);
    assert.equal(field.disabled, false);
    assert.equal(field.value, 'outra@example.com');
    fail = false;
    await settle(() => button.click());
    assert.equal(button.textContent, 'Editar');
    assert.equal(field.disabled, true);
    assert.equal(field.value, 'outra@example.com');
    draw(false);
    assert.equal(button.hidden, true);
  } finally {
    cleanup();
  }
});

test('Conta mantém a troca de senha aberta quando a confirmação diverge e apaga os campos após salvar', async () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const saved: string[][] = [];
    const actions: AccountActions = {
      async saveEmail() {},
      async savePassword(current, next) {
        saved.push([current, next]);
      },
    };
    render(h(AccountScreen, { email: 'ana@example.com', canEditEmail: true, actions }), container);
    const toggle = document.getElementById('togglePasswordFields')!;
    await settle(() => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement?.id, 'spCurrentPassword');
    const field = (id: string) => document.getElementById(id) as unknown as HTMLInputElement;
    field('spCurrentPassword').value = 'anterior-123';
    field('spNewPassword').value = 'proxima-123';
    field('spConfirmPassword').value = 'outra-123';
    const submit = () =>
      document
        .getElementById('ownPasswordForm')!
        .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(submit);
    assert.equal(saved.length, 0);
    assert.equal(document.activeElement?.id, 'spConfirmPassword');
    assert.equal(field('spConfirmPassword').getAttribute('aria-invalid'), 'true');
    field('spConfirmPassword').value = 'proxima-123';
    await settle(() =>
      field('spConfirmPassword').dispatchEvent(
        new window.Event('input', { bubbles: true }) as unknown as Event,
      ),
    );
    await settle(submit);
    assert.deepEqual(saved, [['anterior-123', 'proxima-123']]);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(field('spCurrentPassword').value, '');
    assert.equal(field('spNewPassword').value, '');
    assert.equal(field('spConfirmPassword').value, '');
  } finally {
    cleanup();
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
