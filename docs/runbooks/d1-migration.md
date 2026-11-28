# Runbook — Migrações e Schema do Banco D1

## Política Atual (Pré-Lançamento vs. Produção)

- **Pré-lançamento (atual — sem usuários em produção):** todo o schema do Pazo está consolidado em [`migrations/0001_schema.sql`](../../migrations/0001_schema.sql).
- **Após o lançamento em produção:** `migrations/0001_schema.sql` torna-se **imutável** e toda nova alteração deve ser criada como arquivo sequencial `migrations/NNNN_<dominio>_<descricao>.sql` usando [`migrations/migration.sql.template`](../../migrations/migration.sql.template).

---

## Fluxo Local

```sh
# Aplicar migrações no D1 local
npm run db:migrate:local

# Validar schema, tipos, build, docs e testes
npm run typecheck && npm run build && npm run check:docs && npm test
```

### Reset do D1 Local (pré-lançamento após alteração em `0001_schema.sql`)

Se você já tinha um banco local antigo em `.wrangler/state/v3/d1` criado antes da consolidação do `0001_schema.sql`:

```sh
rm -rf .wrangler/state/v3/d1
npm run db:migrate:local
```

---

## Fluxo Remoto (Staging / Produção)

1. **Backup antes de qualquer mudança remota (obrigatório em produção):**
   ```sh
   npx wrangler d1 export pazo-db --remote --output=backup-$(date +%Y%m%d-%H%M%S).sql
   ```
2. **Verificar migrações pendentes:**
   ```sh
   npx wrangler d1 migrations list pazo-db --remote
   ```
3. **Aplicar migrações remotas ANTES do deploy do Worker:**
   ```sh
   npm run db:migrate:remote
   ```
4. **Publicar o Worker correspondente:**
   ```sh
   npm run deploy
   ```
5. **Verificação pós-deploy:**
   - Conferir `/health` retornando `200 ok`;
   - Acompanhar logs em tempo real com `npm run logs`.
