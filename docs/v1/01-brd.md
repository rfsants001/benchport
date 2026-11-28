# BRD · Benchport v1

## Decisão de negócio

Entregar um aplicativo desktop open source para quem desenvolve no próprio computador e precisa retomar, observar e testar um conjunto de projetos locais. O custo que o produto quer reduzir é o trabalho repetido entre abrir o editor e conseguir reproduzir um problema real. Esse custo inclui lembrar comandos, organizar terminais, descobrir qual serviço falhou e conseguir reproduzir o comportamento em outro dispositivo.

**Caso que justifica o produto.** Uma loja depende de uma API. Na segunda-feira, o desenvolvedor procura duas pastas e dois comandos, corrige o interpretador da API e tenta abrir o checkout no telefone. Na terça, com o Benchport configurado, ele inicia a sessão salva, vê a API ficar pronta e abre a prévia privada pelo celular. Se a consulta de pedidos falha, identifica a execução da API a partir da mesma sessão.

## Partes interessadas e resultado esperado

| Papel | Necessidade | Evidência de valor |
| --- | --- | --- |
| Desenvolvedor que mantém o host | Rodar front, API, utilitários e aplicativos gráficos com configurações reproduzíveis | Retoma uma sessão salva e corrige uma falha pelo terminal integrado |
| Pessoa que testa em outro aparelho | Abrir a versão que está rodando no PC com acesso compatível com sua tarefa | Consulta um pedido em dados móveis e perde acesso ao expirar o compartilhamento |
| Mantenedor de projeto open source | Documentar o modo de executar o projeto sem distribuir configuração pessoal | Uma segunda pessoa revisa uma receita, aponta a própria pasta e consegue iniciar |
| Contribuidor do Benchport | Saber o que é compatibilidade e onde entram comportamentos específicos de sistema | Consegue reproduzir a matriz de aceite e localizar a decisão técnica associada |

## Objetivos e como medi-los

As metas abaixo são hipóteses de validação. A primeira rodada deve medir o fluxo manual e o fluxo no Benchport nas mesmas máquinas. Nenhuma taxa de adoção, economia de tempo, receita ou amostra de usuários foi observada até aqui.

| ID | Objetivo | Indicador e método |
| --- | --- | --- |
| B01 | Diminuir o esforço para retomar trabalho | Contar ações manuais do projeto já cadastrado até iniciar o conjunto. Meta proposta de um gesto na sessão salva. Medir à parte a espera pelo próprio app. |
| B02 | Tornar falhas localizáveis e recuperáveis | No cenário de API com defeito, observar se quatro de cinco participantes identificam a origem e abrem a saída certa em até 30 segundos. |
| B03 | Permitir testes privados fora do computador | Em rede móvel, abrir o checkout e alterar um pedido de teste. Para app nativo, operar a janela com toque e teclado. Confirmar perda de acesso ao revogar. |
| B04 | Organizar uma biblioteca crescente e manter a experiência pessoal | Observar se a pessoa encontra um projeto por grupo ou busca, distingue os estados nos dois temas e retoma a vista preferida. |
| B05 | Viabilizar uso e contribuição multiplataforma | Executar a jornada principal em Linux, Windows e macOS. Importar uma receita em outra máquina e substituir somente os valores locais. |

## Proposta de valor e alternativas

Terminais e scripts atuais preservam flexibilidade e conhecimento existente. O Benchport aproveita esses comandos e acrescenta catálogo, coordenação, observabilidade e acesso privado. O caderno de descoberta compara Process Compose pela ordem e prontidão de processos, Docker Compose pelas condições de dependência e Local pela proximidade entre projeto e prévia. O usuário deve poder adotar o Benchport em uma pasta já existente. [Estudo de caso](../../01-estudo-de-caso.md)

## Fronteiras e sustentabilidade da v1

O host é o computador do desenvolvedor. Homologação, deploy e hospedagem comercial de aplicativos estão fora do mandato atual. Uma VPN ou serviço de coordenação pode ter infraestrutura própria. As aplicações de desenvolvimento continuam executando localmente. O usuário controla o que compartilha, com quem e por quanto tempo.

A interface e a execução local precisam funcionar quando o acesso à internet estiver indisponível, dadas as ferramentas e dependências locais do projeto. O catálogo remoto de receitas e o acesso de outros aparelhos têm dependências de conectividade próprias. A distribuição open source exige selecionar licença, documentar como obter e construir o produto e inventariar os componentes redistribuídos. Modelo de receita, domínio público, orçamento, data de lançamento e equipe ainda não foram definidos.

## Condições para lançamento

O responsável pelo produto revisa o caso do checkout, a experiência de um app nativo e a apresentação visual. Engenharia e QA apresentam evidência dos requisitos na matriz de aceite, limitações por plataforma, instalação e recuperação. Riscos com potencial de interromper processos alheios ou ampliar acesso privado devem ter resolução e teste de regressão. Provar a biblioteca local primeiro e desktop remoto depois é uma sequência de trabalho dentro da mesma v1.
