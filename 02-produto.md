# Produto · Escopo da primeira versão

**Público inicial.** Quem desenvolve e testa no próprio computador, volta com frequência a projetos que usam ferramentas diferentes e às vezes precisa conferir o resultado em outro aparelho. A primeira pergunta da biblioteca é “em qual projeto vou trabalhar hoje?”.

**Onde os projetos rodam.** O Benchport inicia os comandos no computador do desenvolvedor e gerencia os processos que abriu. A VPN permite acessar essa mesma execução em outro aparelho. O cadastro de um perfil usa pasta, comando, variáveis e porta locais. Servidores de homologação e deploy ficam fora do escopo.

## Entregas da v1

| Entrega | Decisão de PO | Critério de aceite do produto |
| --- | --- | --- |
| Biblioteca local | Adicionar pasta de código, programa instalado ou executável portátil. Cada entrada tem nome, ícone e localização editáveis. | Uma pessoa cadastra uma pasta com espaços no nome, um app instalado e um binário avulso. Ao mover uma pasta, usa **Locate folder** e preserva seus vínculos. |
| Perfis de execução | Cada perfil guarda pasta de trabalho, comando, argumentos e ambiente. Importar scripts do package.json com o comando à vista. Permitir configuração manual em qualquer stack. | A mesma pasta oferece **Develop** e **Test**. Se faltarem dependências, a interface explica como prepará-las e deixa a instalação sob controle da pessoa. |
| Grupos e subgrupos | Personalizar nome, descrição, cor e ícone, fixar e reordenar, associar projetos em lote e salvar filtros e vistas em lista ou grade. | Uma API aparece em dois grupos com o mesmo estado. A sessão favorita inicia os perfis escolhidos. |
| Etapas por perfil | Configurar preparação, geração, build e início, com condições e porta por perfil. | A prévia mostra as etapas previstas. Uma falha interrompe o build e permite repetir a etapa. |
| Ferramentas e versões | Exibir versão do projeto e sua fonte. Em outra seção, mostrar versão pedida, versão encontrada e caminho de Node, Python, uv ou Java no contexto daquele perfil. | Um Python global diferente do ambiente do projeto aparece com o caminho correto. Uma versão não declarada fica como **Unspecified**. uv ganha sua própria linha de ferramenta. |
| Dependências | Checkbox direcional para “iniciar antes deste projeto”. Mostrar a ordem e como cada dependência declara prontidão. | Dois fronts reutilizam a mesma API. Ao fechar um, o outro segue funcionando. Ao tentar vincular A → B → A, mostrar o ciclo antes de salvar. |
| Console de execução | Cada execução gerenciada tem terminal integrado, saída ao vivo e controles de iniciar, parar e reiniciar. O terminal aceita entrada quando o processo pede. A sessão reúne a saída dos projetos com busca, cópia e filtro. | Um prompt que pede uma resposta pode receber texto. Uma tarefa curta conserva a saída e o código de saída depois de terminar. |
| Rede privada | Integrar NetBird, ZeroTier e clientes compatíveis com Headscale na v1. Ligar e desligar o perfil do host, ver dispositivos visíveis e escolher individualmente quais projetos web terão prévia. | Com o computador acordado, celular e host autorizados, um teste em dados móveis abre o front e consulta a API. Ao retirar a prévia do ar, a execução local continua. |
| Linux, Windows e macOS | Manter as mesmas ações e respeitar o seletor, os atalhos e a maneira de abrir apps de cada sistema. | Repetir o percurso completo nos três sistemas. Incluir app instalado, runtime disponível só no ambiente do projeto, processo filho e reabertura da janela do launcher. |

**Fechar a janela** recolhe o launcher para a bandeja ou barra de menus quando disponível. **Quit Benchport** apresenta as sessões que seriam encerradas. Para um app instalado sob controle do sistema, indicar se o Benchport só consegue abri-lo. Isso evita prometer um botão **Stop** que o produto não consegue cumprir.

## Integrações de VPN da v1

