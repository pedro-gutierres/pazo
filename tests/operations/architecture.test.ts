import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Catraca de arquitetura: transforma as regras do AGENTS.md em verificações automáticas.
// Os máximos só podem cair. Ao corrigir uma violação, baixe o máximo correspondente no mesmo
// commit; o teste também falha quando a contagem fica abaixo do máximo, para a folga não
// ser reaproveitada depois.
const MAX = {
  domainDeepImports: 301,
  sharedImportsDomain: 24,
  sqlOutsideRepos: 48,
  clientImportsWorker: 38,
  routesImportRepos: 7,
  clinicVocabulary: 0,
  portugueseIdentifiers: 0,
  silentListLimits: 0,
  largeFiles: 0,
};

type MetricKey = keyof typeof MAX;

interface Finding {
  file: string;
  line: number;
  detail: string;
}

const RULES: Record<MetricKey, string> = {
  domainDeepImports:
    'AGENTS.md (Mapa dos domínios): use o index.ts do domínio como fronteira pública; não importe módulos internos de outro domínio.',
  sharedImportsDomain:
    'AGENTS.md (Mapa dos domínios): src/shared/ é infraestrutura transversal e não pode importar domínios, routes, views, client ou db.ts.',
  sqlOutsideRepos:
    'AGENTS.md (Mapa dos domínios): persistência SQL/D1 (.prepare, .batch, .exec) deve ficar nos arquivos *-repo.ts.',
  clientImportsWorker:
    'AGENTS.md (Mapa dos domínios): src/client/ deve importar apenas contratos (*-contract.ts) ou módulos puros de src/shared/, nunca módulos internos ou index.ts de domínios do Worker.',
  routesImportRepos:
    'AGENTS.md (Regra 5 — Rotas finas): src/routes/ delega ao domínio e não importa *-repo.ts diretamente.',
  clinicVocabulary:
    'AGENTS.md (Regra 2) e docs/architecture.md (Vocabulário): termos proibidos do glossário (patient, procedure, contact_wa_id, is_paused, last_message, sender_type, idx_messages_conversa, clínica legada) não podem crescer.',
  portugueseIdentifiers:
    'AGENTS.md (Fluxo de trabalho — Idioma): status de agendamento e slugs do Funil devem ser identificadores em inglês.',
  silentListLimits:
    'AGENTS.md (Listas sem corte silencioso): todo LIMIT > 1 em SQL deve paginar, informar o total ou estar justificado em LIMIT_EXCEPTIONS.',
  largeFiles:
    'AGENTS.md (Coesão de arquivos): arquivos de src/ acima de 600 linhas precisam estar justificados em LARGE_FILE_EXCEPTIONS.',
};

const BUSINESS_DOMAINS = new Set([
  'account',
  'agenda',
  'attendance',
  'billing',
  'catalog',
  'channels',
  'crm',
  'rules',
  'support',
]);

