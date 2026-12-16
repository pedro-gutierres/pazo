import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML } from '../../src/views/inbox';
import {
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  escapeHtml,
  safeJsonForScript,
} from '../../src/shared/http';
import { html as safeHtml, raw as rawHtml, renderHtml } from '../../src/client/ui/html';
import { panelModule } from '../helpers/panel-scripts';

test('escapeHtml é única, segura contra null/undefined/números e não duplica regex nos bundles do painel', async () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(42), '42');
  assert.equal(
    escapeHtml(`<a href="x" title='y'>&</a>`),
    '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
  );

  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    const { escapeHtml: panelEscape } = panelModule(window, '../shared/http');
    assert.equal(typeof panelEscape, 'function');
    assert.equal(window.pazoData, undefined);
    assert.equal(window.escapeHtml, undefined);
    assert.equal(panelEscape(null), '');
    assert.equal(panelEscape(undefined), '');
    assert.equal(panelEscape(0), '0');
    assert.equal(
      panelEscape(`<script>'&"</script>`),
      '&lt;script&gt;&#39;&amp;&quot;&lt;/script&gt;',
    );
  } finally {
    await window.happyDOM.close();
  }

  const bundles = fs
    .readdirSync('public/js/inbox', { recursive: true })
    .filter((name: string) => name.endsWith('.js'));
  const bundlesWithEscapeRegex = bundles.filter((name) =>
    fs.readFileSync(`public/js/inbox/${name}`, 'utf8').includes('[&<>"\']'),
  );
  // Com toda a moldura e janelas em Preact, nenhum bundle do painel precisa escapar HTML em string.
  assert.equal(bundlesWithEscapeRegex.length, 0);
  for (const name of bundles) {
    assert.doesNotMatch(
      fs.readFileSync(`public/js/inbox/${name}`, 'utf8'),
      /\bescapeHtml2\b/,
      name,
    );
  }
});

test('Template html`` auto-escapa payloads XSS, preserva TrustedHtml composto e safeJsonForScript protege tag script', async () => {
  const xssName = '"><img src=x onerror=alert(1)><script>evil()</script>';
  const badge = safeHtml`<span class="badge">${xssName}</span>`;
  const rendered = safeHtml`<div data-user="${xssName}">${badge}${[safeHtml`<b>ok</b>`, '<svg onload=1>']}</div>`;

  const window = await dom('<!DOCTYPE html><div id="root"></div>', []);
  try {
    const root = window.document.getElementById('root')!;
    renderHtml(root, rendered);
    assert.equal(root.querySelector('img'), null);
    assert.equal(root.querySelector('script'), null);
    assert.equal(root.querySelector('svg'), null);
    assert.equal(root.querySelector('.badge')?.textContent, xssName);
    assert.equal(root.querySelector('b')?.textContent, 'ok');
    assert.equal(root.querySelector('[data-user]')?.getAttribute('data-user'), xssName);
    assert.ok(root.textContent?.includes('<svg onload=1>'));

    renderHtml(root, rawHtml('<em data-trusted="1">seguro</em>'));
    assert.equal(root.querySelector('em')?.getAttribute('data-trusted'), '1');
  } finally {
    await window.happyDOM.close();
  }

  const serialized = safeJsonForScript({
    userName: '</script><script>alert(1)</script>&\u2028\u2029',
  });
  assert.ok(!serialized.includes('</script>'));
  assert.ok(!serialized.includes('<'));
  assert.ok(!serialized.includes('>'));
  assert.ok(!serialized.includes('&'));
  assert.deepEqual(JSON.parse(serialized), {
    userName: '</script><script>alert(1)</script>&\u2028\u2029',
  });
});

test('Guarda estática Fase 6: zero .innerHTML fora de html.ts, zero script JS inline e zero atributos on*= em src/', () => {
  const walkTs = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walkTs(full) : entry.name.endsWith('.ts') ? [full] : [];
    });

  const clientFiles = walkTs('src/client');
  for (const file of clientFiles) {
    if (path.normalize(file) === path.normalize('src/client/ui/html.ts')) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      /\.innerHTML\b|\binsertAdjacentHTML\b/,
      `Uso direto de .innerHTML/insertAdjacentHTML proibido em ${file}: use renderHtml/appendHtml + html\`\``,
    );
  }

  const allSrcFiles = walkTs('src');
  const inlineHandlerRe =
    /\bon(click|change|input|submit|keydown|keyup|keypress|focus|blur|error|load|mousedown|mouseup|mouseover)=/i;
  for (const file of allSrcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      inlineHandlerRe,
      `Handler inline on*= proibido (CSP estrita) em ${file}`,
    );
    for (const match of content.matchAll(/<script\b([^>]*)>/gi)) {
      const attrs = match[1] || '';
      const allowed = /\bsrc=/.test(attrs) || /type=["']application\/json["']/.test(attrs);
      assert.ok(
        allowed,
        `Tag <script> inline JS proibida (CSP estrita) em ${file}: <script${attrs}>`,
      );
    }
  }
});

test('CSP estrita remove unsafe-inline de script-src e public/_headers protege assets estáticos', () => {
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.equal(csp, CONTENT_SECURITY_POLICY);
  const scriptDirective = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('script-src '));
  assert.ok(scriptDirective, 'Diretiva script-src deve existir na CSP');
  assert.ok(scriptDirective.includes("'self'"));
  assert.ok(!scriptDirective.includes("'unsafe-inline'"));
  assert.ok(!scriptDirective.includes("'unsafe-eval'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.match(csp, /(?:^|; )font-src 'self';/);
  assert.match(csp, /(?:^|; )style-src 'self' 'unsafe-inline';/);
  assert.ok(csp.includes("base-uri 'self'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(SECURITY_HEADERS['Permissions-Policy']?.includes('microphone=(self)'));

  const headersFile = fs.readFileSync('public/_headers', 'utf8');
  for (const prefix of ['/js/*', '/css/*', '/brand/*']) {
    assert.ok(headersFile.includes(prefix), `public/_headers deve configurar ${prefix}`);
  }
  assert.ok(headersFile.includes('X-Content-Type-Options: nosniff'));
});
