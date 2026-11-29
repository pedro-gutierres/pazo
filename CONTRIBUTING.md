# Guia de Contribuição — Pazo

Obrigado por contribuir com o Pazo. Este guia resume o padrão de ambiente, organização de código, testes e Pull Requests do repositório.

## Ambiente Local

1. Utilize **Node.js 24+** (`nvm use`, conforme [`.nvmrc`](.nvmrc)).
2. Instale dependências com `npm install`.
3. Crie `.dev.vars` a partir de [`.dev.vars.example`](.dev.vars.example).
4. Aplique o schema local com `npm run db:migrate:local`.
5. Rode `npm run dev` para compilar os assets (`public/js/`, `public/css/tailwind.css`) e iniciar o Worker.

## Convenções de Código e Arquitetura

- Siga rigorosamente o mapa de domínios e regras de ouro em [`AGENTS.md`](AGENTS.md).
- **Nunca** versione artefatos de build (`public/js/` ou `public/css/tailwind.css`).
- Agrupe as suítes pelo domínio que exercitam e os helpers em `tests/helpers/`. `scripts/run-tests.mjs` descobre automaticamente `tests/**/*.test.ts`.
- `skills-lock.json` na raiz é gerenciado pela CLI `skills` para skills locais em `.agents/` — não mova esse arquivo para dentro de `.agents/`.

## Padrão de Commits e Idioma

- **Idioma:** documentação, mensagens de interface e mensagens de commit em **português (PT-BR)**.
- **Formato recomendado (Conventional Commits):** `<tipo>(<domínio>): <descrição curta no imperativo>`
  - Exemplos: `fix(auth): adiciona rate limiting no login`, `feat(channels): adiciona consumidor de DLQ`, `docs(readme): alinha instruções de migração D1`, `chore(repo): remove bundles gerados do Git`.

## Checklist Obrigatório Antes do PR

```sh
npm run lint && npm run format:check && npm run typecheck && npm run build && npm run check:docs && npm test
```

- [ ] Todos os comandos acima passam localmente sem erros.
- [ ] Alterações de comportamento incluem testes automatizados correspondentes.
- [ ] Documentação (`README.md`, `AGENTS.md`, `docs/`) atualizada caso contratos, variáveis ou schema tenham mudado.