const LIMIT_EXCEPTIONS: ReadonlyArray<{
  file: string;
  limit: number;
  occurrences: number;
  reason: string;
}> = [
  {
    file: 'src/billing/plan-reconciliation.ts',
    limit: 5,
    occurrences: 5,
    reason: 'Lote de rotina periódica de reconciliação de planos.',
  },
  {
    file: 'src/billing/stripe-webhook.ts',
    limit: 5,
    occurrences: 1,
    reason: 'Lote de reprocessamento da inbox de webhooks da Stripe.',
  },
  {
    file: 'src/billing/stripe-session-sync.ts',
    limit: 5,
    occurrences: 1,
    reason: 'Lote de rotina periódica de sincronização de sessões Stripe.',
  },
  {
    file: 'src/billing/offer-migrations.ts',
    limit: 100,
    occurrences: 2,
    reason:
      'Listas administrativas de migrações de oferta e revisões pendentes (/api/admin/billing).',
  },
  {
    file: 'src/billing/offer-migrations.ts',
    limit: 10,
    occurrences: 1,
    reason: 'Lote de rotina periódica de envio de avisos de migração.',
  },
  {
    file: 'src/channels/core/dead-letters.ts',
    limit: 10,
    occurrences: 1,
    reason:
      'Amostra recente de falhas em fila no painel de superadmin (acompanhada da contagem total).',
  },
  {
    file: 'src/channels/core/reply-context.ts',
    limit: 20,
    occurrences: 1,
    reason: 'Janela de contexto das últimas 20 mensagens enviada ao motor de IA.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    limit: 101,
    occurrences: 1,
    reason: 'Paginação N+1 das mensagens do WhatsApp.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    limit: 100,
    occurrences: 2,
    reason: 'Janela das 100 mensagens mais recentes e seus anexos no Instagram.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    limit: 51,
    occurrences: 1,
    reason: 'Paginação N+1 da lista de conversas por canal.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence.ts',
    limit: 12,
    occurrences: 1,
    reason: 'Lote de rotina de sincronização/alertas de coexistência WhatsApp.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence.ts',
    limit: 200,
    occurrences: 1,
    reason: 'Lote de rotina de limpeza de batches expirados de importação.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence.ts',
    limit: 30,
    occurrences: 1,
    reason: 'Busca incremental de contatos (autocomplete com filtro digitado).',
  },
  {
    file: 'src/attendance/simulation.ts',
    limit: 1000,
    occurrences: 2,
    reason: 'Lote de rotina de purga de tentativas e requisições antigas de simulação.',
  },
  {
    file: 'src/support/store.ts',
    limit: 100,
    occurrences: 1,
    reason: 'Lote de rotina de purga de conversas antigas do suporte.',
  },
  {
    file: 'src/support/store.ts',
    limit: 1000,
    occurrences: 1,
    reason: 'Lote de rotina de purga de tentativas antigas do suporte.',
  },
  {
    file: 'src/crm/tracking-repo.ts',
    limit: 10,
    occurrences: 1,
    reason: 'Vendas recentes na conversa, acompanhadas do total em count(*).',
  },
  {
    file: 'src/crm/crm-repo.ts',
    limit: 50,
    occurrences: 1,
    reason: 'Paginação com OFFSET do pipeline do Funil.',
  },
  {
    file: 'src/crm/tracking-settings-repo.ts',
    limit: 30,
    occurrences: 1,
    reason: 'Histórico recente de entregas de integração com total em count(*) OVER ().',
  },
  {
    file: 'src/crm/followup-processing.ts',
    limit: 8,
    occurrences: 1,
    reason: 'Janela de contexto das últimas 8 mensagens para geração de follow-up.',
  },
  {
    file: 'src/crm/followup-processing.ts',
    limit: 100,
    occurrences: 1,
    reason: 'Lote de rotina de recuperação de leases expirados do follow-up.',
  },
  {
    file: 'src/crm/followup-processing.ts',
    limit: 15,
    occurrences: 1,
    reason: 'Lote de rotina de disparo da fila de follow-up.',
  },
  {
    file: 'src/crm/followup-processing.ts',
    limit: 1000,
    occurrences: 1,
    reason: 'Lote de rotina de purga de jobs antigos de follow-up.',
  },
  {
    file: 'src/crm/followup-repo.ts',
    limit: 30,
    occurrences: 1,
    reason: 'Auditoria recente do follow-up com total em count(*) OVER ().',
  },
  {
    file: 'src/crm/payment-claims-repo.ts',
    limit: 100,
    occurrences: 1,
    reason: 'Lista de pagamentos informados pendentes com total em count(*) OVER ().',
  },
  {
    file: 'src/crm/integration-deliveries.ts',
    limit: 1000,
    occurrences: 1,
    reason: 'Lote de rotina de purga de entregas antigas de integração.',
  },
];

