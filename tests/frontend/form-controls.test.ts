import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dom, trigger } from '../helpers/panel-dom';
import { panelModule } from '../helpers/panel-scripts';

test('Os fluxos do Pazo não usam pop-ups nativos de confirmação, alerta ou validação', () => {
  const forbidden = /(?:^|[^\w.$])(?:window\.)?(?:confirm|alert|prompt)\s*\(|\breportValidity\s*\(/;
  for (const directory of ['src/client', 'src/views', 'src/routes']) {
    for (const file of fs
      .readdirSync(directory, { recursive: true })
      .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))) {
      const path = directory + '/' + file;
      assert.doesNotMatch(fs.readFileSync(path, 'utf8'), forbidden, path);
    }
  }
});

test('Desativa preenchimento automático em formulários e campos avulsos ou inseridos depois', async () => {
  const window = await dom(`<form autocomplete="on">
    <input id="email" type="email" autocomplete="email">
    <input id="password" type="password" autocomplete="current-password">
  </form><input id="search" type="search"><input id="day" type="date">`);
  try {
    const { document } = window;
    assert.equal(document.querySelector('form')!.getAttribute('autocomplete'), 'off');
    for (const id of ['email', 'password', 'search', 'day'])
      assert.equal(document.getElementById(id)!.getAttribute('autocomplete'), 'off');
    const field = document.createElement('textarea');
    document.querySelector('form')!.append(field);
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field.getAttribute('autocomplete'), 'off');
  } finally {
    await window.happyDOM.close();
  }
});

