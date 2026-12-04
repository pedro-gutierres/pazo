import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  Avatar,
  Badge,
  Button,
  ChatAudio,
  EmptyState,
  InstagramIcon,
  PazoLogo,
  SelectField,
  Switch,
  TextField,
  WhatsAppIcon,
  initials,
  mountScreen,
} from '../../src/client/components';
import { preactDom } from '../helpers/preact-dom';

function renderInto(vnode: ReturnType<typeof h>) {
  const dom = preactDom();
  render(vnode, dom.container);
  return dom;
}

test('Botão é do tipo button por padrão e a variante principal usa o ultramar', () => {
  const dom = renderInto(h(Button, { variant: 'primary' }, 'Salvar regra'));
  try {
    const button = dom.container.querySelector('button')!;
    assert.equal(button.getAttribute('type'), 'button');
    assert.equal(button.textContent, 'Salvar regra');
    assert.match(button.className, /bg-pz-primary/);
  } finally {
    dom.cleanup();
  }
});

test('Etiqueta de estado mostra o losango só como enfeite', () => {
  const dom = renderInto(h(Badge, { tone: 'ai', marker: true }, 'IA respondendo'));
  try {
    const badge = dom.container.firstElementChild!;
    assert.equal(badge.textContent, 'IA respondendo');
    const diamond = badge.querySelector('[aria-hidden="true"]')!;
    assert.match(diamond.className, /rotate-45/);
  } finally {
    dom.cleanup();
  }
});

test('Avatar em losango mostra as iniciais e anuncia o nome completo', () => {
  assert.equal(initials('Mariana Souza'), 'MS');
  assert.equal(initials('  joão  '), 'JO');
  assert.equal(initials('Ana Paula de Souza'), 'AS');
  assert.equal(initials(''), '?');
  const dom = renderInto(h(Avatar, { name: 'Mariana Souza', tone: 'whatsapp' }));
  try {
    const avatar = dom.container.querySelector('[role="img"]')!;
    assert.equal(avatar.getAttribute('aria-label'), 'Mariana Souza');
    assert.equal(avatar.textContent, 'MS');
    assert.match(avatar.className, /rotate-45/);
  } finally {
    dom.cleanup();
  }
});

test('Campo liga rótulo, dica e erro ao input e repassa o texto digitado', () => {
  const typed: string[] = [];
  const dom = renderInto(
    h(TextField, {
      id: 'handoffPhone',
      label: 'Telefone de transferência',
      hint: 'Com DDD.',
      error: 'Informe o número com DDD.',
      onInput: (value: string) => typed.push(value),
    }),
  );
  try {
    const input = dom.container.querySelector('input')!;
    assert.equal(dom.container.querySelector('label')!.getAttribute('for'), 'handoffPhone');
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(input.getAttribute('aria-describedby'), 'handoffPhone-hint handoffPhone-error');
    input.value = '11 95555';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }) as unknown as Event);
    assert.deepEqual(typed, ['11 95555']);
  } finally {
    dom.cleanup();
  }
});

test('Chave anuncia o estado e devolve o valor invertido ao clicar', () => {
  const changes: boolean[] = [];
  const dom = renderInto(
    h(Switch, {
      checked: false,
      label: 'Regra ativa',
      onChange: (value: boolean) => changes.push(value),
    }),
  );
  try {
    const toggle = dom.container.querySelector('[role="switch"]') as HTMLButtonElement;
    assert.equal(toggle.getAttribute('aria-checked'), 'false');
    assert.equal(toggle.getAttribute('aria-label'), 'Regra ativa');
    toggle.click();
    assert.deepEqual(changes, [true]);
  } finally {
    dom.cleanup();
  }
});

test('Tela vazia mostra título, explicação e ação', () => {
  const dom = renderInto(
    h(
      EmptyState,
      {
        title: 'Seu catálogo está vazio',
        action: h(Button, { variant: 'primary' }, 'Adicionar serviço'),
      },
      'Cadastre o que a IA pode oferecer.',
    ),
  );
  try {
    assert.equal(dom.container.querySelector('strong')!.textContent, 'Seu catálogo está vazio');
    assert.equal(
      dom.container.querySelector('p')!.textContent,
      'Cadastre o que a IA pode oferecer.',
    );
    assert.equal(dom.container.querySelector('button')!.textContent, 'Adicionar serviço');
  } finally {
    dom.cleanup();
  }
});

test('Ícones de marca são decorativos sem rótulo e anunciados com rótulo', () => {
  const dom = renderInto(
    h('div', null, h(PazoLogo, {}), h(WhatsAppIcon, {}), h(InstagramIcon, { label: 'Instagram' })),
  );
  try {
    const [logo, whatsapp, instagram] = Array.from(dom.container.querySelectorAll('svg'));
    assert.equal(logo.getAttribute('aria-label'), 'Pazo');
    assert.equal(whatsapp.getAttribute('aria-hidden'), 'true');
    assert.equal(instagram.getAttribute('aria-label'), 'Instagram');
    assert.equal(instagram.getAttribute('fill'), 'currentColor');
  } finally {
    dom.cleanup();
  }
});

test('Tela montada no painel pode ser desmontada sem deixar restos', () => {
  const dom = preactDom();
  try {
    const unmount = mountScreen(dom.container, h('p', null, 'Regras'));
    assert.equal(dom.container.textContent, 'Regras');
    assert.ok(dom.container.classList.contains('font-pz'));
    unmount();
    assert.equal(dom.container.textContent, '');
  } finally {
    dom.cleanup();
  }
});

test('Tela montada substitui o texto de carregamento que veio do servidor', () => {
  const dom = preactDom();
  try {
    dom.container.innerHTML = '<p>Carregando horários…</p>';
    mountScreen(dom.container, h('div', null, 'Nenhum agendamento neste dia.'));
    assert.equal(dom.container.textContent, 'Nenhum agendamento neste dia.');
    mountScreen(dom.container, h('div', null, 'Dois agendamentos'));
    assert.equal(dom.container.textContent, 'Dois agendamentos');
  } finally {
    dom.cleanup();
  }
});

test('Rótulo do seletor foca o botão ao clicar ou teclar e áudio traz faixa de legenda', () => {
  const dom = preactDom();
  try {
    render(
      h(
        'div',
        null,
        h(SelectField, {
          id: 'toneSelect',
          label: 'Tom',
          options: [{ value: 'padrao', label: 'Padrão' }],
        }),
        h(ChatAudio, { id: 'a1', src: 'blob:audio', transcript: 'Oi' }),
      ),
      dom.container,
    );
    const label = dom.document.getElementById('toneSelect-label')!;
    const combobox = dom.container.querySelector<HTMLElement>('[role="combobox"]')!;
    label.click();
    assert.equal(dom.document.activeElement, combobox);
    combobox.blur();
    label.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event,
    );
    assert.equal(dom.document.activeElement, combobox);
    const track = dom.container.querySelector<HTMLTrackElement>('audio track[kind="captions"]');
    assert.ok(track);
    assert.match(decodeURIComponent(track.src), /WEBVTT[\s\S]*Oi/);
  } finally {
    dom.cleanup();
  }
});
