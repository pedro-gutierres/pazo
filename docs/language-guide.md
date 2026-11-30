# Guia Oficial de Linguagem e Terminologia — Pazo

Este guia define a linguagem obrigatória para todo texto visível ao usuário no Pazo: interface, mensagens de erro, e-mails e páginas públicas. Use-o como referência nas alterações de frontend e backend.

## 1. Princípio dos dois públicos

O Pazo atende tanto pessoas sem conhecimento técnico quanto profissionais de tráfego e automação.

- Priorize português claro e direto no rótulo principal.
- Inclua um termo de mercado entre parênteses ou no texto de ajuda (`?`) somente quando ajudar profissionais de tráfego ou automação a identificar o recurso. Exemplos: **Conversões para anúncios da Meta (CAPI)**, **Chave de acesso (Token)** e **Responsável pela reunião (closer)**.
- Nunca exponha termos internos de engenharia, APIs ou banco de dados na interface, em toasts, e-mails ou mensagens de erro ao usuário. Isso inclui `JSON`, `payload`, `SDK`, `v5`, `WABA`, `tenant`, `pool`, `sub-cota`, `America/Sao_Paulo` e `esforço do modelo`; não use **clínica** em contextos genéricos nem **funil** para se referir a uma regra.
- Preserve a comunicação adaptativa já existente:
  - **Solo:** use “você”.
  - **Equipe:** use “sua equipe”.
  - **Não definido:** use “você ou sua equipe”.

## 2. Hierarquia oficial de conceitos

Não misture os conceitos abaixo. Use cada termo para o respectivo escopo:

| Conceito | Significado e uso |
|---|---|
| **Conta** | Login e dados de acesso da pessoa. É onde ficam Plano, Equipe e Workspaces. |
| **Workspace** | Espaço de trabalho isolado. Use para o menu lateral, criação e troca de espaços, Visão Geral, limites do plano e permissões da equipe. |
| **Negócio** | Empresa, marca ou profissional atendido pela IA. Use também **seu trabalho** quando a pessoa estiver no modo Solo. Inclui Configurações do negócio, nome exibido ao cliente, horários, endereço e catálogo. |
| **Regra** | Define como a IA conduz a conversa: `Agendar serviço`, `Qualificar e encaminhar`, `Vender produto` ou `Prestar suporte geral`. Nunca chame uma regra de “funil”. |
| **Funil** | Quadro CRM, em Kanban ou lista, para acompanhar oportunidades. Nunca chame de “pipeline”. |
| **Contato / Cliente** | Pessoa atendida pelo WhatsApp ou Instagram. Nunca use “paciente”, mesmo quando o módulo Saúde estiver ativo. |
| **Agendamento / Atendimento** | Horário marcado na Agenda. Nunca use “consulta”, mesmo quando o módulo Saúde estiver ativo. |
| **Equipe** | Pessoas que acessam o painel pelo portal `<slug>.pazo.dev`. Os papéis são **Titular**, **Gestor** e **Atendente**. Nunca use “staff” ou “recepção”. |
| **Profissional** | Pessoa cadastrada na Agenda que realiza atendimentos ou reuniões. O conceito fica oculto no modo Solo. |
| **Módulo Saúde** | Termos clínicos — **CRO/CRM**, **Responsável técnico**, **Convênios** e **Regras clínicas** — aparecem exclusivamente no card de Saúde em Configurações. |

## 3. Tabela oficial De → Para

Use esta tabela como checklist ao revisar ou criar textos. As expressões à esquerda são formas a substituir nos contextos indicados; não são rótulos recomendados.

### Workspaces, Planos, Equipe e Visão Geral

| De | Para |
|---|---|
| **Negócio**, quando se referir ao espaço, limite ou permissão | **Workspace** |
| **Sub-cota** | **Limite de respostas** ou **Limite deste workspace** |
| **pool da conta** | **total do seu plano** |
| **Sub-cota esgotada** | **Limite atingido** |
| **Sub-cota acima de 80%** | **Acima de 80% do limite** |

### Regras e Comportamento da IA

| De | Para |
|---|---|
| **Esforço do modelo** (`Automático`, `Baixo`, `Médio`) | **Nível de raciocínio da IA** (`Automático`, `Mais rápido`, `Mais detalhado`) |
| **ID da voz no ElevenLabs** | **Voz personalizada (opcional)**; a ajuda explica que se trata do código da voz no ElevenLabs. |
| **Closer** | **Responsável pela reunião (closer)** |
| **Selecione um funil para começar.** | **Selecione uma regra para começar.** |

### Agenda e Conversas

| De | Para |
|---|---|
| **consulta(s)** | **agendamento(s)** ou **atendimento(s)**, conforme o contexto |
| **paciente** | **contato** |
| Detecção fixa de termos odontológicos ou estéticos no chat | Remover; usar os nomes do catálogo do workspace. |

### Conexões (WhatsApp e Instagram)

| De | Para |
|---|---|
| **Conectado com Coexistência** | **Conectado (junto com o app WhatsApp Business)** |
| **PIN de registro do WhatsApp** | **Código de segurança do número (PIN)** |
| Erros que mencionam cadastro v5 ou SDK da Meta (`connect.facebook.net`) | Mensagem clara, sem esses detalhes internos. |

### Tráfego e Integrações

| De | Para |
|---|---|
| **Meta Conversions API** | **Conversões para anúncios da Meta (CAPI)** |
| **Ativar a CAPI do WhatsApp/Instagram** | **Enviar eventos do WhatsApp/Instagram para a Meta** |
| **Dataset / Pixel ID** | **ID do Pixel / Dataset** |
| **Page ID (opcional)** | **ID da Página do Facebook (opcional)** |
| **Access Token** | **Chave de acesso (Token)** |
| **Test Event Code** | **Código de evento de teste** |
| **Webhooks de saída** | **Webhooks (enviar eventos para outras ferramentas)** |
| **Segredo HMAC (opcional)** | **Chave de segurança / HMAC (opcional)** |
| Nome técnico de evento sem explicação | Nome amigável seguido do código técnico entre parênteses: **Novo lead (`lead.created`)**, **Transferido para humano (`ai.handoff`)**, **Agendamento criado (`appointment.created`)**, **Agendamento confirmado (`appointment.confirmed`)** e **Venda registrada (`conversion.recorded`)**. |
| No chat: identificação genérica de anúncio ou venda | Usar **Anúncio identificado** e **Registrar venda (R$)**. |

### Follow-up

| De | Para |
|---|---|
| `America/Sao_Paulo` | **horário de Brasília** |
| **templates aprovados** / **WABA** | **modelos aprovados pela Meta** / **esta conta do WhatsApp** |
| Atraso expresso apenas em unidade técnica | Unidade amigável: **minutos**, **horas** ou **dias**. Manter `delay_minutes` no backend. |

### Backend: erros da API e e-mails

- Substitua **clínica** por **workspace** ou, quando o contexto for o perfil comercial, por **negócio**.
- Substitua **JSON inválido** ou **Payload JSON inválido** por **Não foi possível ler os dados enviados.**
- Atualize os e-mails para contemplar WhatsApp e Instagram; não mencione **recepção**.

### Novos workspaces

O módulo `followup` deve iniciar desativado por padrão (`followup: false`). A pessoa usuária poderá ativá-lo quando desejar.