test('Valida somente campos ativos e associa cada aviso ao controle visível', async () => {
  const window = await dom(`<form id="sample">
    <div><label for="email">E-mail</label><input id="email" type="email" required aria-describedby="emailHint"><small id="emailHint">Use o e-mail de acesso.</small></div>
    <label class="pz-field">Data<input id="day" type="date" required></label>
    <fieldset data-pazo-field-group><legend>Objetivo</legend>
      <label><input id="goal" name="goal" type="radio" value="a" required>Opção A</label>
      <label><input name="goal" type="radio" value="b" required>Opção B</label>
    </fieldset>
    <div hidden><input id="future" required></div>
    <button type="submit">Salvar</button>
  </form>`);
  try {
    const { document } = window;
    const form = document.getElementById('sample') as any;
    const email = document.getElementById('email') as any;
    const day = document.getElementById('day') as any;
    const dateTrigger = trigger(window, 'day');
    let validSubmissions = 0;
    form.addEventListener('submit', (event: Event) => {
      event.preventDefault();
      validSubmissions++;
    });
    email.value = 'inválido';
    const edit = (input: any) => input.dispatchEvent(new window.Event('input', { bubbles: true }));
    edit(email);
    assert.equal(document.querySelector('.pz-field-error'), null);
    assert.equal(form.noValidate, true);
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(validSubmissions, 0);
    assert.equal(document.activeElement, email);
    assert.deepEqual(
      [...form.querySelectorAll('.pz-field-error')].map((node) => node.textContent),
      ['Informe um e-mail válido.', 'Selecione uma data.', 'Selecione uma opção.'],
    );
    assert.equal(dateTrigger.getAttribute('aria-invalid'), 'true');
    assert.equal(
      dateTrigger.parentElement.nextElementSibling.id,
      dateTrigger.getAttribute('aria-describedby'),
    );
    assert.equal(email.nextElementSibling.textContent, 'Informe um e-mail válido.');
    assert.ok(email.getAttribute('aria-describedby').split(' ').includes('emailHint'));
    assert.equal(document.getElementById('future')!.hasAttribute('aria-invalid'), false);
    email.value = 'pessoa@example.test';
    edit(email);
    assert.equal(email.getAttribute('aria-describedby'), 'emailHint');
    assert.equal(email.hasAttribute('aria-invalid'), false);
    day.value = '2030-02-01';
    edit(day);
    const goal = document.getElementById('goal') as any;
    goal.checked = true;
    edit(goal);
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(validSubmissions, 1);
    assert.equal(form.querySelector('.pz-field-error'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('A confirmação do Pazo cancela sem executar e protege a ação durante o envio', async () => {
  const window = await dom('<button id="action">Excluir</button>');
  try {
    const { document } = window;
    const opener = document.getElementById('action')!;
    opener.focus();
    const options = { title: 'Excluir item?', action: 'Excluir', danger: true, opener };
    let requests = 0;
    let release: () => void;
    const request = new Promise<void>((resolve) => {
      release = resolve;
    });
    const send = async () => {
      requests++;
      await request;
    };
    const cancel = panelModule(window, 'ui/confirmation-ui').runConfirmedAction(options, send);
    const dialog = document.getElementById('pazoConfirmDialog')!;
    assert.equal(document.activeElement?.textContent, 'Cancelar');
    dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }));
    await cancel;
    await window.happyDOM.whenAsyncComplete();
    assert.equal(requests, 0);
    assert.equal(document.activeElement, opener);
    const confirm = panelModule(window, 'ui/confirmation-ui').runConfirmedAction(options, send);
    dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await panelModule(window, 'ui/confirmation-ui').runConfirmedAction(options, send);
    assert.equal(requests, 1);
    release();
    await confirm;
  } finally {
    await window.happyDOM.close();
  }
});

test('Dropdown changes the native value and emits the existing change event once', async () => {
  const window = await dom(
    '<label for="choice">Profissional</label><select id="choice"><option value="a">Ana</option><option value="b">Bia</option><option value="c" disabled>Indisponível</option></select>',
  );
  try {
    let changes = 0;
    const select = window.document.getElementById('choice') as any;
    select.addEventListener('change', () => changes++);
    trigger(window, 'choice').click();
    const items = window.document.querySelectorAll('.pz-option') as any;
    assert.equal(items.length, 3);
    assert.equal(items[2].disabled, true);
    items[1].click();
    assert.equal(select.value, 'b');
    assert.equal(changes, 1);
    assert.equal(trigger(window, 'choice').textContent, 'Bia');
    assert.equal(window.document.querySelector('.pz-popover'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Dynamic dropdowns reflect loaded options, programmatic selection and disabled state', async () => {
  const window = await dom('<label for="choice">Profissional</label><select id="choice"></select>');
  try {
    const select = window.document.getElementById('choice') as any;
    select.innerHTML = '<option value="a">Ana</option><option value="b">Bia</option>';
    select.value = 'b';
    select.disabled = true;
    await window.happyDOM.whenAsyncComplete();
    assert.equal(trigger(window, 'choice').textContent, 'Bia');
    assert.equal(trigger(window, 'choice').disabled, true);
    assert.equal(window.document.querySelectorAll('[data-for=choice]').length, 1);
    select.disabled = false;
    panelModule(window, 'ui/ui').refresh();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(trigger(window, 'choice').disabled, false);
  } finally {
    await window.happyDOM.close();
  }
});

test('Long option lists can be searched without changing the saved value', async () => {
  const window = await dom(
    '<select id="choice">' +
      Array.from(
        { length: 10 },
        (_, index) => `<option value="${index}">Serviço ${index}</option>`,
      ).join('') +
      '</select>',
  );
  try {
    trigger(window, 'choice').click();
    const search = window.document.querySelector('.pz-popover-search') as any;
    search.value = 'servico 8';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(window.document.querySelectorAll('.pz-option').length, 1);
    assert.equal((window.document.getElementById('choice') as any).value, '0');
    (window.document.querySelector('.pz-option') as any).click();
    assert.equal((window.document.getElementById('choice') as any).value, '8');
  } finally {
    await window.happyDOM.close();
  }
});

test('Escape closes the selector and restores focus; required input focuses its visible control', async () => {
  const window = await dom(
    '<form><label for="choice">Área</label><select id="choice" required><option value="">Selecione</option><option value="a">Odontologia</option></select></form>',
  );
  try {
    trigger(window, 'choice').click();
    window.document.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(window.document.querySelector('.pz-popover'), null);
    assert.equal(window.document.activeElement, trigger(window, 'choice'));
    (window.document.getElementById('choice') as any).dispatchEvent(
      new window.Event('invalid', { cancelable: true }),
    );
    assert.equal(trigger(window, 'choice').getAttribute('aria-invalid'), 'true');
  } finally {
    await window.happyDOM.close();
  }
});

test('Calendar preserves ISO dates and supports leap days and limits', async () => {
  const window = await dom(
    '<label for="day">Dia</label><input id="day" type="date" value="2032-02-10" min="2032-02-05" max="2032-02-29">',
  );
  try {
    trigger(window, 'day').click();
    assert.equal((window.document.querySelector('[data-date="2032-02-04"]') as any).disabled, true);
    (window.document.querySelector('[data-date="2032-02-29"]') as any).click();
    assert.equal((window.document.getElementById('day') as any).value, '2032-02-29');
    assert.ok(trigger(window, 'day').textContent.includes('29'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Keyboard navigation crosses calendar months correctly', async () => {
  const window = await dom('<input id="day" type="date" value="2030-01-31">');
  try {
    trigger(window, 'day').click();
    const day = window.document.querySelector('[data-date="2030-01-31"]') as any;
    day.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal((window.document.activeElement as any).dataset.date, '2030-02-01');
    (window.document.activeElement as any).click();
    assert.equal((window.document.getElementById('day') as any).value, '2030-02-01');
  } finally {
    await window.happyDOM.close();
  }
});

test('Time picker accepts exact minutes without rounding and rejects invalid hours', async () => {
  const window = await dom(
    '<label for="hour">Das</label><input id="hour" type="time" value="09:07" required>',
  );
  try {
    trigger(window, 'hour').click();
    const exact = window.document.querySelector('.pz-time-exact') as any;
    exact.value = '25:00';
    const apply = [...window.document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Usar horário',
    ) as any;
    apply.click();
    assert.equal((window.document.getElementById('hour') as any).value, '09:07');
    assert.ok(window.document.querySelector('.pz-error')!.textContent);
    exact.value = '14:37';
    apply.click();
    assert.equal((window.document.getElementById('hour') as any).value, '14:37');
  } finally {
    await window.happyDOM.close();
  }
});
