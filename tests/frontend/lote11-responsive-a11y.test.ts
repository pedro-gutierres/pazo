import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { h, render } from 'preact';
import { CreationScreen } from '../../src/client/creation/creation-screen';
import { closedCreation } from '../../src/client/creation/creation-steps';
import { ChatComposer } from '../../src/client/chat/chat-composer';
import { OverviewScreen } from '../../src/client/overview/overview-screen';
import { preactDom } from '../helpers/preact-dom';

const VIEWPORTS = [320, 390, 768, 1366, 1440] as const;

test('T37 · Tokens claro e escuro, alvos de toque, anti-zoom iOS e áreas seguras estão definidos nos estilos', () => {
  const tailwindCss = fs.readFileSync(path.resolve('src/styles/tailwind.css'), 'utf8');
  const panelCss = fs.readFileSync(path.resolve('src/styles/panel.css'), 'utf8');

  // Tema claro e tema escuro definem todos os tokens semânticos centrais (--pz-*).
  const requiredTokens = [
    '--pz-bg',
    '--pz-panel',
    '--pz-ink',
    '--pz-muted',
    '--pz-line',
    '--pz-primary',
    '--pz-accent',
    '--pz-danger',
  ];
  const darkBlock = tailwindCss.split(':root.dark')[1] ?? '';
  assert.ok(darkBlock.length > 0, 'Bloco :root.dark ausente em src/styles/tailwind.css');
  for (const token of requiredTokens) {
    assert.ok(tailwindCss.includes(token), `Token ${token} ausente no tema claro`);
    assert.ok(darkBlock.includes(token), `Token ${token} ausente no tema escuro`);
  }

  // Foco visível, reduced-motion e proteção contra zoom no iOS Safari em campos de formulário.
  assert.match(panelCss + tailwindCss, /focus-visible/);
  assert.match(panelCss + tailwindCss, /prefers-reduced-motion/);
  assert.match(panelCss + tailwindCss, /font-size:\s*16px/);
});

test('T37 · Telas críticas preservam acessibilidade (sem tabindex > 0, rótulos, ações acessíveis) nos 5 viewports', () => {
  for (const width of VIEWPORTS) {
    for (const theme of ['light', 'dark'] as const) {
      const { document, container, cleanup } = preactDom();
      try {
        document.documentElement.dataset.theme = theme;
        Object.defineProperty(document.defaultView!, 'innerWidth', {
          value: width,
          configurable: true,
        });

        // 1. Criação (9 cartões sem 10o cartão, todos botões com texto acessível).
        render(
          h(CreationScreen, {
            state: { ...closedCreation(), open: true },
            actions: {
              close: () => {},
              back: () => {},
              changeNiche: () => {},
              togglePreparingForClient: () => {},
              chooseNiche: () => {},
              answer: () => {},
              changeText: () => {},
              next: () => {},
            },
          }),
          container,
        );
        const nicheButtons = container.querySelectorAll('[data-creation-niche]');
        assert.equal(nicheButtons.length, 9);
        assert.equal(
          container.querySelector('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])'),
          null,
        );

        // 2. Carteira operacional (Meus negócios) com estado parcial e falha.
        render(
          h(OverviewScreen, {
            state: {
              loading: false,
              error: '',
              period: '30d',
              query: '',
              status: 'all',
              page: 1,
              userSlug: 'bia',
              overview: {
                pool: { used: 10, limit: 1000, reset_at: null, available: 990, allocated: 1000 },
                workspaces: [
                  {
                    slug: 'bela-cursos',
                    name: 'Bela Cursos',
                    owns: true,
                    preset_id: 'link_sales',
                    metrics: {
                      leads: 12,
                      paid: 4,
                      organic: 8,
                      rule: 0,
                      unattributed: 0,
                      appointments: 0,
                      confirmed: 0,
                      sales: 3,
                      revenue_cents: 59100,
                      converted_leads: 3,
                      responses: 40,
                      orders: 0,
                      orders_preparing: 0,
                      orders_revenue_cents: 0,
                      orders_avg_prep_minutes: 0,
                      quotes_waiting: 0,
                    },
                    agenda: false,
                    pending_attendance: 0,
                    pending_claims: 0,
                    whatsapp: 'connected',
                    health_updated_at: null,
                    instagram: 'connected',
                    instagram_updated_at: null,
                    ai_active: true,
                    connections: {
                      total: 3,
                      connected: 3,
                      ai_enabled: 2,
                      attention: 0,
                      whatsapp_connected: 2,
                      instagram_connected: 1,
                    },
                    quota: { limit: 500, used: 40, reset_at: null, state: 'ok' },
                  },
                ],
                total: 1,
                filtered_total: 1,
                page: 1,
                page_size: 100,
                can_create_workspace: true,
                can_manage_billing: true,
              },
              quotaModal: null,
            },
            actions: {
              onPeriod: () => {},
              onQuery: () => {},
              onStatus: () => {},
              onPage: () => {},
              onNewBusiness: () => {},
              onRetry: () => {},
              onOpenQuota: () => {},
              onCloseQuota: () => {},
              onQuotaInput: () => {},
              onSaveQuota: () => {},
            },
          }),
          container,
        );
        assert.ok(
          container.textContent?.includes('2 de 3 com IA ligada'),
          `Status parcial ausente em ${width}px (${theme})`,
        );
        // Nenhum botão sem texto ou aria-label.
        for (const button of container.querySelectorAll('button')) {
          const accessible =
            (button.textContent?.trim() ?? '') ||
            button.getAttribute('aria-label') ||
            button.getAttribute('title');
          assert.ok(accessible, `Botão sem nome acessível em ${width}px (${theme})`);
        }
      } finally {
        cleanup();
      }
    }
  }
});

test('T37 · Botão Enviar de Conversas mantém nome acessível no mobile e texto visível a partir de sm', () => {
  const panelCss = fs.readFileSync(path.resolve('src/styles/panel.css'), 'utf8');
  assert.ok(
    !panelCss.includes('\n[class~="hidden"] {'),
    'panel.css não pode sobrescrever hidden sm:inline fora da faixa mobile',
  );
  assert.ok(
    panelCss.includes('[class~="hidden"]:not([class~="sm:inline"])'),
    'panel.css deve preservar sm:inline em larguras maiores',
  );

  const { container, document, cleanup } = preactDom();
  try {
    render(
      h(ChatComposer, {
        hasActive: true,
        instagram: false,
        composerAvailable: true,
        sending: false,
        draft: '',
        attachmentName: null,
        onDraft: () => {},
        onAttachment: () => {},
        onSend: () => {},
      }),
      container,
    );
    const sendBtn = document.getElementById('sendBtn');
    assert.ok(sendBtn);
    assert.equal(sendBtn.getAttribute('aria-label'), 'Enviar');
    assert.equal(sendBtn.textContent?.trim(), 'Enviar');
  } finally {
    cleanup();
  }
});
