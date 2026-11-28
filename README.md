# Benchport

*An open-source desktop launcher for local projects and private previews.*

**Proposta de produto · 27 de novembro de 2026**  
Linux, Windows e macOS · Nome e interface propostos em inglês · Estudo em português

Você abre o computador para corrigir o checkout de uma loja. O front está em uma pasta, a API em outra e o bug só aparece no celular. No Benchport, você escolhe **Storefront → Start**, acompanha a API até ela responder e abre a loja no telefone pela sua rede privada. No dia seguinte, a mesma configuração está lá.

## Por que esse nome

**Benchport** junta *workbench*, a bancada onde você trabalha, e *port*, a porta por onde um serviço fica acessível. É curto, cabe na bandeja do sistema e funciona tanto para um editor instalado quanto para uma API local. Usar **Benchport** na interface e **benchport** para a pasta. A identidade usa um B em matriz de pontos na janela e uma assinatura serifada na abertura. A busca de nome foi exploratória. Domínio, marca e identificadores públicos ainda precisam de validação antes do lançamento.

| Nome considerado | O que comunica | Decisão de produto |
| --- | --- | --- |
| Benchport | Ferramenta de trabalho e acesso pela rede | Escolhido como nome de trabalho. A descrição curta explica o que ele inicia. |
| Stackyard | Um lugar para reunir os serviços | Há ferramentas de desenvolvimento e self-hosting com esse nome. [Stackyard](https://stackyard.io/) |
| Runstead | Um lugar fixo para as execuções | Já identifica um projeto open source ligado a execução de agentes. [Runstead](https://github.com/runstead/runstead) |

**Escopo da primeira versão.** Todas as funcionalidades discutidas neste planejamento entram na v1, inclusive as que surgirem nas próximas conversas sobre o MVP. A ordem de trabalho organiza a construção e os testes dentro desse lançamento. As versões seguintes acrescentarão funcionalidades novas.

## Especificações da primeira versão

O [pacote de requisitos](docs/v1/README.md) reúne BRD, PRD, TRD, modelo de domínio, inventário de telas, aceite e decisões abertas. Para preparar o SDD, começar pela [instrução de handoff para Claude](docs/v1/07-handoff-claude.md).

O [sistema visual e motion](docs/v1/09-design-system.md) documenta os componentes, ícones, temas e a abertura ASCII.

## Caderno do produto

- [Estudo interativo de aparência](Benchport-estudo-interativo.html) — abra localmente no navegador, escolha uma tela, compare os temas e ajuste a cor.
- [Abertura em ASCII](Benchport-abertura.mp4) — amostra de cinco segundos em Carbon.
- [Atlas visual da v1](Benchport-layouts-v1.pdf) — layouts de desktop e celular, com índice clicável. As páginas 3 a 6 comparam os modos de acompanhamento da execução.

- [Estudo de caso e referências](01-estudo-de-caso.md) — a jornada do checkout, as falhas e o que aprender de ferramentas existentes.
- [Escopo da v1](02-produto.md) — entregas do lançamento, integrações de rede e critérios de aceite.
- [UX/UI e esboços de tela](03-ux-ui.md) — onboarding, biblioteca, perfil de execução, painel móvel, estados e sistema visual.
- [Grupos e perfis de execução](04-grupos-e-perfis.md) — personalização da biblioteca, projetos compartilhados e etapas de preparação, build e início.

**Decisão que orienta o MVP.** O objeto principal da biblioteca é o projeto. Um projeto pode ter vários perfis de execução. Assim, a pessoa reconhece “Loja” quando quer trabalhar, e só precisa lembrar a diferença entre os comandos de desenvolvimento, teste e build quando troca de tarefa.
