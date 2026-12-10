# Runbook: Google Agenda (cliente OAuth, segredos e testes)

Como o Pazo usa o Google Agenda, o que precisa estar configurado no Google Cloud e como testar
com uma conta de teste.

## Como funciona

- **Uma ligação por pessoa.** Cada pessoa da equipe com agenda conecta a própria conta Google
  (em Conexões, quando o negócio tem uma pessoa só, ou em Equipe). Quem cuida do negócio pode
  conectar por uma pessoa. Há também uma agenda geral do negócio, opcional, que vale para todas
  as pessoas.
- **Permissão única:** `calendar.events.owned` (mais `openid email` para saber qual conta foi
  ligada). Se a pessoa desmarcar a opção da agenda na tela do Google, a ligação é recusada e o
  painel mostra "Deixe marcada a opção da agenda para conectar."
- **Ocupado do Google fecha horários no Pazo.** Antes de oferecer ou marcar um horário, o Pazo
  lê os eventos da agenda principal só com início, fim, `status` e `transparency` (máscara de
  campos; título e detalhes nunca são pedidos). Eventos livres, cancelados e os que o Pazo criou para
  este mesmo negócio ficam de fora. O resultado fica em `agenda_external_busy` por até 5 minutos (ao marcar, o
  Pazo sempre lê de novo). Se o Google falhar, a agenda segue só com os horários do Pazo.
- **Horário marcado no Pazo vai para o Google.** Gatilhos em `appointments` anotam cada mudança
  em `agenda_calendar_changes`; o cron de minuto leva cada uma ao Google como chamada com nova
  tentativa (`google_calendar.sync_appointment`). O evento tem id fixo
  (`pa<ligação>a<horário>`), então repetir não duplica. Remarcar atualiza, cancelar ou apagar
  tira, trocar de pessoa tira de uma agenda e põe na outra. Ao conectar, os horários dos próximos
  60 dias vão para lá.
- **Desconectar** revoga o acesso no Google e apaga os tokens. Os eventos já criados continuam na
  agenda da pessoa.

## O que configurar no Google Cloud (projeto do Pazo)

| Onde | Valor |
|---|---|
| Google Auth Platform → Clientes | Cliente OAuth do tipo **Aplicativo da Web**. |
| URI de redirecionamento autorizado | `https://pazo.dev/integrations/google_calendar/callback` |
| Google Auth Platform → Acesso a dados | Adicionar o escopo `https://www.googleapis.com/auth/calendar.events.owned`. |
| Google Auth Platform → Público | Em **Teste**, cadastrar cada conta que vai conectar em "Usuários de teste". |
| APIs ativadas | Google Calendar API. |

Em modo **Teste**, o Google derruba o acesso a cada 7 dias: a ligação passa a "Entrar de novo"
e a pessoa precisa conectar outra vez. Para usuários reais, publicar o app e passar pela
verificação do Google (o escopo `calendar.events.owned` é sensível).

### Publicar o app (sair do modo Teste)

1. **Branding:** nome `Pazo`, logo quadrado de 120 px, página inicial `https://pazo.dev`,
   política `https://pazo.dev/privacidade`, termos `https://pazo.dev/termos`, domínio autorizado
   `pazo.dev`.
2. **Search Console:** verificar a propriedade de domínio `pazo.dev` (registro TXT no DNS da
   Cloudflare) com a mesma conta Google dona do projeto.
3. **Política de privacidade:** a seção "Google Agenda" e o parágrafo de Uso Limitado em
   `src/views/legal.ts` são o que o Google confere; mudou o uso dos dados, mude o texto.
4. **Público → Publicar app** e enviar para verificação com a justificativa do escopo e um vídeo
   não listado no YouTube (em inglês) mostrando o login com o ID do cliente na barra de
   endereço, um compromisso do Google fechando o horário e um horário marcado no Pazo chegando
   ao Google.

## Segredos do Worker

| Segredo | De onde vem |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | ID do cliente OAuth Web |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Chave secreta do mesmo cliente |

```bash
npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
```

Sem os dois, o Google Agenda não aparece no painel. Rotação: [runbook de segredos](rotate-secrets.md).

## Como testar

1. Usar uma conta Google cadastrada como usuária de teste, com a agenda principal vazia ou
   conhecida.
2. Num negócio de Agenda com uma pessoa, conectar em Conexões; com duas ou mais, conectar cada
   pessoa em Equipe.
3. Criar na agenda do Google um compromisso ocupado e conferir que o horário some no Testar como
   cliente e que a Agenda recusa marcar por cima ("Horário ocupado na agenda do Google.").
4. Marcar um horário no Pazo e, em até 2 minutos, conferir o evento "Serviço — Cliente" na agenda
   do Google. Remarcar, cancelar e conferir a mudança lá.
5. Desconectar e conferir que o evento continua no Google e que os horários deixam de fechar.

Falhas que esgotam as tentativas aparecem no [runbook de integrações](integrations.md).
