# Runbook: Mercado Pago (aplicação, segredos e testes)

Como o Pazo usa o Mercado Pago, o que precisa estar configurado no painel de desenvolvedores e
como testar sem dinheiro de verdade.

## Como funciona

- **Uma aplicação só, a do Pazo.** Ela não recebe dinheiro: é a "porta" pela qual cada negócio
  autoriza o Pazo a cobrar em nome dele.
- **Cada negócio conecta a própria conta** em Conexões (login do Mercado Pago, OAuth com PKCE).
  O Pazo guarda o acesso dessa conta criptografado e renova sozinho. O dinheiro cai direto na
  conta do negócio; o Pazo não cobra taxa por venda.
- **Cobrança:** com o token do negócio, o Pazo cria uma order na API de Orders:
  - **Pedidos (comida, loja de bairro):** Pix direto, com o e-mail do cliente. O copia e cola
    vai na conversa e vale 30 minutos.
  - **Orçamentos e sinal da Agenda:** link do Checkout Pro (Pix e cartão), que vale 24 horas.
- **Confirmação:** o Mercado Pago avisa num endereço único do Pazo. O Pazo confere a
  assinatura, relê a order com o token do negócio e só confirma se a conta, o valor e a moeda
  batem. O aviso sozinho nunca confirma nada.
- **Teste ou de verdade:** não existe modo de teste no código. Quem decide é a conta conectada:
  vendedor de teste gera orders de teste (`ORDTST…`); conta real gera orders reais.

## O que configurar na aplicação (painel de desenvolvedores)

| Onde | Valor |
|---|---|
| Conta dona da aplicação | Conta **real** do Pazo (de preferência a da empresa). Aplicação criada dentro de conta de teste não cria usuários de teste nem simula pagamento, e não serve para produção. |
| Nome | `Pazo`: é o nome que o dono do negócio vê ao autorizar. |
| Produto | Checkout Pro com API de Orders (a mesma aplicação faz o Pix direto). |
| URL de redirecionamento (OAuth) | `https://pazo.dev/integrations/mercadopago/callback` |
| Webhooks → URL (modo produtivo e de teste) | `https://pazo.dev/integrations/mercadopago/webhook` |
| Webhooks → eventos | **Order (Mercado Pago)** e **Vinculação de aplicações** (`mp-connect`) |
| Webhooks → assinatura secreta | vira o segredo `MP_WEBHOOK_SECRET` |
| Credenciais de produção | Ativadas (o painel pede os dados do negócio e do site). |

## Segredos do Worker

| Segredo | De onde vem |
|---|---|
| `MP_CLIENT_ID` | Número da aplicação (App ID) |
| `MP_CLIENT_SECRET` | Credenciais de produção → Client Secret |
| `MP_WEBHOOK_SECRET` | Webhooks → assinatura secreta |
| `MP_PLATFORM_ID` (opcional) | Programa de Parcerias para plataformas (`mercadopago.com.br/partners/platforms`); vai no cabeçalho `X-Platform-Id` de cada order |

```bash
npx wrangler secret put MP_CLIENT_ID
npx wrangler secret put MP_CLIENT_SECRET
npx wrangler secret put MP_WEBHOOK_SECRET
npx wrangler secret put MP_PLATFORM_ID
```

Trocar de **aplicação** exige que todo negócio conecte o Mercado Pago de novo (os acessos
guardados pertencem à aplicação antiga). Trocar só o secret ou a assinatura não derruba as
ligações; detalhes em [rotação de segredos](rotate-secrets.md).

## Qualidade da integração (o que vai em cada order)

O Mercado Pago dá nota à integração pela order criada. O Pazo manda:

- **Itens:** cada produto do pedido com `title`, `description` (sabores, adicionais ou
  observação), `category_id` (`others` para pedido, `services` para orçamento e horário),
  `quantity` e `unit_price`, mais a linha "Entrega" quando há taxa. Quando os itens não somam o
  valor cobrado (sinal, encomenda com entrada) vai um item só com o nome da cobrança.
- **Comprador:** e-mail, nome e sobrenome (do nome dado na conversa) e
  `additional_info["payer.registration_date"]` (quando o contato apareceu no negócio). O CPF não
  é pedido ao cliente.
- **Link (Checkout Pro):** `config.statement_descriptor` com o nome do negócio (sem acento, em
  maiúsculas, até 13 letras) e `config.online` com as páginas de volta
  `https://pazo.dev/pagamento/concluido`, `/nao-concluido` e `/pendente` (`auto_return:
  approved`). As páginas só mandam o cliente voltar para a conversa; a confirmação vem sempre do
  aviso.
- **Plataforma:** `X-Platform-Id` quando `MP_PLATFORM_ID` existe.
- **Desvinculação:** com o tópico `mp-connect` assinado, quando o vendedor tira o acesso do Pazo
  na conta dele, os negócios ligados a essa conta passam a pedir reconexão em Conexões.

O Pix direto não tem fatura de cartão nem página de volta: para medir esses dois itens, avalie
uma order de link (Orçamentos ou sinal da Agenda). O SDK oficial não é usado: o Worker chama a
API de Orders direto, com nova tentativa e chave de idempotência.

## Testar sem dinheiro de verdade

1. Com a ferramenta do Mercado Pago conectada na conta **dona da aplicação**, criar um vendedor
   e um comprador de teste para ela (só assim o Mercado Pago aceita simular pagamento).
2. Conectar o **vendedor de teste** no negócio de teste (Conexões → Mercado Pago, login normal).
3. Pedir no Pix pela conversa de teste e conferir o e-mail pedido, o copia e cola e o pedido em
   "Esperando pagamento".
4. Simular a order como paga (`simulate_test_order_status`, `approved`) e conferir o pedido em
   "Novos", "Pago pelo Mercado Pago" e o aviso na conversa.
5. Link (Orçamentos/Agenda): pagar logado como comprador de teste, com saldo ou cartão de teste.

## Testes pendentes

- [x] Pix **vencido**: pedido cancelado e "O Pix venceu" na conversa (Pedido #9, Forneria, 09/12/2026).
- [x] Pix **real** de R$ 1,00 confirmado de ponta a ponta em 09/12/2026 (Pedido #17, Forneria,
      conta real conectada): Pix gerado, pago pelo banco, aviso recebido, pedido em "Novos" e
      confirmação ao cliente em menos de 1 minuto.
- Com vendedor de teste, o Pix direto volta 402 `failed` ("The following transactions failed"),
  mesmo com `first_name` APRO e e-mail de comprador de teste. Teste com conta real e valor baixo.
