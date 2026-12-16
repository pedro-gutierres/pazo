import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dom } from '../helpers/panel-dom';
import { assetPath } from '../../src/views/assets';
import { INBOX_HTML } from '../../src/views/inbox';
import { REGISTER_HTML } from '../../src/views/register';
import { LANDING_HTML } from '../../src/views/landing';
import { ADMIN_HTML } from '../../src/views/admin';

test('Proteção contra zoom iOS Safari cobre inputs, textareas, selects, popover search e páginas públicas, e /admin carrega a fonte Onest', () => {
  const css = fs.readFileSync('src/styles/panel.css', 'utf8');
  assert.match(
    css,
    /@media \(max-width: 860px\), \(hover: none\) and \(pointer: coarse\) \{[\s\S]*?\.pz-dashboard select:not\(\.pz-native-control\)[\s\S]*?body\.pz-root :is\(input[\s\S]*?\.pz-popover-search[\s\S]*?font-size: 16px;/,
  );
  assert.ok(ADMIN_HTML.includes(`href="${assetPath('css/tailwind.css')}"`));
  const fontCss = fs.readFileSync('src/styles/onest.css', 'utf8');
  assert.match(fontCss, /font-family: ['"]?Onest/);
  assert.match(fontCss, /\/fonts\/onest-latin\.woff2/);
  assert.equal(fs.readFileSync('public/fonts/onest-latin.woff2').subarray(0, 4).toString(), 'wOF2');
});

test('O CSS antigo saiu: a moldura do painel usa só tokens --pz-* e não tinge a casca por canal', () => {
  assert.equal(fs.existsSync('public/css/pazo.css'), false);
  const css = fs.readFileSync('src/styles/panel.css', 'utf8');
  assert.doesNotMatch(css, /--pazo-|\.pazo-|data-channel\]/);
  assert.match(
    css,
    /\.pz-sidebar \.pz-nav-item\[aria-current=page\] \{\s*color: var\(--pz-ink\);\s*background: var\(--pz-soft\);/,
  );
  for (const html of [INBOX_HTML, LANDING_HTML, ADMIN_HTML, REGISTER_HTML]) {
    assert.doesNotMatch(html, /pazo\.css|Plus\+Jakarta/);
    assert.ok(html.includes(assetPath('css/tailwind.css')));
  }
});

test('Telas sob demanda não têm <script> no painel e são baixadas pelo import() da aba', () => {
  const chunks = fs
    .readdirSync('public/js/inbox/chunks')
    .map((name) => fs.readFileSync(`public/js/inbox/chunks/${name}`, 'utf8'))
    .join('\n');
  for (const name of [
    'overview',
    'rules',
    'catalog',
    'crm',
    'followup',
    'tracking',
    'team',
    'settings',
  ]) {
    const url = assetPath(`js/inbox/${name}.js`);
    assert.ok(!INBOX_HTML.includes(url), name);
    assert.ok(chunks.includes(`import("../${url.split('/').at(-1)}")`), name);
  }
  assert.ok(INBOX_HTML.includes(assetPath('js/inbox/dashboard.js')));
});

test('Todos os data-pazo-help em INBOX_HTML têm texto completo sem truncamento por aspas e removem ajudas redundantes', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const doc = window.document;
    // As ajudas da Ativação e dos bloqueios nascem nos componentes (conferidas em
    // activation-screen.test.ts); as que vierem do servidor continuam conferidas aqui.
    const helps = Array.from(doc.querySelectorAll('[data-pazo-help]'));
    for (const el of helps) {
      const text = (el.getAttribute('data-pazo-help') || '').trim();
      assert.ok(
        text.length >= 30,
        `Tooltip muito curto/truncado em ${el.getAttribute('aria-label')}: ${JSON.stringify(text)}`,
      );
    }
    // A seção de bloqueios é desenhada pelo Preact; a dica dela é conferida em agenda-views.
    assert.equal(doc.querySelector('#agendaBlocksSection [data-pazo-help]'), null);
  } finally {
    await window.happyDOM.close();
  }
});
