# Runbook — Migrações e Schema do Banco D1

Execute `npm run db:check` para aplicar o schema num SQLite em memória e verificar as chaves estrangeiras.

## Política Atual (Pré-Lançamento vs. Produção)

- **Pré-lançamento (atual — sem usuários reais):** o titular usa o ambiente público para testes no navegador. Esses deploys não são um lançamento. Mantenha o schema consolidado em [`migrations/0001_schema.sql`](../../migrations/0001_schema.sql) e não preserve formatos antigos por retrocompatibilidade.
- **Após o titular confirmar o lançamento para usuários:** congele `migrations/0001_schema.sql`, preserve os dados existentes e use migrações numeradas com [`migrations/migration.sql.template`](../../migrations/migration.sql.template). Antes da primeira, confira o histórico do D1 alvo para não reutilizar números já aplicados.

---

## Fluxo Local

```sh
# Aplicar migrações no D1 local
npm run db:migrate:local

# Validar schema, tipos, build, docs e testes
npm run typecheck && npm run build && npm run check:docs && npm test
```

### Ensaio local das preferências de Tráfego por conexão

O [recorte de Tráfego](d1-updates/crm-04-connection-tracking.sql) usa SQLite local.
Abra uma conexão dedicada sobre uma cópia descartável do schema novo com negócios e
contas já copiados, incluindo os mesmos IDs, versões, estados e identidades externas.
Anexe uma cópia do schema anterior à separação, com as colunas
`meta_whatsapp_enabled` e `meta_instagram_enabled`, como `anterior` em modo somente leitura.
O script usa tabelas temporárias e transação local. Não o execute no D1 remoto.

Execute o arquivo com interrupção no primeiro erro. O primeiro resultado lista somente
negócio, canal e motivo da divergência. Se houver qualquer linha, interrompa a conversão,
feche a conexão e investigue a associação antes de repetir em outra cópia. Uma opção
desligada sem conexão correspondente também exige revisão. O script não atribui a opção
automaticamente a outro número. Uma segunda execução preserva revisões e vínculos iguais.

Compare as contagens por negócio, os estados de ativação e a identidade dos conjuntos.
Confira `PRAGMA foreign_key_check`. Este recorte não transfere configurações comuns,
histórico de entregas ou trabalhos em andamento. Essas etapas precisam de ensaio próprio
antes de qualquer publicação. Para entregas sem versão comprovada, não criar uma versão
com base no estado atual nem reprocessar automaticamente.

### Transição de múltiplas conexões e perfis de atendimento (Lotes 06 a 09)

Para um banco local de pré-lançamento com schema anterior aos perfis de atendimento e múltiplas conexões (antes da substituição de `idx_connected_workspace_channel` por `idx_channel_accounts_workspace_channel_status`), ensaie a transição em uma cópia descartável usando [`d1-updates/multiconnection-01-schema-transition.sql`](d1-updates/multiconnection-01-schema-transition.sql) (e [`d1-updates/crm-04-connection-tracking.sql`](d1-updates/crm-04-connection-tracking.sql) para preferências de Tráfego). O ensaio aborta antes de qualquer escrita destrutiva quando há histórico ambíguo e é idempotente na repetição; confirme `PRAGMA foreign_key_check` vazio e `PRAGMA integrity_check` igual a `ok`.

### Reset do D1 Local (pré-lançamento após alteração em `0001_schema.sql`)

Se o banco local já registrou `0001_schema.sql` como aplicada, a CLI não reaplica o arquivo após uma edição. Se os dados locais forem descartáveis, recrie o banco:

```sh
rm -rf .wrangler/state/v3/d1
npm run db:migrate:local
```

---

## Fluxo Remoto (Staging / Produção)

1. **Backup antes de qualquer mudança remota (obrigatório em produção):**
   ```sh
   umask 077
   mkdir -p .wrangler/backups
   npx wrangler d1 export pazo-db --remote --output=".wrangler/backups/pazo-db-$(date +%Y%m%d-%H%M%S).sql"
   ```
   Mantenha a cópia fora do Git e valide a recuperação em um banco isolado, sem reimportar no banco público.
2. **Verificar migrações pendentes:**
   ```sh
   npx wrangler d1 migrations list pazo-db --remote
   ```
