# Runbook — Migrações e Schema do Banco D1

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
