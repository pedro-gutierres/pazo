# Pazo por dentro da experiência de quem vende

> **Para implementar, comece pelo [plano de execução](execucao/README.md).** Os documentos de diagnóstico abaixo descrevem a revisão de origem. As escolhas de implementação e a ordem de trabalho estão no plano.

Diagnóstico de 13/12/2026 sobre `b34d81d`. **Recomendação em avaliação.** A primeira entrega de valor é uma conversa que o dono reconhece como sua e que chega ao próximo passo comercial correto. Para um salão, isso pode ser oferecer um horário viável para um corte. Para quem vende cursos, apresentar o curso certo e encaminhar ao link autorizado.

**Começaria com uma oferta completa e um teste.** Hoje o Pazo pede detalhes do negócio antes de mostrar como os usará. O usuário ainda precisa descobrir por que um serviço que já aparece em Serviços não existe em Atendimento. A simplificação mais importante é levar cada pendência ao lugar onde a pessoa pode resolvê-la.

[Abrir o desenho navegável dos dois pilotos](pilotos.html) no navegador local. A proposta usa dados fictícios e exemplos fixos. Para comparar, veja [as telas atuais](evidencias.md).

| Decisão de produto | Recomendação | Efeito esperado |
|---|---|---|
| Manter | Conta, negócio isolado, catálogo único com páginas específicas, Início em dois momentos, motor compartilhado | Usar o mesmo painel ao crescer |
| Remover da criação | Sinal genérico, equipe sem efeito, endereço universal e detalhes sem impacto imediato | Chegar à primeira oferta sem assumir políticas comerciais |
| Mover | Sinal para serviço, links para produto, escalas para a pessoa, logística para Pedidos | Corrigir cada fato onde ele é executado |
| Unificar | Validação apresentada no Início, Atendimento e avisos, com destino direto | Explicar a diferença entre sugestão, bloqueio para testar e bloqueio para ligar |
| Separar | Titular, profissional e acesso. Identidade pública e apelido. Disponibilidade da conexão e IA ligada | Evitar exposição do titular e ações no destino errado |
| Personalizar pelo ramo | Perguntas condicionais, sugestões, termos, exceções, testes e números do dia | Não duplicar telas por profissão |
| Personalizar pelo uso | Atalhos para ofertas, carteira, busca e convites | Não cristalizar perfis nem alterar permissões |
| Mudar a estrutura | Endereçar a conexão exata de ponta a ponta e permitir compartilhar um atendimento | Vários números sem clonar negócios ou perder histórico |

## Como usar este conjunto

- [Experiência, perfis, navegação e jornadas](experiencia.md) compara as quatro operações, da criação ao trabalho diário.
- [Mapa funcional e ramos](arquitetura.md) distingue capacidades técnicas de experiências prontas.
- [Matriz de campos](campos.md) confronta perguntas, dados e condições de exibição.
- [Conexões e isolamento](conexoes.md) localiza dependências e testes antes de mudar o banco.
- [Decisões e ordem de validação](decisoes.md) separa compromissos existentes das escolhas em aberto.

**Leitura da evidência.** “Observado” indica navegação local. “Código” indica leitura do caminho citado. “Risco” descreve uma consequência possível. “Proposta” e os exemplos do desenho dependem de validação. Não há métricas de usuários reais. A auditoria estática original da planilha é uma fonte de hipóteses, preservada fora da documentação versionada. Os achados abaixo independem dela.
