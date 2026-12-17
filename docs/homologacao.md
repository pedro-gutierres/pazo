# Homologação externa pendente

Itens externos ainda **não testados** contra provedores reais.

1. **Ambiente isolado de homologação — não testado.** Provisionar Worker, D1, R2 e filas separados do ambiente principal (`pazo` / `pazo-db`) e validar a captura das duas filas de falhas (DLQs) e o painel `/admin` em ambiente isolado.
2. **Meta (WhatsApp, Instagram, CAPI e Follow-up real) — não testado.** Conectar 2+ números WhatsApp (na mesma WABA e em WABAs distintas) e 2+ perfis Instagram reais de teste, testar entrada Click-to-WhatsApp e Click-to-Instagram Direct, confirmar envio real de evento no Gerenciador de Eventos (CAPI) e validar envios reais de Follow-up em aparelho destinatário autorizado (texto dentro de 24h e modelo `APPROVED` após 24h).
3. **Mercado Pago (fluxo OAuth e pagamento ponta a ponta) — não testado.** Conectar vendedor de teste em Configurações → Recebimentos, gerar Pix direto em Pedidos e link do Checkout Pro em Orçamentos/Agenda, confirmar pagamento com comprador de teste e validar cancelamento por vencimento. *(Apenas a rejeição `401` de aviso sem assinatura foi validada.)*
4. **Google Agenda (fluxo OAuth e sincronização real) — não testado.** Conectar conta Google de teste em Conexões ou Equipe, validar bloqueio de horários ocupados no Pazo, criação/remarcação/cancelamento automático de eventos no Google e desconexão preservando eventos criados.
