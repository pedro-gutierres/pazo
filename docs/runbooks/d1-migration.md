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

### Ensaio da migração de canais (pré-lançamento)

O [script de neutralidade dos canais](../../scripts/migrations/prelaunch-channel-neutrality.sql) parte do schema anterior à Etapa 1. O ensaio usa uma cópia em memória do backup SQL do D1. A importação local deixa as chaves estrangeiras desligadas para acomodar a ordem das tabelas no export. Antes de rodar a migração, liga e verifica as chaves. O trecho abaixo aceita o formato em que o export põe as views depois dos gatilhos e instala as views primeiro, pois há gatilhos `INSTEAD OF` que dependem delas.

```sh
node --input-type=module - .wrangler/backups/pazo-db-AAAAMMDD-HHMMSS.sql <<'EOF'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { compareD1Schemas, D1_SCHEMA_QUERY, expectedD1Schema } from './scripts/d1-schema.mjs';

const sql = readFileSync(process.argv[2], 'utf8');
const triggers = sql.search(/^CREATE TRIGGER /m);
const views = sql.search(/^CREATE VIEW /m);
assert.ok(triggers > 0 && views > triggers && !/^CREATE TRIGGER /m.test(sql.slice(views)));

const copy = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
copy.exec(sql.slice(0, triggers));
copy.exec(sql.slice(views));
copy.exec(sql.slice(triggers, views));
copy.exec('PRAGMA foreign_keys = ON');

const schema = () => copy.prepare(D1_SCHEMA_QUERY).all();
const old = new DatabaseSync(':memory:');
old.exec(readFileSync('tests/fixtures/prelaunch-channel-neutrality-schema.sql', 'utf8'));
const identical = { missing: [], changed: [], unexpected: [] };
assert.deepEqual(compareD1Schemas(old.prepare(D1_SCHEMA_QUERY).all(), schema()), identical);
assert.equal(copy.prepare('PRAGMA foreign_key_check').all().length, 0);

const collisions = copy.prepare(`
  SELECT count(*) AS total FROM (
    SELECT channel_account_id, COALESCE(external_message_id, wa_message_id) AS preserved_id
    FROM messages
    WHERE channel_account_id IS NOT NULL AND COALESCE(external_message_id, wa_message_id) IS NOT NULL
    GROUP BY channel_account_id, preserved_id
    HAVING count(*) > 1
  )
`).get().total;
assert.equal(collisions, 0, 'Há IDs externos que colidem na mesma conta');

const invalidPendingMeta = copy.prepare(`
  SELECT count(*) AS total FROM integration_deliveries
  WHERE kind='meta_capi' AND status='pending' AND CASE WHEN json_valid(payload_json)
    THEN COALESCE(json_extract(payload_json,'$.channel') NOT IN ('whatsapp','instagram'),1)
    ELSE 1 END
`).get().total;
console.log('Entregas Meta pendentes sem canal válido:', invalidPendingMeta);

const children = ['message_attachments', 'attendance_qualification_evidence', 'quote_media', 'agenda_returns'];
const snapshot = () => children.map((table) => copy.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
const sequences = () => copy.prepare('SELECT name,seq FROM sqlite_sequence ORDER BY name').all();
const before = snapshot();
const beforeSequences = sequences();
// Como o D1: uma transação para o arquivo inteiro, desfeita no primeiro erro.
copy.exec('BEGIN');
try {
  copy.exec(readFileSync('scripts/migrations/prelaunch-channel-neutrality.sql', 'utf8'));
  copy.exec('COMMIT');
} catch (error) {
  copy.exec('ROLLBACK');
  throw error;
}
assert.deepEqual(compareD1Schemas(expectedD1Schema(), schema()), identical);
assert.equal(copy.prepare('PRAGMA foreign_key_check').all().length, 0);
assert.ok(JSON.stringify(snapshot()) === JSON.stringify(before), 'As linhas filhas divergiram');
assert.deepEqual(sequences(), beforeSequences);
console.log('Schema, chaves estrangeiras, linhas filhas e contadores conferidos.');
EOF
```

Se a base de origem divergir ou houver colisões no `COALESCE`, interrompa a troca e investigue as linhas na cópia. Se a restrição única rejeitar um ID, o erro desfaz a migração inteira. A análise precisa resolver a identidade das mensagens preservando os dados e seus vínculos.

Na troca de versão, confirme que a fila `pazo-inbox` escoou os jobs antigos sem campo `channel`. Revise também as mensagens retidas na fila de erro antes de reenviar. O backup SQL permite auditar as entregas Meta, e a fila precisa ser conferida separadamente. Para uma entrega Meta pendente sem canal válido, só complete o campo quando a conta, o negócio, a conversa e o destino confirmarem o mesmo canal. Quando o vínculo não puder ser comprovado, o consumidor encerra a entrega como inválida. A migração preserva os dados de `agenda_returns`, inclusive retornos antigos sem conversa persistida.

Nos agendamentos já vinculados, a conversa ou a conta selecionada define o canal, inclusive com a conta desconectada. Para um agendamento antigo marcado como WhatsApp sem vínculo, a migração grava o canal e a conta juntos apenas se o telefone for válido e houver um único WhatsApp conectado no negócio. Isso preserva o envio que a rotina antiga já encaminharia para essa conta. As demais reservas sem vínculo ficam com origem nula.

O arquivo não tem `BEGIN` nem `COMMIT`, porque o D1 recusa transações escritas no SQL: ele mesmo roda o arquivo numa transação e a desfaz no primeiro erro ([importação no D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/)). Por isso a colisão usa `INSERT` simples, sem `OR ROLLBACK`. O ensaio acima e `tests/operations/d1-schema.test.ts` repetem esse comportamento em volta do arquivo. Mantenha `foreign_keys` ligado durante a migração; o `PRAGMA defer_foreign_keys` do início adia a conferência das chaves para o fim da transação.

### Acesso de Cliente (pré-lançamento)

[`prelaunch-viewer-role.sql`](../../scripts/migrations/prelaunch-viewer-role.sql) aceita o acesso `viewer` em `team_members` e `team_invites`. Aplique depois do script de canais, uma única vez e antes de publicar, com backup e ensaio numa cópia. As pessoas, os negócios liberados e os convites são preservados, como confere `tests/operations/d1-schema.test.ts`.

### Excluir negócio (pré-lançamento)

[`prelaunch-business-deletion.sql`](../../scripts/migrations/prelaunch-business-deletion.sql) acrescenta `tenants.deleted_at`, a marca do negócio excluído de vez. Aplique depois do script do acesso de Cliente, uma única vez e antes de publicar a versão que exclui negócios, com backup. Nenhuma linha muda.

### Dois acessos (pré-lançamento)

[`prelaunch-two-roles.sql`](../../scripts/migrations/prelaunch-two-roles.sql) deixa só `admin` e `viewer` em `team_members` e `team_invites`. Quem era `member` passa a `viewer`, e os negócios liberados e os links dos convites são preservados, como confere `tests/operations/d1-schema.test.ts`. Aplique depois do script de excluir negócio, uma única vez e junto da publicação da versão com dois acessos, com backup e ensaio numa cópia.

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
