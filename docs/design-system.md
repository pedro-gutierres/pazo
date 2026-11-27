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
| **Testes de interface** | `tests/frontend-ui.test.ts` | Validação automatizada em `happy-dom` de fluxos e seletores críticos. |

---

## 2. Diagnóstico atual: o que tira a cara de empresa profissional hoje

Ao inspecionar `public/css/pazo.css`, `src/views/landing.ts`, `src/views/login.ts` e `src/views/inbox/header.ts`, aparecem padrões típicos de interface montada por template/IA e dívidas técnicas que devemos corrigir ao longo do redesign:

### A. Sinais visuais de "site gerado por IA" (prioridade na Landing e páginas públicas)
1. **Eyebrow em caixa alta acima de toda seção:** `CONFIGURAÇÃO DO ATENDIMENTO`, `MENOS ESPERA. MAIS CONVERSAS QUE AVANÇAM.`, `EXPERIMENTE ANTES DE ESCOLHER`, `PODE PERGUNTAR`, `SIMULAÇÃO DE ATENDIMENTO`. Rótulos decorativos repetidos diluem a hierarquia real.
2. **Numeração decorativa em listas não sequenciais:** `01 / ESCUTA`, `02 / ORGANIZAÇÃO`, `03 / CONTROLE` na seção de recursos (que não é um passo a passo). Numeração só deve existir quando houver ordem real de execução.
3. **Setas repetidas em CTAs e strings com ponto médio (`·`):** `Testar IA agora ↗`, `Criar conta e simular minha IA →`, `Pazo · Atendimento`, `01 · EXPERIMENTE`. Em excesso, viram marca registrada de template automático.
4. **Grade uniforme de cards idênticos:** seções diferentes repetindo o mesmo bloco retangular com borda `1px` e raio igual, em vez de variar composição conforme o conteúdo (ex.: produto real em destaque, comparação clara, prova visual concreta).
5. **Identidade de cor dividida sem hierarquia explícita:** o painel e a landing usam preto/branco puro (`#171717` / `#f5f5f5`), enquanto `#viewChat` e `#viewSettings` já possuem um verde-floresta próprio (`#32634e` no claro / `#a5cdb8` no escuro) que tem muito mais personalidade de marca quando usado com critério.

### B. Dívidas técnicas de CSS, tipografia e acessibilidade
1. **Pesos de fonte inexistentes na fonte carregada:** `pazo.css` usa `font-weight: 550`, `650` e `750`, mas o Google Fonts em `landing.ts`, `login.ts` e `inbox.ts` carrega pesos estáticos (`400;500;600;700` ou `300..800`), não o eixo variável `wght@400..800`. O navegador arredonda ou sintetiza pesos de forma inconsistente.
2. **Tamanhos de texto pequenos e em `px`:** muitos rótulos, hints e textos de apoio estão em `10px–12px` fixos (em vez de `rem` com piso mínimo legível de `12px–13px` para UI e `14px–16px` para leitura).
3. **Inputs abaixo de `16px` no mobile:** inputs gerais usam `font-size: 13px` (apenas `#supportMessageInput` sobe para `16px` abaixo de `860px`), o que causa zoom involuntário no iOS Safari.
4. **Conflito de especificidade com `!important`:** `pazo.css` precisa sobrescrever classes antigas como `bg-white`, `dark:bg-[#171717]` e `border-neutral-*` com `!important`. Migrar gradualmente as views para os tokens `pazo-*` elimina essa gambiarra.
5. **Estilos inline residuais:** exemplos em `src/views/login.ts` (alerta de sucesso, botão "Esqueci minha senha", input de código).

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
  - **Escopo:** página inteira em *Conversas*, *Conexões* e *Atendimento por IA* (acompanhando a aba ativa); escopo local (`data-channel-theme`) no *Simulador*, em `.pazo-channel-pill` da *Visão geral*, *CRM* e popover de conexões.

Roteiro por fatias (todas concluídas):

1. **Fatia 1 — Fundação de tokens adaptáveis + telas de canal do painel (concluída)**
   - Tokens P&B, WhatsApp e Instagram (claro/escuro) com contraste WCAG validado em `public/css/pazo.css`.
   - Fonte variável `Plus Jakarta Sans` (`wght@400..800`), `tabular-nums`, inputs `16px` no mobile e `.pazo-channel-pill`.
   - Sincronização dinâmica em `core-page.ts`, `onboarding-page.ts` (*Atendimento por IA*), `simulation-page.ts` (*Simulador*), `overview-page.ts`, `crm-page.ts` e `header.ts`.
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
