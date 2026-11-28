# Estudo de caso · Um checkout que falha no celular

Cenário de descoberta construído a partir do problema relatado. As metas abaixo servem para um teste futuro com pessoas desenvolvedoras. Os tempos e resultados ainda precisam ser medidos.

## A sessão de trabalho

A pessoa mantém o Storefront em Node, a Orders API em Python com uv e um cliente desktop instalado para conferir os pedidos. Ao voltar ao projeto, precisa lembrar em quais pastas iniciar os serviços, descobrir se a API terminou de subir e descobrir qual endereço o celular alcança fora do Wi-Fi. Quando a tela de pedidos aparece vazia, existem pelo menos três causas plausíveis: a API caiu, o front aponta para o endereço errado ou o celular perdeu a VPN.

| Momento | O que a pessoa quer saber | O que o Benchport deve mostrar |
| --- | --- | --- |
| Primeira visita | “Como eu rodo isso mesmo?” | Ao escolher a pasta, lista os scripts com o comando completo. Sugere um perfil e pede que a pessoa revise e salve. |
| Preparar a loja | “O que tem que estar ligado junto?” | Em **Start with this project**, marcar **Orders API**. Mostrar a frase “Orders API starts first”. O cliente desktop fica disponível à parte. |
| Retomar no dia seguinte | “Já posso testar?” | **Start** mostra a sequência no mesmo painel. API iniciando → API pronta → front iniciando → **Open preview**. Um segundo clique durante a partida reaproveita a execução. |
| Reproduzir no telefone | “Estou vendo a versão do meu PC?” | **Preview on phone** revela endereço privado e QR. No telefone, a prévia identifica o projeto e o host. A loja consegue buscar os pedidos pela rota privada da API. |
| Entender a falha | “Caiu a loja ou a API?” | O histórico reúne o pedido do front e a saída da API, com hora, origem e filtro. **Open API logs** já seleciona a execução que falhou. |
| Encerrar | “Vou derrubar algo que ainda uso?” | **Stop session** antecipa quais serviços vão parar. Uma API já aberta pelo usuário ou usada por outro projeto continua rodando. |

**Detalhe decisivo do celular.** Uma página que carrega e depois tenta buscar pedidos em localhost vai procurar a API no próprio telefone. O critério de sucesso é abrir a loja em dados móveis, carregar um pedido real de teste e ver sua alteração chegar ao PC. A configuração da prévia deve prever uma rota privada para a API, por exemplo sob o mesmo endereço da loja. Um QR com a porta do front só resolve parte da jornada.

**Caso desktop.** Selecionar o cliente de pedidos instalado e clicar em **Launch** abre sua janela no computador. No celular, o painel mostra em qual máquina ele foi aberto e o estado que o sistema consegue confirmar. Na v1, a pessoa pode abrir uma sessão de desktop remoto pela rede privada e usar o cliente de pedidos pelo celular. O teste termina quando ela seleciona um pedido por toque e vê a alteração na janela do computador. Se o sistema só confirmar que o pedido de abertura foi entregue, o rótulo adequado é **Launch requested**.

## O que aproveitar de produtos existentes

| Referência | Comportamento documentado | Decisão para o Benchport |
| --- | --- | --- |
| Local | Reúne o ambiente WordPress e oferece links para visualizar o site local. | Colocar a prévia junto ao projeto. Mostrar quem consegue acessar e dar ao usuário controle para encerrá-la. [Local](https://localwp.com/) |
| Process Compose | Organiza processos locais, dependências, logs e verificações de prontidão. | Traduzir dependências em checkboxes e explicar atrasos com o nome do serviço esperado. [Process Compose](https://github.com/F1bonacc1/process-compose) |
| Docker Compose | Permite aguardar serviço iniciado, saudável ou tarefa concluída com sucesso. | Oferecer “respondeu”, “abriu” ou “terminou” conforme o tipo de projeto. Um build com saída zero merece **Completed**. [Docker Compose](https://docs.docker.com/compose/how-tos/startup-order/) |
| NetBird | Conecta dispositivos em uma rede privada e admite hospedagem própria. | Preservar o vocabulário de projetos na biblioteca. Mostrar detalhes do provedor na tela de rede. [NetBird](https://github.com/netbirdio/netbird) |

## Como testar a hipótese

Convidar cinco pessoas que alternam entre pelo menos dois processos locais. Pedir que mostrem, primeiro, como retomam um projeto real. Registrar tempo até a primeira resposta da API, buscas por comandos e trocas de janela. Depois, usar os esboços com a mesma tarefa, sem explicar os rótulos.

1. **Configuração.** Entregar duas pastas e pedir que vinculem front e API. Sinal de entendimento: pelo menos quatro pessoas conseguem prever a ordem antes de iniciar.
2. **Retomada.** Com tudo salvo, pedir que voltem à loja. Meta proposta: um gesto para iniciar o conjunto. Medir separadamente o tempo de interação e o tempo que os serviços levam para responder.
3. **Diagnóstico.** Apresentar API com falha e front aguardando. Meta proposta: quatro de cinco identificam o serviço responsável e encontram sua saída em até 30 segundos.
4. **Acesso privado.** Com VPN previamente configurada, pedir que abram um pedido pelo 4G/5G e retirem a prévia do ar. Registrar separadamente o abandono durante o primeiro pareamento, que merece seu próprio teste em Android e iOS.
