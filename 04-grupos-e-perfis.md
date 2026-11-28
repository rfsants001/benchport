# Biblioteca · Grupos e perfis de execução

## Grupos que acompanham a maneira de trabalhar

Uma pessoa mantém uma loja, alguns projetos pessoais e uma API de autenticação que os dois usam. Ela cria os grupos **Loja Aurora** e **Pessoais** e adiciona **Auth API** aos dois. O cadastro, os perfis, o histórico e o estado de execução da API são compartilhados. Se a API for iniciada a partir de um grupo, o outro já a mostra em execução.

| Lugar na interface | Experiência proposta |
| --- | --- |
| Barra lateral | **All projects**, **Ungrouped** e os grupos criados pelo usuário. Cada grupo tem nome, cor, ícone e posição editáveis. Aceitar emoji ou ícone da biblioteca. Permitir fixar os mais usados no topo. |
| Cadastro de projeto | Campo opcional **Groups**, com seleção múltipla e **New group** no próprio seletor. Ao cadastrar dentro de um grupo, ele já vem marcado. |
| Criação de grupo | Pedir apenas o nome. Sugerir cor e ícone editáveis, mostrar prévia em tempo real e oferecer descrição curta. |
| Grupo aberto | Cabeçalho com identidade, descrição, busca e **Add projects**. A lista mostra os apps, o estado de cada um e uma ordem manual. Permitir associar vários projetos já cadastrados de uma vez. |
| Remoção | **Remove from group** desfaz aquela associação. Ao excluir o grupo, informar quantos projetos continuam disponíveis em **All projects**. Um projeto que perde sua última associação aparece em **Ungrouped**. |

Aplicar a cor escolhida ao ícone e a um pequeno detalhe do cabeçalho. Reservar um espaço próprio para o estado, sempre acompanhado de texto. Assim, até um grupo personalizado em vermelho pode conter um projeto **Ready** sem parecer em falha. Oferecer paleta inicial, cor personalizada e ajuste de contraste para os temas claro e escuro.

### Organização e execução na mesma jornada

No grupo **Loja Aurora** cabem Storefront, Orders API, Admin e o importador de catálogo. Para corrigir o checkout, a pessoa seleciona **Storefront → Start** e o vínculo de dependência inicia **Orders API**. O importador de catálogo só roda quando alguém escolhe seu perfil. Uma sessão salva **Checkout mobile** pode reunir os perfis usados naquela tarefa e ficar acessível dentro do grupo. Adicionar um novo projeto ao grupo preserva a composição das sessões existentes.

**Escopo da v1.** Criar e editar grupos, personalizar nome/cor/ícone, fixar e reordenar grupos, associar um projeto a vários deles e adicionar projetos em lote. Incluir subgrupos, vistas salvas por filtro, como “Projetos Python em execução”, e disposição em lista ou grade por grupo. No cabeçalho, permitir fixar uma sessão favorita como **Checkout mobile** para iniciá-la em um clique.

## O cadastro do perfil

O caminho curto pede a pasta e o comando de início. Em **Steps**, quem precisa de preparação pode adicionar linhas, escolher scripts descobertos e reordená-los. Cada linha traz nome, comando, condição para rodar e a saída da última tentativa.

| Etapa do perfil Preview build | Regra sugerida |
| --- | --- |
| Instalar dependências | Primeira execução ou mudança no lockfile |
| Gerar cliente da API | Mudança na definição da API |
| Compilar a loja | Sempre neste perfil |
| Iniciar a prévia | Após sucesso das etapas anteriores |

Para etapas condicionais, uma execução bem-sucedida vira a referência para detectar mudanças. Depois de uma falha, a etapa continua pendente. Uma etapa que admite ser pulada recebe a opção **Skip this run**. Se uma compilação selecionada falhar, interromper o perfil, destacar o log e oferecer **Retry step**. Antes de iniciar, resumir o que será executado, pulado ou reaproveitado.

O perfil guarda a porta esperada e como o aplicativo a recebe, quando isso é configurável. **Develop** pode esperar a porta 5173 e **Preview build**, a 4173. Se a porta efetiva for diferente, mostrar o endereço observado e verificar a prévia. Um perfil de testes termina com resultado e código de saída. Um perfil de app nativo abre a janela no host. Pedir configuração de porta apenas para serviços que a utilizem.

**Stop session** apresenta os processos que serão encerrados. Preservar serviços que já estavam abertos ao iniciar a sessão ou que outra sessão ainda utiliza. Essa decisão depende do uso de cada serviço, mesmo quando todos os projetos pertencem ao mesmo grupo.
