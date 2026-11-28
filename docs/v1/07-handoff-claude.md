# Handoff para Claude · Preparar o SDD do Benchport

## Prompt pronto para usar

> Trabalhe como arquiteto de software do Benchport. Leia o BRD, o PRD, o TRD e os anexos em docs/v1, consulte o atlas visual na raiz e produza o Software Design Document da primeira versão em docs/v1/SDD.md. A tarefa é documentação de desenho. Mantenha os IDs do pacote, a interface em inglês, a execução local e o escopo completo da v1. Recomende uma arquitetura com alternativas e consequências. Para cada escolha que dependa de teste em SO, VPN ou aparelho real, indique a evidência necessária e seu status. Entregue o SDD, a cobertura de P01–P20 e T01–T14, os cenários de aceite associados e as decisões técnicas pendentes. Não implemente o aplicativo nesta etapa.

## Ordem de leitura

1. [BRD](01-brd.md) para entender o caso de uso, as metas propostas e as fronteiras do negócio.
2. [PRD](02-prd.md), [sistema visual e motion](09-design-system.md) e [inventário de UX](05-ux.md) para fixar experiência e escopo. Abrir o [atlas](../../Benchport-layouts-v1.pdf) e comparar Front, API, Split, dependências e compartilhamento.
3. [TRD](03-trd.md) e [contratos de domínio](04-dominio-contratos.md) para coletar as garantias de plataforma, identidade, persistência e falha.
4. [Aceite e rastreabilidade](06-aceite.md) e [registro de decisões](08-decisoes.md) para desenhar a matriz de cobertura e os experimentos.

## Estrutura esperada do SDD

| Seção | O que produzir | Evidência de que a seção está pronta |
| --- | --- | --- |
| Contexto e objetivos | Jornada principal, atores, host, aparelho móvel, provedor, restrições e limites | Relacionar objetivos B01–B05 às decisões que produzem valor |
| Arquitetura e alternativas | Diagrama de contexto, componentes e implantação; fronteiras de processo, confiança e dependências externas | Mostrar o que continua ativo ao recolher a janela; separar plano de controle local, dados privados e visualização remota |
| Domínio e persistência | Modelos, cardinalidade, referências, revisões, esquema lógico, migração e recuperação | Explicar diferença entre grupo, perfil, sessão e execução física e como reparar uma pasta movida |
| Contratos e concorrência | Comandos, eventos e respostas com exemplos de dados fictícios; identificação, cancelamento, erros, ordenação, idempotência e versionamento | Mostrar o mesmo pedido repetido, duas partidas simultâneas, conflito e reanexação por cursor |
| Sequências e estados | Fluxos de início com dependências, retry, restart, parada compartilhada, reconciliação, prévia e desktop remoto | Incluir pelo menos um caminho de falha ou revogação por fluxo e indicar a ação que chega à UI |
| Desenho por SO e provedor | Matriz de capacidades e adaptações, instalação, terminal, árvore de processos, bandeja, captura e identificação de peer | Distinguir capacidade comprovada, inferida da documentação e ainda dependente de experimento |
| Segurança e privacidade | Identidade local/remota, escopos, consentimento, segredos, validade, destino autorizado e encerramento de conexões | Mostrar por que uma prévia não expõe controle da máquina e como revogar uma sessão já aberta |
| Front-end desktop e móvel | Estado de navegação, apresentação de dados reais, acessibilidade, restauração de foco, fontes locais e movimento | Cobrir as 35 vistas e estados degradados. Conservar independência de rolagem, filtros e alvo em Split |
| Operação open source | Construção, distribuição, atualização, migrações, diagnóstico local, retenção e manutenção de receitas | Uma pessoa que recebe o pacote sabe como verificá-lo e recuperar seus dados caso uma atualização falhe |
| Verificação e execução | Estratégia de unitários, integração, contratos de adaptador, testes nativos e jornada entre aparelhos; ordem de construção | Cada P e T aponta para componente, decisão e teste. Testes planejados e testes executados têm estados distintos |
| Decisões pendentes | ADRs recomendados e experimentos D01–D10 com ordem, responsáveis propostos e efeito | Marcar propostas reversíveis, decisões que exigem validação e escolhas que mudariam o produto |

## Regra para ambiguidades

Quando duas soluções cumprirem a mesma promessa, escolha uma candidata e exponha o trade-off. Quando a capacidade real do sistema exigir ampliar permissão, mudar a experiência ou reduzir compatibilidade, registre a questão e qual decisão pertence ao dono do produto. O SDD pode ser concluído com hipóteses claramente marcadas e um plano para verificá-las. Nunca marque experimento de hardware ou compatibilidade como executado apenas porque existe documentação da API.

## Revisão antes de entregar

- Percorrer o checkout completo em papel, do cadastro até revogar a prévia e encerrar a sessão. Repetir para app nativo e para uma tarefa curta.
- Demonstrar em uma tabela quem iniciou cada processo, quem ainda depende dele, quem pode pará-lo e o que acontece quando o host reinicia.
- Conferir os 20 requisitos de produto, as 14 garantias técnicas, os 20 casos de aceite e os testes transversais de plataforma, privacidade e distribuição.
- Entregar uma lista curta das decisões de maior impacto, com alternativa recomendada e o que falta para confirmá-la. Identificar como proposta qualquer tecnologia, limite numérico ou custo que não tenha sido aprovado.
