# ADR 0002 — Criptografia AES-GCM de Tokens por Tenant com Chave Dedicada

- **Status:** Aceito
- **Data:** 2026-11-27

## Contexto

O Pazo armazena credenciais de terceiros por negócio (access tokens da Meta Cloud API / Instagram Graph API, tokens de CAPI, segredos de webhooks de saída e PINs de registro do WhatsApp). Um vazamento do banco D1 ou de backups não pode expor credenciais utilizáveis.

## Decisão

Criptografar todos os tokens de tenant em repouso utilizando **Web Crypto API (AES-GCM 256 bits)** com IV aleatório de 96 bits por valor gravado e envelope versionado `enc:v1:<iv_b64url>:<ciphertext_b64url>`, utilizando a chave dedicada `TOKEN_ENCRYPTION_KEY` separada da chave de assinatura de sessões `AUTH_SECRET`.

## Consequências

### Positivas
- Rotacionar `AUTH_SECRET` (para invalidar sessões em caso de incidente) não invalida os tokens criptografados dos canais conectados.
- Formato versionado (`enc:v1:`) permite rotação futura de chave ou algoritmo com rastreabilidade clara.

### Negativas / Trade-offs
- `TOKEN_ENCRYPTION_KEY` precisa ser gerenciada com cuidado e backup seguro; a perda da chave exige reconexão OAuth dos canais. Consulte o [runbook de rotação de segredos](../runbooks/rotate-secrets.md).
