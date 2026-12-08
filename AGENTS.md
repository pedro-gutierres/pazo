# Guia de Arquitetura e Regras do Repositório — Pazo

Este arquivo é o **mapa oficial da casa** do projeto Pazo. Qualquer agente de IA ou desenvolvedor que alterar este repositório deve seguir estas convenções para manter o código limpo, previsível e fiel às regras configuradas pelo usuário.

## Status do produto: pré-lançamento

O Pazo ainda **não tem usuários reais**. O titular publica no ambiente público da Cloudflare para testar no navegador; esses deploys **não são um lançamento**. O titular avisará explicitamente quando o produto for lançado para usuários.

Até esse aviso, priorize código e schema limpos: substitua formatos antigos em vez de manter caminhos de retrocompatibilidade. Isso não autoriza apagar dados de teste ou recriar recursos remotos sem pedido. Quando o lançamento for confirmado, revise esta seção e passe a preservar a compatibilidade com dados e usuários reais.

## Mapa dos domínios (`src/`)

Nunca adicione arquivos soltos na raiz de `src/` (apenas `index.ts` permanece lá). Cada módulo pertence a um domínio claro:

| Pasta | Responsabilidade |
|---|---|
| `src/attendance/` | Cérebro do atendimento por IA: prompt modular (`prompt/`), motor unificado (`engine.ts`), ferramentas nativas (`tools.ts`), adaptador de produção (`reply-engine.ts`), simulador (`simulation-ai.ts`), ativação por canal e sanitização de texto. |
| `src/rules/` | Regras de qualificação do Consultivo, validação, impacto de alterações e repositório D1. |
| `src/catalog/` | Catálogo comum de itens (preço em centavos, moeda, disponibilidade, foto e posição); detalhes específicos moram na vertical dona. |
| `src/channels/` | `core/` concentra conversas, transporte, filas e registro de falhas; o fluxo passa por `core/pipeline.ts` → `core/inbound.ts` → `attendance/reply-engine.ts` → `core/delivery.ts`. `whatsapp/` e `instagram/` contêm as integrações específicas. |
| `src/contacts/` | Contatos e endereços salvos dos clientes do negócio, referenciados por conversas, agenda e verticais. |
| `src/payments/` | Cobranças (`charges`), comprovantes lidos pela IA, confirmação manual e integrações de pagamento. |
| `src/verticals/` | Tipos de negócio (`agenda`, `consultive`, `store`, `orders`, etc.): cada pasta `src/verticals/<id>/` é dona das suas tabelas, ferramentas da IA, instruções de prompt, prontidão e modelos de nicho, nunca importa outra vertical e nunca é importada pelo núcleo. |
| `src/agenda/` | Agenda compartilhada: agendamentos, conflitos, bloqueios, prontidão, confirmações de véspera e horários. |
| `src/crm/` | Ferramentas de crescimento (Funil, Follow-up, Tráfego/CAPI e webhooks externos). |
| `src/billing/` | Planos, cotas, ciclo de cobrança e integração **Stripe Billing** (incluindo sandbox). |
| `src/account/` | Autenticação, sessões, permissões, workspaces, tipo principal e ferramentas ligadas, pessoas do negócio, gestão centralizada de equipes, roteamento por subdomínio dinâmico (`<slug>.pazo.dev`) e verificação de cadastro. |
| `src/support/` | Assistente de suporte da própria plataforma Pazo (separado do atendimento aos clientes do negócio). |
| `src/app/` | Camada de composição no topo dos domínios (única camada que orquestra todos os domínios e importa `src/verticals/` via `verticals-registry.ts`): hidratação de negócio (`tenant-repo.ts`, `tenant.ts`), sessão de negócio (`workspace-session.ts`), prontidão (`workspace-readiness.ts`), onboarding (`onboarding.ts`), ativação (`attendance-activation.ts`), snapshot de atendimento (`attendance-snapshot.ts`), fachada de pedidos (`orders.ts`), agendador de crons (`scheduler.ts`), checkpoints (`checkpoints-repo.ts`), consumo de filas (`queue.ts`) e Visão geral (`overview.ts`, `overview-repo.ts`). Nenhum domínio ou vertical pode importar `src/app/` nem `src/routes/`. |
| `src/shared/` | Infraestrutura transversal sem regra de negócio específica (`types.ts`, `vertical-contract.ts`, `vertical-definitions.ts`, `business-presets.ts`, `business-sheet.ts`, `orders-contract.ts`, `claude.ts`, `email.ts`, `text-sanitize.ts`, `http.ts`, `errors.ts`, `log.ts`, `dates.ts`, `media.ts`, `voice.ts`, `slug.ts`, `sql-guard.ts`, `dashboard-navigation.ts`, `icons.ts`, `list-total.ts`). Não importa domínios nem verticais. |
| `src/routes/` | Handlers HTTP finos (`<assunto>-routes.ts`): validam sessão/permissão/payload e delegam a regra de negócio ao módulo do domínio. |
| `src/views/` | Templates HTML do servidor: casca mínima do painel (`inbox.ts`, com `#dashboardRoot`, `#pazo-context` e entrada única) e páginas públicas (`public-page.ts`, login, cadastro, convites, landing, admin e termos). |
| `src/client/` | Frontend TypeScript estrito (`strict: true`) do painel compilado via `npm run build:client` para `public/js/` (não versionado no Git). Telas novas são componentes Preact (`.tsx`) montados com as peças de `src/client/components/`. Cada arquivo mora na pasta da sua tela (`catalog/catalog-page.ts`, `catalog/catalog-api.ts`, `catalog/catalog-screen.tsx`) ou na pasta da sua vertical (`verticals/orders/`); o que é comum fica em `core/` (estado, roteador, sessão), `ui/` (controles de formulário, seletores e confirmação), `components/` (peças Preact) e `public/` (scripts clássicos das páginas públicas). A raiz de `src/client/` só guarda `globals.d.ts`. |

