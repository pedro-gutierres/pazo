# Webhooks de saída

O Pazo envia um `POST` JSON ao destino HTTPS configurado no workspace. Cadastre os eventos na tela **Tráfego & Integrações**.

```json
{
  "event": "conversion.recorded",
  "event_id": "pazo_evt_conversion:...",
  "occurred_at": "2026-11-19T15:00:00Z",
  "workspace_id": "workspace_123",
  "conversation_id": "conversation_123",
  "data": {
    "conversion_id": "conversion_123",
    "value": 250.50,
    "value_cents": 25050,
    "currency": "BRL",
    "channel": "whatsapp",
    "attribution": {
      "source": "meta_ctwa",
      "source_label": null,
      "campaign_label": null,
      "ad_source_id": "1234567890"
    }
  }
}
```

| Evento | Campos específicos em `data` |
| --- | --- |
| `lead.created` | Canal e atribuição da conversa |
| `ai.handoff` | Canal e atribuição da conversa |
| `appointment.created`, `appointment.confirmed` | `appointment_id`, `scheduled_at`, `status` |
| `conversion.recorded` | `conversion_id`, `value`, `value_cents`, `currency` |
| `webhook.test` | `test: true` |

`conversation_id`, `data.channel` e `data.attribution` acompanham eventos vinculados a uma conversa. A atribuição pode ter valor nulo para uma conversa sem origem registrada. Agendamentos iniciados pela agenda podem chegar sem conversa vinculada.

Para uma nova conversa do Instagram, `lead.created` é emitido na primeira mensagem registrada. `data.attribution.source` usa `meta_instagram` quando a mensagem veio de um anúncio Click to Instagram Direct, `text_rule` quando casa com uma regra de texto e `organic` quando a origem é orgânica. Um anúncio identificado depois atualiza a origem da conversa.

O cabeçalho `X-Pazo-Event` repete o tipo de evento. Use `X-Pazo-Delivery-Id` como chave de deduplicação no receptor, pois uma entrega pode ser repetida após uma falha temporária. Responda com HTTP 2xx após receber ou registrar a entrega. O Pazo tenta novamente após 1, 2 e 4 minutos em caso de timeout, erro de rede ou resposta HTTP 408, 429 ou 5xx.

Quando um segredo estiver configurado, calcule HMAC-SHA256 com esse segredo sobre os bytes originais do corpo, antes de decodificar ou reformatar o JSON. Compare o resultado hexadecimal, com o prefixo `sha256=`, ao valor de `X-Pazo-Signature` usando uma comparação em tempo constante.