const LARGE_FILE_EXCEPTIONS: ReadonlyArray<{ file: string; reason: string }> = [
  { file: 'src/client/business/business-screen.tsx', reason: 'A dividir por seção na Fase 4.3.' },
  { file: 'src/client/agenda/agenda-screen.tsx', reason: 'A dividir por seção/modal na Fase 4.3.' },
  { file: 'src/attendance/engine.ts', reason: 'A dividir por etapa do motor na Fase 4.3.' },
  { file: 'src/client/catalog/catalog-screen.tsx', reason: 'A dividir por seção na Fase 4.3.' },
  { file: 'src/client/chat-page.ts', reason: 'A dividir por responsabilidade na Fase 4.3.' },
  { file: 'src/client/agenda-page.ts', reason: 'A dividir por responsabilidade na Fase 4.3.' },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence.ts',
    reason: 'A dividir em importação, sincronização e contatos na Fase 4.3.',
  },
  { file: 'src/client/crm/followup-screen.tsx', reason: 'A dividir por seção na Fase 4.3.' },
  { file: 'src/client/overview/overview-screen.tsx', reason: 'A dividir por seção na Fase 4.3.' },
  {
    file: 'src/channels/whatsapp/whatsapp-replies-repo.ts',
    reason: 'Repositório consolidado da fila de respostas WhatsApp; revisar na Fase 4.3.',
  },
  { file: 'src/client/support-panel.ts', reason: 'A migrar/dividir nas Fases 4.3 e 5.' },
  {
    file: 'src/client/agenda/professionals-screen.tsx',
    reason: 'A dividir por seção/modal na Fase 4.3.',
  },
  { file: 'src/billing/offer-migrations.ts', reason: 'A dividir ao extrair SQL na Fase 3.5/4.3.' },
  { file: 'src/client/auth-pages.ts', reason: 'A migrar para componentes Preact na Fase 5.4.' },
  {
    file: 'src/client/rules/rule-config-fields.tsx',
    reason: 'Campos de configuração dos 4 objetivos; revisar na Fase 4.3.',
  },
  { file: 'src/attendance/reply-engine.ts', reason: 'A dividir por etapa na Fase 4.3.' },
  { file: 'src/client/chat/chat-screen.tsx', reason: 'A dividir por seção na Fase 4.3.' },
  { file: 'src/routes/agenda.ts', reason: 'A enxugar para o domínio na Fase 4.1.' },
  { file: 'src/client/ui.ts', reason: 'A dividir/substituir na Fase 5.' },
];

const LARGE_FILE_LINE_LIMIT = 600;

function walkFiles(dir: string, extensions: readonly string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walkFiles(full, extensions);
      return extensions.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
    })
    .sort();
}