Use o `index.ts` de um domínio como sua fronteira pública para consumidores do backend. Dentro do domínio, importe o módulo responsável diretamente. O frontend deve importar apenas contratos, tipos ou funções que possam rodar no navegador, nunca um `index.ts` que traga dependências do Worker. Nomes de arquivo são únicos em `src/` (só `index.ts` se repete): dê ao arquivo o prefixo do assunto (`billing-api.ts`, `prompt-types.ts`, `agenda-routes.ts`), para uma busca pelo nome achar um arquivo só. Use `*-repo.ts` para persistência SQL/D1 e `*-contract.ts` para schemas e validações de contratos. Toda rota que lê JSON usa um esquema Valibot no `*-contract.ts` do domínio, lê o corpo com `readJsonBody` (`src/shared/http.ts`) e deixa as regras de negócio no domínio, com erros que herdam de `AppError` (`src/shared/errors.ts`). O molde é a Equipe (`src/routes/team-routes.ts`, `src/account/team-contract.ts` e `tests/account/team-input.test.ts`); detalhes em [Dados recebidos pela API](docs/architecture.md#dados-recebidos-pela-api).

## Regras de ouro para evolução do projeto

1. **Tipos de negócio só pelo registro:** todo tipo de negócio (vertical) cumpre o contrato puro em `src/shared/vertical-contract.ts` e entra no registro único `src/app/verticals-registry.ts`. O núcleo nunca importa `src/verticals/`, uma vertical nunca importa outra, e modelos de nicho são dados — nunca espalhe `if (pizzaria)` pelo código. Todo item ofertado no atendimento vem do catálogo.
2. **Substitua e limpe (não acumule legado):** quando um conceito de produto mudar ou for unificado, remova o formato antigo, atualize o schema D1 correspondente e atualize os testes — não empilhe caminhos paralelos de compatibilidade antiga sem necessidade explícita de clientes reais.
3. **Produção e Simulador compartilham o mesmo motor:** configuração de atendimento, catálogo, ferramentas e instruções vindas do registro de verticais passam pelo mesmo motor (`attendance/engine.ts` + `attendance/tools.ts` + `attendance/prompt/`), sem divergir entre produção (`attendance/reply-engine.ts` → `channels/core/delivery.ts`) e simulador (`attendance/simulation-ai.ts`).
4. **Acesso ao catálogo e prioridade da regra:** a IA conhece o catálogo do negócio para responder dúvidas com fidelidade e naturalidade, sempre priorizando as ofertas da regra selecionada. A permissão `allow_catalog_actions` controla estritamente se ela pode vender (link/instruções) ou agendar itens fora da regra — validado sempre no backend.
5. **Rotas finas e fronteira HTTP:** evite lógica complexa de IA, SQL ou regras de negócio dentro de `src/routes/`; concentre a regra no domínio correspondente. Só `src/routes/` constrói respostas HTTP (`Response`, `jsonResponse`, `htmlResponse`, `assistantResponse`, `Response.redirect`); domínios e `src/app/` devolvem dados ou lançam `AppError` (`httpResponseInDomains = 0`).
6. **Schema D1 limpo e previsível:** no pré-lançamento, mantenha o schema consolidado em `migrations/0001_schema.sql`, valide `PRAGMA foreign_key_check` na suíte local e confira o banco alvo antes de publicar. Após o lançamento confirmado pelo titular, congele a base e use migrações numeradas, conforme o [runbook D1](docs/runbooks/d1-migration.md).
7. **Cada dado tem um dono:** só o domínio dono grava uma tabela (INSERT/DELETE) ou uma coluna (UPDATE), conforme `TABLE_OWNERS` em `tests/operations/data-ownership.test.ts`. Ler com JOIN é livre. Quem precisa gravar junto, no mesmo `batch` do D1, usa uma peça de gravação do dono: uma função que devolve o `D1PreparedStatement`, exportada pelo `index.ts` do dono. Tabela nova entra em `TABLE_OWNERS`, e a contagem de gravações fora do dono só desce.
8. **Artefatos gerados fora do Git, testes por domínio e catraca de arquitetura:** nunca versione os arquivos gerados em `public/js/`, `public/css/` e `public/asset-manifest.json`. Organize as suítes por domínio em `tests/` e os helpers em `tests/helpers/`. `scripts/run-tests.mjs` descobre automaticamente toda suíte `tests/**/*.test.ts`. As fronteiras de domínio, a pirâmide de camadas (`routes → app → domínios/verticais → shared`, com `domainImportsRoutes = 0` e `domainImportsApp = 0`), zero ciclos de símbolo no backend (`symbolCycles = 0`), a fronteira HTTP (`httpResponseInDomains = 0`), o isolamento de `src/shared/`, a raiz de `src/` e de `src/client/`, nomes de arquivo únicos, SQL só em `*-repo.ts`, imports do painel, vocabulário, `LIMIT`s sem aviso e tamanho de arquivos são conferidos por `tests/operations/architecture.test.ts`: os máximos só descem (ao melhorar um número, baixe o máximo no mesmo commit).
9. **Validação obrigatória antes de concluir qualquer alteração:**
   ```bash
   npm run lint && npm run format:check && npm run typecheck && npm run build && npm run check:docs && npm test
   ```

## Fluxo de trabalho

- **Deploy:** publique só com `npm run deploy`. O `build.command` do `wrangler.jsonc` compila `public/js/`, `public/css/` (com hash de conteúdo) e `public/asset-manifest.json` em todo `wrangler deploy`, e o `predeploy` confere o schema do D1 remoto. Publicar no ambiente público exige pedido explícito do titular.
- **Commits:** uma frase curta em português, no presente e com verbo no início, descrevendo o efeito da mudança (ex.: "Garante o build do frontend em todo deploy do Wrangler"). Corpo opcional explicando o motivo.
- **Idioma:** código e identificadores em inglês; documentação, textos de interface e commits em português (PT-BR).
- **Design e frontend:** o painel e as páginas públicas seguem a identidade do Pazo (fonte Onest servida de `public/fonts/` com licença OFL e ícones SVG em `src/shared/icons.ts`, sem CDNs externos; base em preto e branco, com o preto (branco no modo escuro) nas ações e seleções; ultramar só em detalhes sutis, como a IA, o foco e a aba ativa; losango da logo em avatares, estados e item ativo; logo na cor do texto, sem moldura). Há um só conjunto de tokens, `--pz-*` (claro e escuro), em `src/styles/tailwind.css`; eles viram as classes `pz-*` do `tailwind.config.cjs`, e as peças ficam em `src/client/components/`. A moldura do painel (barra lateral, seletor de negócio, cabeçalho, conta, suporte, conexões, janelas e avisos) e todas as telas são componentes Preact montados em `#dashboardRoot` a partir de uma única entrada (`src/client/dashboard/dashboard-entry.ts` + `src/client/dashboard/shell.tsx` + referências em `src/client/dashboard/mounts.ts`). Login, cadastro, recuperação de senha e aceite de convite são componentes Preact em `src/client/auth/`, montados em `#authRoot`; o HTML público usa `src/views/public-page.ts`. Os estilos da moldura e dos controles de `ui.ts`, `form-ui.ts`, `confirmation-ui.ts` e `core/feedback.ts` ficam em `src/styles/panel.css`, que entra depois das utilidades. O build gera JS e CSS com hash de conteúdo e grava `public/asset-manifest.json`. O antigo `public/css/pazo.css` (`--pazo-*`, classes `pazo-*`) foi apagado e não volta: a catraca conta classes `pazo-` com máximo zero (ficam só os `id`, `data-pazo-*` e caminhos `/brand/pazo-*` preservados). Ao mexer na interface, preserve `id`, `name`, `data-*` e `aria-*` usados por `src/client/` e por `tests/frontend/`. O painel não publica nada em `window` (cada módulo importa o que usa), o estado compartilhado vive em sinais em `src/client/core/state.ts` (as antigas pontes `dashboardState` e `window.pazoData` foram removidas e não voltam) e novas telas/controladores do painel não fazem buscas no DOM (`getElementById`/`querySelector` ficam restritos aos pontos de montagem, `#pazo-context`, foco de acessibilidade, scripts públicos clássicos e utilitários de controle). A catraca `tests/operations/frontend-ratchet.test.ts` só deixa esses números caírem (`windowAssignments = 0`, `dashboardState = 0`, `oldCssClasses = 0`, `forbiddenUiWords = 0`, além do teto de buscas no DOM): ao tirar uma busca no DOM, baixe o máximo no mesmo commit. O menu lateral segue as 4 zonas derivadas do registro de tipos (Dia a dia, Do negócio, Crescimento e Rodapé, com teto de 8 itens), `Atendimento` (`#atendimento`) unifica canais, ofertas/regras e "Testar como cliente", `Conexões` (`#conexoes`) concentra WhatsApp, Instagram e Avançado (webhooks), `Equipe` (`#pessoas`) reúne pessoas do negócio e `Catálogo` inclui importação por foto (`POST /api/catalog/import-photo`). O molde de tela nova é a Visão geral: registre rota, permissão, módulo e carregamento sob demanda em `dashboardScreens` (`src/client/core/router.ts`); no controlador `*-page.ts`, guarde o estado, busque os dados com `apiJson`, monte na referência de `dashboardMounts` e registre a aba com `registerScreen` (`src/client/core/screens.ts`); no componente `*-screen.tsx`, desenhe tudo a partir das props e devolva cada gesto por callback, sem ler o DOM; janelas (`<dialog>`) também são componentes; os testes ficam em `tests/frontend/*-screen.test.ts` (componente, com `preactDom()`) e no fluxo da página em `frontend-ui`.

## Como o Pazo fala

Todo texto visível na interface (`src/client/` e `src/views/`) segue estas regras:

1. **Fala como uma pessoa que trabalha com o dono**, não como um sistema que se descreve (ex.: "Quer que eu confirme os horários um dia antes?", nunca "Configure o módulo para habilitar...").
2. **Nunca explica o que acontece por trás:** nada de "salvamos sua configuração", "sincronizando", "processando", "gatilho" ou "fila". Se deu certo, aparece pronto; se deu errado, diz o que fazer.
3. **Frases curtas, uma ideia por vez:** título é pergunta ou ação ("Onde você entrega?"), sem texto de apoio que repete o título.
4. **Erros humanos:** diga o que aconteceu e o próximo passo, sem códigos HTTP ou jargão técnico.
5. **Vocabulário do nicho:** use as palavras do contrato do tipo de negócio (cardápio, pedido, horário, serviço).
6. **Palavras proibidas na tela:** `vertical`, `módulo`, `complemento`, `núcleo`, `registro`, `workspace`, `tenant`, `objetivo`, `regra` (fora do editor do Consultivo), `fluxo`, `gatilho`, `evento`, `webhook` (fora de Conexões → Avançado), `API`, `token`, `sincronizar`, `configuração salva`, `backend`, `prompt`.

## Documentação

| Arquivo | Conteúdo |
|---|---|
| [`README.md`](README.md) | Setup local, comandos, variáveis e visão geral. |
| [`docs/architecture.md`](docs/architecture.md) | Contratos, caminho de uma mensagem, banco e convenções de formulários. |
| [`docs/tracking-webhooks.md`](docs/tracking-webhooks.md) | Contrato dos webhooks de saída. |
| [`docs/homologacao.md`](docs/homologacao.md) | Checklist funcional de homologação em ambiente isolado. |
| [`docs/meta-app-review.md`](docs/meta-app-review.md) | Configuração e App Review do WhatsApp e do Instagram na Meta. |
| [`docs/runbooks/`](docs/runbooks/) | Procedimentos operacionais (D1, filas, segredos). |
| [`docs/adr/`](docs/adr/) | Decisões de arquitetura. |

Não crie documentos de sessão ou de handoff no repositório; registre o contexto no commit ou no PR. Ao mudar contratos, variáveis ou schema, atualize o documento correspondente acima.
