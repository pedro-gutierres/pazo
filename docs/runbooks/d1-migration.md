# Runbook — Migrações e Schema do Banco D1

Execute `npm run db:check` para aplicar o schema em SQLite em memória e verificar as chaves estrangeiras.

## Política (Pré-Lançamento vs. Produção)

- **Pré-lançamento (atual — sem usuários reais):** o ambiente público serve para testes no navegador. Mantenha o schema consolidado em [`migrations/0001_schema.sql`](../../migrations/0001_schema.sql), sem caminhos paralelos de retrocompatibilidade.
- **Após o titular confirmar o lançamento:** congele `migrations/0001_schema.sql`, preserve os dados existentes e use migrações numeradas com [`migrations/migration.sql.template`](../../migrations/migration.sql.template). Antes de criar a primeira, confira o histórico do D1 alvo para não reutilizar números já aplicados.

---

## Fluxo Local

```sh
# Aplicar o schema no D1 local
npm run db:migrate:local

# Validar schema, tipos, build, docs e testes
npm run lint && npm run format:check && npm run typecheck && npm run build && npm run check:docs && npm test
```

### Reset do D1 local (pré-lançamento após edição em `0001_schema.sql`)

Se o banco local já registrou `0001_schema.sql` como aplicada, a CLI não reaplica o arquivo após uma edição. Para dados descartáveis, recrie o banco local:

```sh
rm -rf .wrangler/state/v3/d1
npm run db:migrate:local
```

---

## Fluxo Remoto

1. **Backup antes de qualquer mudança remota (obrigatório):**
   ```sh
   umask 077
   mkdir -p .wrangler/backups
   npx wrangler d1 export pazo-db --remote --output=".wrangler/backups/pazo-db-$(date +%Y%m%d-%H%M%S).sql"
   ```
   Mantenha a cópia fora do Git e valide a recuperação em cópia isolada, sem reimportar sobre o banco remoto.
2. **Verificar migrações pendentes:**
   ```sh
   npx wrangler d1 migrations list pazo-db --remote
   ```
3. **Aplicar migrações pendentes antes do deploy do Worker:**
   ```sh
   npm run db:migrate:remote
   ```
   Se `0001_schema.sql` já foi aplicada, esse comando não reaplica edições nesse arquivo. Em pré-lançamento, ensaie qualquer ajuste pontual em uma cópia isolada do backup antes de aplicar no banco alvo, ou provisione um banco novo para dados descartáveis.
4. **Publicar o Worker:**
   ```sh
   npm run deploy
   ```
   O `predeploy` roda `npm run db:check:remote` antes de publicar: compara tabelas, índices, views e triggers do banco remoto com as migrações locais e bloqueia o deploy se houver divergências. Para apenas conferir sem publicar, execute `npm run db:check:remote`.
5. **Verificação pós-deploy:**
   - Conferir `GET /health` retornando `200 ok`;
   - Acompanhar logs em tempo real com `npm run logs`.

O workflow de publicação por tag não aplica migrações por padrão. Na execução manual, `apply_migrations` aplica apenas migrações pendentes. Para os consumidores de DLQ, confirme que `queue_dead_letters` existe no D1 alvo conforme o [runbook de filas](queue-dead-letters.md).
