# Guia de Design System e Direção de Arte — Pazo

Este documento complementa o [DESIGN.md](../DESIGN.md) (contrato enxuto de tokens) com o mapa operacional da camada visual do Pazo, o diagnóstico do que hoje dá aspecto genérico/de IA às telas e o fluxo oficial de trabalho com as skills de Design Engineering instaladas em `.agents/skills/`.

---

## 1. Arquitetura visual real do Pazo

O frontend do Pazo **não usa React/Next.js/shadcn**. Toda evolução visual precisa respeitar esta stack:

| Camada | Onde fica | Papel |
|---|---|---|
| **Tokens e componentes globais** | `public/css/pazo.css` | Fonte da verdade de `--pazo-*` (claro/escuro + acento verde em `#viewChat`/`#viewSettings`), layout do shell, tipografia, popovers, modais e responsividade. |
| **Utilitários Tailwind v3.4** | `tailwind.config.cjs` + `src/styles/tailwind.css` → `public/css/tailwind.css` | Utilitários de layout/espaçamento e cores semânticas `pazo-*` (`bg-pazo-panel`, `text-pazo-muted`, `border-pazo-line`, etc.). Escaneia `src/views/**/*.ts`, `src/client/**/*.ts` e `public/js/**/*.js`. |
| **Templates SSR** | `src/views/*.ts` e `src/views/inbox/*.ts` | HTML renderizado no servidor em TypeScript. |
| **Comportamento cliente** | `src/client/*.ts` → `public/js/` | Controladores DOM compilados via `npm run build:client` (`esbuild`). |
| **Testes de interface** | `tests/frontend/frontend-ui.test.ts` | Validação automatizada em `happy-dom` de fluxos e seletores críticos. |

---

## 2. Histórico de diagnóstico e dívidas remanescentes

Durante o redesign por fatias (Seção 4), os principais problemas visuais e técnicos originais foram corrigidos:

- **Resolvidos nas Fatias 1–4:**
  - Remoção de eyebrows em caixa alta, numeração decorativa (`01 / 02 / 03`) e setas repetidas (`↗` / `→`) nos CTAs da landing e páginas de autenticação (`src/views/landing.ts`, `login.ts`, `register.ts`).
  - Carregamento do eixo variável `Plus Jakarta Sans:wght@400..800` em `src/views/brand.ts`, `src/views/inbox.ts` e `src/views/admin.ts`.
  - Proteção contra zoom involuntário no iOS Safari com `font-size: 16px` em `input`, `textarea`, `select` e `.pazo-popover-search` via `@media (max-width: 860px), (hover: none) and (pointer: coarse)` em `public/css/pazo.css`, sem alterar o desktop.
  - Remoção de estilos inline residuais em `src/views/login.ts` e migração dos estados de chat (carregamento, vazio, erro, divisor de data e mídias indisponíveis) para tokens semânticos `pazo-*`.
  - Paleta adaptável por canal (`data-channel` / `data-channel-theme`) para WhatsApp e Instagram em modo claro e escuro.

- **Dívidas técnicas remanescentes para evoluções futuras:**
  1. **Tamanhos de texto pequenos em `px`:** alguns rótulos secundários e hints ainda usam `10px–12px` fixos (ideal migrar gradualmente para escala em `rem`).
  2. **Conflito de especificidade com `!important`:** `public/css/pazo.css` ainda mantém sobrescritas com `!important` para classes Tailwind legadas (`bg-white`, `dark:bg-[#171717]`, `border-neutral-*`) em telas menos acessadas; conforme essas views forem migradas 100% para `pazo-*`, esses overrides podem ser removidos.

---

## 3. Mapa das skills instaladas e quando usar cada uma

As skills ficam em `.agents/skills/` (rastreadas em `skills-lock.json`). Para evitar recomendações conflitantes, cada grupo tem um papel definido:

| Momento do trabalho | Skill para ativar | Papel no Pazo |
|---|---|---|
| **Definir direção visual / redesign** | `frontend-design` | Direção de arte intencional, quebra de visual genérico de IA, composição editorial/SaaS profissional, copy limpa e hierarquia memorável. |
| **Limpeza rápida ("deslop")** | `baseline-ui` | Checklist objetivo para cortar excessos visuais (gradientes gratuitos, animações desnecessárias, espaçamento frouxo, falta de `tabular-nums`/`text-balance`). |
| **Auditoria completa antes de editar** | `improve-ui` ou `better-interface` | Diagnóstico ranqueado de uma tela ou fluxo (hierarquia, contraste, alinhamento, acessibilidade) **antes** de alterar código. |
| **Especialistas de refino técnico** | `better-colors`, `better-typography`, `better-layout`, `better-ui`, `better-accessibility`, `better-writing`, `better-motion` | Correções cirúrgicas por disciplina (ex.: medir contraste real em light/dark, ajustar escala tipográfica, revisar microcopy em PT-BR). |
| **Revisão de diff/PR** | `interface-review` | Checar regressões visuais e de acessibilidade em alterações locais antes de concluir. |
| **Manter o contrato de tokens** | `create-design-md` | Atualizar e validar `DESIGN.md` via `npx @google/design.md lint DESIGN.md`. |
| **Auditoria no navegador real** | `a11y-debugging` + Browser integrado | Inspecionar desktop/mobile, foco por teclado, contraste computado e screenshots reais rodando `npm run dev`. |

---

## 4. Direção visual aprovada e roteiro por fatias

A identidade aprovada para o Pazo combina **estética técnico-corporativa limpa e precisa (Linear / Cal.com / Stripe)** com **paleta adaptável por canal**:

- **Base principal:** preto e branco com alternância claro/escuro (`:root` / `:root.dark`), fonte variável `Plus Jakarta Sans` (`wght@400..800`) e bordas sutis de `1px`.
- **Adaptação por canal (`data-channel` e `data-channel-theme`):**
  - **WhatsApp:** acento verde-esmeralda/floresta sóbrio (`#1f6b4b` claro / `#78cfa6` escuro) + leve tingimento mineral verde nas superfícies.
  - **Instagram:** acento framboesa/magenta profundo e fechado (`#a6245b` claro / `#ef87b4` escuro) + leve tingimento rosado/ameixa nas superfícies, sem gradientes de fundo nem neon.
  - **Escopo:** área principal da página (`<main>` e popovers/diálogos abertos a partir dela) em *Conversas*, *Conexões* e *Atendimento por IA*, com o shell global (fundo da sidebar, header, popovers do header, painel/botão de suporte e modais globais de conta/workspace) sempre **neutro P&B**, preservando apenas o contorno que emoldura a página (borda direita da sidebar, inferior do header e externa do suporte) e os destaques dos botões/item ativo de canal na sidebar; escopo local (`data-channel-theme`) no *Simulador*, em `.pazo-channel-pill` da *Visão geral*, *CRM* e popover de conexões.

Roteiro por fatias (todas concluídas):

1. **Fatia 1 — Fundação de tokens adaptáveis + telas de canal do painel (concluída)**
   - Tokens P&B, WhatsApp e Instagram (claro/escuro) com contraste WCAG validado em `public/css/pazo.css`.
   - Fonte variável `Plus Jakarta Sans` (`wght@400..800`), `tabular-nums`, inputs `16px` no mobile e `.pazo-channel-pill`.
   - Sincronização dinâmica nos módulos de `src/client/core/`, `onboarding-page.ts` (*Atendimento por IA*), `simulation-page.ts` (*Simulador*), `overview-page.ts`, `crm-page.ts` e `header.ts`.
2. **Fatia 2 — Páginas públicas de conversão (concluída)**
   - Alternância claro/escuro sincronizada na Landing, Login e Cadastro.
   - Redesign anti-"cara de IA" com prévia interativa ao vivo alternando **WhatsApp ↔ Instagram** e validação visual em desktop e mobile.
3. **Fatia 3 — Shell do painel (concluída)**
   - Sidebar, seletor de negócio, cabeçalho (`54px`), popovers, suporte, toast e todos os 6 modais unificados aos tokens `pazo-*`.
4. **Fatia 4 — Telas operacionais internas (concluída)**
   - Central de Conversas, Visão geral, Agenda, Conta, Configurações do negócio, Tráfego & Integrações e CRM/Kanban migrados para tokens semânticos sem cores fixas nem gradientes decorativos.

---

## 5. Gate obrigatório após cada fatia

1. Validar visualmente no navegador local (`npm run dev`) em **desktop (`1440px`)** e **mobile (`390px`)**, em **light mode** e **dark mode**.
2. Garantir que nenhum ID, `data-*` ou handler usado por `src/client/` foi quebrado.
3. Rodar o comando obrigatório do [AGENTS.md](../AGENTS.md):
   ```bash
   npm run typecheck && npm run build && npm test
   ```
