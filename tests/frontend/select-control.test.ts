import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { SelectControl, syncSelects } from '../../src/client/components/select';
import { preactDom } from '../helpers/preact-dom';

const options = [
  { value: '', label: 'Padrão' },
  { value: 'acolhedor', label: 'Acolhedor e gentil' },
  { value: 'tecnico', label: 'Técnico e objetivo' },
];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(props: Record<string, unknown> = {}) {
  const dom = preactDom();
  const changes: string[] = [];
  render(
    h(SelectControl, {
      id: 'tone',
      name: 'tone',
      'aria-label': 'Tom de voz',
      options,
      onChange: (event: Event) => changes.push((event.currentTarget as HTMLSelectElement).value),
      ...props,
    }),
    dom.container,
  );
  const select = dom.container.querySelector('select') as unknown as HTMLSelectElement;
  const button = dom.container.querySelector('[role="combobox"]') as unknown as HTMLButtonElement;
  const list = () => dom.container.querySelector('[role="listbox"]');
  const key = (name: string) =>
    button.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true }) as unknown as Event,
    );
  const done = async () => {
    render(null, dom.container);
    await tick();
    dom.cleanup();
  };
  return { ...dom, changes, select, button, list, key, done };
}

test('Seletor abre a lista, escolhe a opção e fecha', async () => {
  const dom = setup();
  try {
    assert.equal(dom.select.getAttribute('aria-hidden'), 'true');
    assert.equal(dom.button.textContent, 'Padrão');
    assert.equal(dom.button.getAttribute('aria-label'), 'Tom de voz');
    dom.button.click();
    await tick();
    assert.equal(dom.button.getAttribute('aria-expanded'), 'true');
    // A lista abre na camada do topo para não ser cortada por cartões com `overflow`.
    assert.equal(dom.list()!.getAttribute('popover'), 'manual');
    assert.match(dom.list()!.className, /\bfixed\b/);
    const items = [...dom.list()!.querySelectorAll<HTMLElement>('[role="option"]')];
    assert.deepEqual(
      items.map((item) => item.textContent),
      options.map((option) => option.label),
    );
    items[2].click();
    await tick();
    assert.equal(Boolean(dom.list()), false);
    assert.equal(dom.select.value, 'tecnico');
    assert.deepEqual(dom.changes, ['tecnico']);
    assert.equal(dom.button.textContent, 'Técnico e objetivo');
    assert.equal(dom.document.activeElement, dom.button);
  } finally {
    await dom.done();
  }
});

test('Seletor responde ao teclado e fecha com toque fora', async () => {
  const dom = setup();
  try {
    dom.key('ArrowDown');
    await tick();
    assert.equal(Boolean(dom.list()), true);
    dom.key('ArrowDown');
    await tick();
    assert.equal(dom.button.getAttribute('aria-activedescendant'), 'tone-options-1');
    dom.key('Enter');
    await tick();
    assert.equal(dom.select.value, 'acolhedor');
    assert.equal(Boolean(dom.list()), false);
    dom.key('Enter');
    await tick();
    dom.key('Escape');
    await tick();
    assert.equal(Boolean(dom.list()), false);
    dom.button.click();
    await tick();
    dom.document.body.dispatchEvent(
      new dom.window.Event('pointerdown', { bubbles: true }) as unknown as Event,
    );
    await tick();
    assert.equal(Boolean(dom.list()), false);
    dom.button.click();
    await tick();
    assert.equal(Boolean(dom.list()), true, 'reabre logo depois de fechar');
  } finally {
    await dom.done();
  }
});

test('Seletor mostra valor trocado por código e respeita o desligado', async () => {
  const dom = setup();
  try {
    dom.select.value = 'acolhedor';
    syncSelects(dom.container);
    await tick();
    assert.equal(dom.button.textContent, 'Acolhedor e gentil');
  } finally {
    await dom.done();
  }
  const off = setup({ disabled: true, value: 'tecnico' });
  try {
    assert.equal(off.button.disabled, true);
    assert.equal(off.button.textContent, 'Técnico e objetivo');
    off.button.click();
    await tick();
    assert.equal(Boolean(off.list()), false);
  } finally {
    await off.done();
  }
});