3. **Aplicar as migrações pendentes ANTES do deploy do Worker:**
   ```sh
   npm run db:migrate:remote
   ```
   Se `0001_schema.sql` já estiver aplicada, esse comando não atualiza um banco de pré-lançamento com schema antigo. Para dados descartáveis, crie outro banco de homologação, configure o `database_id` correspondente e aplique o schema atual nele. Para manter os dados de teste, ensaie o ajuste em uma cópia e aplique apenas as mudanças necessárias. Não reexecute o schema inteiro no banco existente. Após o lançamento, use migrações numeradas.
4. **Publicar o Worker correspondente:**
   ```sh
   npm run deploy
   ```
   O comando roda `npm run db:check:remote` antes de publicar no alvo padrão: compara tabelas, índices, views e triggers com as migrações locais e bloqueia o deploy se houver divergências. Para verificar sem publicar, execute só `npm run db:check:remote`.
5. **Verificação pós-deploy:**
   - Conferir `/health` retornando `200 ok`;
   - Acompanhar logs em tempo real com `npm run logs`.

O workflow de publicação por tag não aplica migrações por padrão. Na execução manual, `apply_migrations` aplica apenas migrações pendentes. Para publicar os consumidores de DLQ, confirme que `queue_dead_letters` existe no D1 alvo antes de publicar, conforme o [runbook de filas](queue-dead-letters.md).

### Confirmação de atendimento, etapa de qualificação e pagamentos informados

Os scripts abaixo descrevem versões anteriores à adoção de `charges`. Use-os apenas na cópia
de um D1 que ainda precise passar por essas versões no roteiro de conversão. Para um D1 de pré-lançamento com o schema anterior, aplique uma única vez e nesta ordem, antes do deploy, [o ajuste de confirmação de atendimento](d1-updates/agenda-01-attendance-outcome.sql) [o ajuste da etapa de qualificação](d1-updates/crm-01-qualifying-stage.sql), que também marca a etapa "Qualificando" já existente, [o ajuste dos pagamentos informados](d1-updates/crm-02-payment-claims.sql), [o ajuste do ciclo do lead](d1-updates/crm-03-lead-cycle.sql) [o ajuste da volta automática da IA](d1-updates/channels-01-ai-auto-resume.sql) e [o ajuste do Google Agenda](d1-updates/agenda-02-google-calendar.sql). Depois rode `npm run db:check:remote`.

### Atendimento com Claude

Para atualizar um D1 de pré-lançamento que já tem o schema imediatamente anterior a esta entrega,
ensaie os ajustes abaixo em uma cópia do banco e aplique cada arquivo uma única vez no alvo.
O schema consolidado já inclui todos os ajustes para bancos novos.

1. Antes de habilitar a etapa de confiabilidade, aplique [o ajuste de qualificação e circuito](d1-updates/attendance-01-reliability.sql).
2. Antes de habilitar a etapa de ritmo e continuidade, aplique [o ajuste de formato e lotes](d1-updates/attendance-02-continuity.sql).
3. O simulador usa o schema existente de solicitações. A versão que reúne as três etapas requer os dois ajustes antes do deploy.

Confira `PRAGMA foreign_key_check` e rode `npm run db:check:remote` no alvo antes de publicar.
Ative primeiro os canais dos tenants piloto. A digitação do WhatsApp tem habilitação própria na configuração do canal.
A espera adaptativa é aplicada quando o tempo da regra está em branco. Um tempo explícito funciona como ajuste manual e respeita o limite de 90 segundos do lote.

Nos pilotos, acompanhe `ATTENDANCE_FIRST_REPLY`, `ATTENDANCE_OFFER_BLOCKED`, `ATTENDANCE_QUALIFICATION_PENDING`,
`ATTENDANCE_PRICE_BLOCKED`, `ATTENDANCE_CLAUDE_CIRCUIT_OPEN`, `ATTENDANCE_CLAUDE_CIRCUIT_FALLBACK`,
`ATTENDANCE_VOICE_TEXT_FALLBACK` e `WHATSAPP_TYPING_INDICATOR`.
Compare Baixo e Médio em fluxos equivalentes de qualificação e reunião. Registre taxa de conclusão correta,
latência e consumo de tokens em `CLAUDE_USAGE` antes de habilitar mais canais.

### Estrutura das regras e vínculos de canal

