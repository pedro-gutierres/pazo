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
      async saveName() {},
      setDark() {},
    };
    const draw = (canEditEmail = true) =>
      render(
        h(AccountScreen, { name: 'Ana', dark: false, email, canEditEmail, actions }),
        container,
      );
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
      async saveName() {},
      setDark() {},
      async savePassword(current, next) {
        saved.push([current, next]);
      },
    };
    render(
      h(AccountScreen, {
        name: 'Ana',
        dark: false,
        email: 'ana@example.com',
        canEditEmail: true,
        actions,
      }),
      container,
    );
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

test('Meus dados salva o nome, recusa nome curto e troca a aparência', async () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const saved: unknown[] = [];
    const actions: AccountActions = {
      async saveName(name) {
        saved.push(name);
      },
      setDark: (dark) => saved.push(dark),
      async saveEmail() {},
      async savePassword() {},
    };
    render(
      h(AccountScreen, {
        name: '',
        dark: false,
        email: 'ana@example.com',
        canEditEmail: true,
        actions,
      }),
      container,
    );
    const field = document.getElementById('accountName') as unknown as HTMLInputElement;
    const save = document.getElementById('accountNameSave') as unknown as HTMLButtonElement;
    assert.equal(save.disabled, true, 'sem mudança, nada a salvar');
    const type = (value: string) =>
      settle(() => {
        field.value = value;
        field.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
      });
    const submit = () =>
      settle(() =>
        document
          .getElementById('accountNameForm')!
          .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })),
      );
    await type('A');
    await submit();
    assert.deepEqual(saved, []);
    assert.match(document.getElementById('accountNameError')!.textContent, /2 a 80 letras/);
    await type('Ana Souza');
    await submit();
    const dark = document.querySelector('#accountAppearance input[value="dark"]')!;
    await settle(() => dark.dispatchEvent(new window.Event('change', { bubbles: true })));
    assert.deepEqual(saved, ['Ana Souza', true]);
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