| Opção | Onde encaixa | Consequência para a experiência |
| --- | --- | --- |
| **NetBird** | Primeira na ordem de integração. Rede baseada em WireGuard, operação self-hosted e clientes nas três plataformas desktop, Android e iOS. O repositório publica BSD-3-Clause e AGPLv3 conforme o componente. | Começar com uma rede existente. Guiar configuração da rede própria separadamente. Apresentar controle do perfil local, estado da conexão e pares que o cliente consegue observar. [Projeto e plataformas](https://github.com/netbirdio/netbird) · [Licença](https://github.com/netbirdio/netbird/blob/main/LICENSE) · [CLI](https://docs.netbird.io/get-started/cli) |
| **ZeroTier** | Integração para quem já participa de uma rede ZeroTier. A documentação da CLI identifica BSL 1.1. | Ações específicas de entrar e sair de uma rede. Pares de infraestrutura podem aparecer na lista técnica. Separá-los dos aparelhos reconhecidos pela pessoa. [CLI do ZeroTier](https://docs.zerotier.com/cli/) |
| **Headscale com clientes compatíveis** | Alternativa para a comunidade que já opera uma rede desse ecossistema. | Guiar a seleção do servidor de coordenação próprio. Verificar o fluxo de login por plataforma antes de oferecer a integração. [Configuração de servidor próprio](https://tailscale.com/docs/how-to/set-up-custom-coordination-server) |

Na tela **Network**, separar três respostas: “Meu PC está conectado?”, “Quais aparelhos o provedor enxerga?” e “Quais projetos estão acessíveis?”. Um telefone autorizado pode estar offline. Um telefone online pode nunca ter aberto a loja. Mostrar **Last seen**, status informado pelo provedor e último acesso à prévia apenas quando existir evidência para cada campo.

Na primeira conexão, explicar que PC e telefone entram na mesma rede autorizada. Na desconexão, avisar que outras aplicações que usam aquele perfil também podem perder conectividade. Oferecer **Stop sharing this project** na própria prévia para quem só quer retirar a loja do ar. O painel móvel reúne prévias web, estado dos projetos e acesso à sessão desktop pela rede privada, respeitando a permissão concedida para cada projeto.

## Sessões, diagnóstico e compartilhamento na v1

| Área | Entrega | O ganho no trabalho real |
| --- | --- | --- |
| Diagnóstico | **Last working run** guarda comando, caminhos, versões e portas da última execução saudável. | Se ontem funcionava e hoje falha, a pessoa vê que passou do Python do projeto para o global. Valores secretos ficam fora do histórico. |
| Execução | **Sessions** salva combinações como “Checkout mobile” ou “Corrigir pedidos”. | Reabrir front, API e cliente desktop para uma tarefa recorrente. Uma sessão pode reunir apps que não dependem uns dos outros. |
| Diagnóstico | **Port conflict** identifica quem ocupa uma porta quando o sistema informa. | Pular para a execução conhecida ou escolher outra porta e revisar a prévia. Evitar encerrar um processo por engano. |
| Compartilhamento | **Test handoff** permite escolher uma prévia e um período de acesso para uma pessoa já autorizada. | Um colega testa o checkout e o acesso àquela prévia termina depois da revisão. |
| Comunidade | **Community recipes** reúne perfis revisáveis para stacks frequentes. | Um projeto open source pode documentar “como rodar” em um perfil compartilhável. Caminhos locais e segredos continuam individuais. |
| Acesso remoto | **Desktop sessions** integra uma opção de visualização remota por sistema. | Testar uma janela nativa no tablet exige tratar foco, teclado, escala, permissão de captura e latência. Validar com quem realmente precisa interagir com a janela. |

**Ordem para validar.** Primeiro, biblioteca, perfis, vínculos e console com os próprios projetos. Depois, testar a prévia em rede móvel e completar a matriz dos três sistemas. Antes do lançamento, percorrer os fluxos de grupos, sessões, diagnóstico, receitas, compartilhamento temporário e interação com app desktop remoto. Repetir o teste de acesso com cada integração de VPN.