Para uma cópia de pré-lançamento que já tenha `rules.objective_type` e
`consultive_channel_rules`, ensaie o [ajuste da estrutura das regras](d1-updates/attendance-03-rule-shape.sql)
em uma transação única. O ajuste preserva IDs, passos, preferências e vínculos. Uma regra
cujo tipo anterior não corresponda aos passos interrompe a transação. Confira esses dados
na cópia antes de reaplicar o ajuste. Compare os vínculos por negócio e canal e rode
`PRAGMA foreign_key_check` após o ensaio. Para bancos com outras diferenças, compare o
schema do alvo e ensaie o conjunto completo de mudanças antes da publicação.

### Perfil do negócio e dados derivados

Em um banco de pré-lançamento que já usa `tenants.business_profile`, ensaie o
[ajuste dos dados do perfil](d1-updates/account-01-business-profile.sql) antes de publicar
a versão que usa o Catálogo e Pessoas. O script converte as respostas de local de atendimento
e entrega em texto. Endereços e instruções que o atendimento escondia ficam guardados como
dados internos. Perfis com JSON inválido ficam disponíveis para correção.

Depois do ensaio, confira o texto que a IA recebe em negócios que atendem a domicílio, oferecem
retirada ou fazem envios. Confira a quantidade de pessoas ativas e a modalidade dos serviços.

### Conferir a migração da Agenda e da Loja

Depois de aplicar os ajustes de schema necessários, execute o
[ajuste dos vínculos já substituídos](d1-updates/attendance-04-unlink-selected.sql) na
cópia do banco. O arquivo solta apenas vínculos de Agenda e Loja que já têm ofertas compartilhadas
e conserva as regras de origem para conferência.

A consulta abaixo lista os vínculos antigos que ainda exigem revisão em Ativação.

```sql
SELECT t.id, t.name, t.vertical, c.channel, r.name AS rule_name
FROM tenants t
JOIN consultive_channel_rules c ON c.tenant_id=t.id
JOIN rules r ON r.id=c.rule_id AND r.tenant_id=t.id
WHERE (t.vertical='agenda' AND NOT EXISTS (
  SELECT 1 FROM agenda_attendance a WHERE a.tenant_id=t.id))
   OR (t.vertical='store' AND NOT EXISTS (
  SELECT 1 FROM store_attendance s WHERE s.tenant_id=t.id))
ORDER BY t.name, t.id, c.channel;
```

Preserve as preferências em `attendance_settings` antes de retirar os vínculos antigos.
Se os canais usavam regras diferentes, escolha qual representa o atendimento compartilhado
na cópia de homologação. Grave a seleção em Ativação e revise cada canal.

### Conversão da base anterior ao Marco 1

Para uma base com o schema de `351afd2`, a conversão tem mais etapas que os ajustes pontuais
acima. Primeiro ensaie a carga em uma cópia isolada. Preserve IDs e compare contagens e vínculos
antes de usar o banco convertido.

- Derive o tipo principal, o modelo de nicho e as ferramentas dos dados antigos do negócio.
  Mova o modo, o estado de prontidão e a confirmação de véspera para `agenda_config`, e a
  seleção de serviços da Agenda para `agenda_attendance`. Aplique a limpeza do perfil depois de
  mover o JSON para `business_profile`.
- Preserve o ID de cada pessoa nas referências existentes de agenda e mantenha o horário associado.
  Preserve a identidade dos contatos (com unicidade por telefone, BSUID e Instagram por negócio)
  e as referências das conversas e dos agendamentos.
- Converta o valor do catálogo em centavos e preserve moeda, disponibilidade e detalhes dos itens.
  Conserve comprovantes, valores, vínculos e o desfecho dos pagamentos informados em `charges`.
- Converta os vínculos e confira as seleções em Ativação: apenas o Consultivo mantém regras de
  qualificação em `rules` e vínculos por canal em `consultive_channel_rules`. Uma regra antiga
  que só respondia dúvidas fornece preferências comuns para `attendance_settings`. Quando
  faltarem serviços ou produtos, deixe o canal pausado até o dono conferir as ofertas.

Confira `PRAGMA foreign_key_check` depois da carga. Compare o schema convertido com
`migrations/0001_schema.sql` e ensaie a ativação e o simulador na cópia.