function stripCommentsPreserveLines(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

function extractRelativeImports(stripped: string): Array<{ spec: string; line: number }> {
  const out: Array<{ spec: string; line: number }> = [];
  const re = /(?:^|[^\w$])(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/gm;
  for (const match of stripped.matchAll(re)) {
    out.push({ spec: match[1], line: lineAt(stripped, match.index ?? 0) });
  }
  return out;
}

function resolveImportToSrc(file: string, spec: string): string {
  return path
    .relative('src', path.resolve(path.dirname(file), spec))
    .replace(/\\/g, '/')
    .replace(/\.(?:tsx?|mjs|js)$/, '');
}

function collectMetrics() {
  const srcFiles = walkFiles('src', ['.ts', '.tsx']);
  const migrationFiles = walkFiles('migrations', ['.sql']);

  const findings: Record<MetricKey, Finding[]> = {
    domainDeepImports: [],
    sharedImportsDomain: [],
    sqlOutsideRepos: [],
    clientImportsWorker: [],
    routesImportRepos: [],
    clinicVocabulary: [],
    portugueseIdentifiers: [],
    silentListLimits: [],
    largeFiles: [],
  };

  const limitCounts = new Map<string, number>();
  const largeFileSeen = new Set<string>();

  for (const file of srcFiles) {
    const normalizedFile = file.replace(/\\/g, '/');
    const relFromSrc = path.relative('src', file).replace(/\\/g, '/');
    const topDir = relFromSrc.split('/')[0];
    const raw = fs.readFileSync(file, 'utf8');
    const stripped = stripCommentsPreserveLines(raw);
    const isDts = normalizedFile.endsWith('.d.ts');

    // 1. Imports
    for (const imp of extractRelativeImports(stripped)) {
      const target = resolveImportToSrc(file, imp.spec);
      const targetTop = target.split('/')[0];
      const isDomainIndex = target === targetTop || target === `${targetTop}/index`;
      const isContract = /(?:^|\/)(?:.*-contract|contract)$/.test(target);

      if (BUSINESS_DOMAINS.has(targetTop) && topDir !== targetTop && !isDomainIndex) {
        if (!(topDir === 'client' && isContract)) {
          findings.domainDeepImports.push({
            file: normalizedFile,
            line: imp.line,
            detail: `importa '${target}' em vez de '${targetTop}'`,
          });
        }
      }

      if (
        topDir === 'shared' &&
        (BUSINESS_DOMAINS.has(targetTop) ||
          targetTop === 'routes' ||
          targetTop === 'views' ||
          targetTop === 'client' ||
          target === 'db')
      ) {
        findings.sharedImportsDomain.push({
          file: normalizedFile,
          line: imp.line,
          detail: `shared importa '${target}'`,
        });
      }

      if (topDir === 'client' && targetTop !== 'client') {
        const allowedClientTarget =
          isContract || targetTop === 'shared' || target === 'views/inbox/pz-classes';
        if (!allowedClientTarget) {
          findings.clientImportsWorker.push({
            file: normalizedFile,
            line: imp.line,
            detail: `painel importa '${target}' (não é *-contract.ts)`,
          });
        }
      }

      if (topDir === 'routes' && /-repo$/.test(target)) {
        findings.routesImportRepos.push({
          file: normalizedFile,
          line: imp.line,
          detail: `rota importa repositório '${target}'`,
        });
      }
    }

    // 2. SQL fora de *-repo.ts
    if (!isDts && !normalizedFile.endsWith('-repo.ts')) {
      const sqlMatch = /\.(?:prepare|batch|exec)\s*\(/.exec(stripped);
      if (sqlMatch) {
        const totalCalls = stripped.match(/\.(?:prepare|batch|exec)\s*\(/g)?.length ?? 1;
        findings.sqlOutsideRepos.push({
          file: normalizedFile,
          line: lineAt(stripped, sqlMatch.index),
          detail: `${totalCalls} chamada(s) D1 fora de *-repo.ts`,
        });
      }
    }

    // 3. LIMIT numérico > 1 em SQL
    if (!isDts) {
      for (const match of stripped.matchAll(/\bLIMIT\s+(\d+)\b/g)) {
        const limit = Number(match[1]);
        if (limit <= 1) continue;
        const key = `${normalizedFile}#${limit}`;
        limitCounts.set(key, (limitCounts.get(key) ?? 0) + 1);
        const allowed = LIMIT_EXCEPTIONS.find(
          (item) => item.file === normalizedFile && item.limit === limit,
        );
        if (!allowed) {
          findings.silentListLimits.push({
            file: normalizedFile,
            line: lineAt(stripped, match.index ?? 0),
            detail: `LIMIT ${limit} sem exceção justificada`,
          });
        }
      }
    }

    // 4. Arquivos acima de 600 linhas
    const lines = raw.split('\n').length;
    if (lines > LARGE_FILE_LINE_LIMIT) {
      largeFileSeen.add(normalizedFile);
      if (!LARGE_FILE_EXCEPTIONS.some((item) => item.file === normalizedFile)) {
        findings.largeFiles.push({
          file: normalizedFile,
          line: lines,
          detail: `${lines} linhas (limite ${LARGE_FILE_LINE_LIMIT})`,
        });
      }
    }
  }

  // 5. Vocabulário proibido pelo glossário (docs/architecture.md#vocabulário) e identificadores em PT-BR
  // Exclui termos legítimos do módulo de saúde (clinical_rules, "regras clínicas", "fotos clínicas",
  // "estética clínica", "psicóloga clínica"), o exemplo multi-segmento "salão, clínica, estúdio",
  // o adjetivo "experiente e paciente" no suporte e o padrão de redação de PII em text.ts.
  const clinicRe =
    /patient|procedure|\bcontact_wa_id\b|\bis_paused\b|\blast_message(?:_at)?\b|\bsender_type\b|\bidx_messages_conversa\b|\bworkspaceId\b|clinica-sorriso|dados da cl[ií]nica|(?<!experiente e )\bpacientes?\b(?!\|contato\|cliente)/gi;
  const ptIdRe =
    /(?<![A-Za-z0-9_])['"](?:pre_agendado|agendado|confirmado|concluido|nao_compareceu|cancelado|novo|qualificando|fechado|perdido)['"]/g;

  for (const file of [...srcFiles, ...migrationFiles]) {
    const normalizedFile = file.replace(/\\/g, '/');
    const raw = fs.readFileSync(file, 'utf8');
    for (const match of raw.matchAll(clinicRe)) {
      findings.clinicVocabulary.push({
        file: normalizedFile,
        line: lineAt(raw, match.index ?? 0),
        detail: `termo '${match[0]}'`,
      });
    }
    for (const match of raw.matchAll(ptIdRe)) {
      findings.portugueseIdentifiers.push({
        file: normalizedFile,
        line: lineAt(raw, match.index ?? 0),
        detail: `identificador ${match[0]}`,
      });
    }
  }

  return { findings, limitCounts, largeFileSeen };
}

const audit = collectMetrics();

for (const key of Object.keys(MAX) as MetricKey[]) {
  test(`Catraca de arquitetura: ${key} não passa de ${MAX[key]}`, () => {
    const list = audit.findings[key];
    const total = list.length;
    const sample = list
      .slice(0, 12)
      .map((item) => `${item.file}:${item.line} — ${item.detail}`)
      .join('\n  ');
    assert.ok(
      total <= MAX[key],
      `${RULES[key]}\n${key} subiu para ${total} (máximo ${MAX[key]}). Ocorrências:\n  ${sample}`,
    );
    assert.equal(
      total,
      MAX[key],
      `${key} caiu para ${total}: baixe MAX.${key} para ${total} em tests/operations/architecture.test.ts neste mesmo commit.`,
    );
  });
}

test('Catraca de arquitetura: toda exceção em LIMIT_EXCEPTIONS ainda corresponde ao código', () => {
  const stale: string[] = [];
  for (const exception of LIMIT_EXCEPTIONS) {
    const actual = audit.limitCounts.get(`${exception.file}#${exception.limit}`) ?? 0;
    if (actual !== exception.occurrences) {
      stale.push(
        `${exception.file} (LIMIT ${exception.limit}): esperado ${exception.occurrences}, encontrado ${actual}`,
      );
    }
  }
  assert.deepEqual(
    stale,
    [],
    `Atualize LIMIT_EXCEPTIONS em tests/operations/architecture.test.ts:\n  ${stale.join('\n  ')}`,
  );
});

test('Catraca de arquitetura: toda exceção em LARGE_FILE_EXCEPTIONS ainda passa de 600 linhas', () => {
  const stale = LARGE_FILE_EXCEPTIONS.filter((item) => !audit.largeFileSeen.has(item.file)).map(
    (item) => item.file,
  );
  assert.deepEqual(
    stale,
    [],
    `Remova de LARGE_FILE_EXCEPTIONS os arquivos que já ficaram <= ${LARGE_FILE_LINE_LIMIT} linhas:\n  ${stale.join('\n  ')}`,
  );
});

test('Catraca de arquitetura: Worker e painel compilam em TypeScript estrito', () => {
  const base = JSON.parse(fs.readFileSync('tsconfig.base.json', 'utf8')) as {
    compilerOptions?: { strict?: boolean; noUncheckedIndexedAccess?: boolean };
  };
  assert.equal(base.compilerOptions?.strict, true, 'tsconfig.base.json deve manter strict: true');
  assert.equal(
    base.compilerOptions?.noUncheckedIndexedAccess,
    true,
    'tsconfig.base.json deve manter noUncheckedIndexedAccess: true',
  );
  for (const file of ['tsconfig.json', 'tsconfig.client.json']) {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      extends?: string;
      compilerOptions?: {
        strict?: boolean;
        noImplicitAny?: boolean;
        noUncheckedIndexedAccess?: boolean;
      };
    };
    assert.equal(cfg.extends, './tsconfig.base.json', `${file} deve estender tsconfig.base.json`);
    assert.notEqual(cfg.compilerOptions?.strict, false, `${file} não pode desligar strict`);
    assert.notEqual(
      cfg.compilerOptions?.noImplicitAny,
      false,
      `${file} não pode desligar noImplicitAny`,
    );
    assert.notEqual(
      cfg.compilerOptions?.noUncheckedIndexedAccess,
      false,
      `${file} não pode desligar noUncheckedIndexedAccess`,
    );
  }
});
