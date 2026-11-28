# Benchport v1 · Caderno de requisitos para o SDD

**Entrega de produto e engenharia · 27 de novembro de 2026.** Este pacote prepara o Software Design Document (SDD) do Benchport. Também pode alimentar um fluxo de desenvolvimento guiado por especificações. O resultado esperado desta etapa é um desenho implementável e verificável da v1. A implementação virá em uma etapa própria.

## Por onde começar

| Leitor | Documento | Pergunta que ele resolve |
| --- | --- | --- |
| Claude ou arquiteto responsável | [Instrução de handoff](07-handoff-claude.md) | O que ler, como estruturar o SDD e como verificar sua cobertura? |
| Dono do produto e contribuidores | [BRD · Requisitos de negócio](01-brd.md) | Qual problema vale resolver, para quem e como reconhecer valor? |
| Produto e design | [PRD · Requisitos do produto](02-prd.md) | O que a pessoa consegue fazer e o que acontece quando falha? |
| Engenharia | [TRD · Requisitos técnicos](03-trd.md) | Quais propriedades a implementação precisa garantir nos três sistemas? |
| Engenharia e QA | [Domínio e contratos](04-dominio-contratos.md) | De quem é cada processo? Como estados, dados e permissões se relacionam? |
| Design e implementação | [Inventário de UX](05-ux.md) | Que telas materializam cada requisito e qual referência visual seguir? |
| Design system | [Componentes, ícones, ASCII e motion](09-design-system.md) | Como reproduzir a identidade, os estados e o movimento da interface? |
| QA e release | [Aceite e rastreabilidade](06-aceite.md) | Que evidência demonstra o cumprimento de cada requisito? |
| Responsáveis pelo desenho | [Decisões e riscos](08-decisoes.md) | O que está fechado, o que precisa de experimento e quem pode resolver? |

## Como interpretar o pacote

- **Compromisso de produto** descreve o comportamento acordado para a primeira versão. Os identificadores B, P e T designam objetivos de negócio, requisitos de produto e requisitos técnicos. Os casos A são verificações planejadas.
- **Proposta de engenharia** é um ponto de partida para Claude comparar e justificar. Essa classificação se aplica aos contratos lógicos, candidatos a tecnologia, limites numéricos e experimentos apontados como propostas.
- **Decisão aberta** tem uma pergunta explícita no registro D. Uma pesquisa ou um protótipo pode resolvê-la. Uma decisão aberta sobre mecanismo preserva a funcionalidade da v1.
- O PRD estabelece o comportamento observável. O TRD descreve garantias técnicas. O [estudo interativo](../../Benchport-estudo-interativo.html) e o [atlas de 36 páginas](../../Benchport-layouts-v1.pdf) fixam a direção visual aprovada. O caderno de descoberta explica a origem das escolhas. Registrar uma divergência concreta e resolvê-la no SDD se essas fontes admitirem interpretações diferentes.
- A documentação está em português e os rótulos do app em inglês. Os números e nomes nos mockups são exemplos. Os testes deste pacote aguardam um produto executável. O protótipo é evidência de design.

**Uma única primeira versão.** A ordem sugerida para construir e testar organiza dependências entre entregas. O lançamento inclui biblioteca, execução, diagnóstico, personalização, comunidade, VPN, prévias e desktop remoto descritos aqui.
