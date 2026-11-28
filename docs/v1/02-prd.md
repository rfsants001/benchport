# PRD · Experiência e requisitos do produto

## Jornada principal

1. Adicionar Storefront e Orders API, conferir scripts, escolher perfis e marcar a API como dependência do front.
2. Iniciar uma sessão salva. O plano mostra o que será preparado, reutilizado e iniciado. O front aguarda a condição da API.
3. Comparar os dois serviços em Split. Subir no log do front enquanto a API continua acompanhando as linhas novas.
4. Compartilhar o checkout com um telefone autorizado. Buscar e alterar um pedido pelo mesmo endereço privado.
5. Encerrar a prévia e a sessão. Um serviço que outra sessão esteja usando continua disponível.

O objeto de navegação é o projeto. Um perfil descreve uma forma de executá-lo. Uma sessão salva combina perfis para uma tarefa. O grupo organiza o catálogo. Esses quatro objetos têm identidade e ciclo de vida próprios.

## Requisitos da v1

| ID | Capacidade | Comportamento obrigatório e condição de borda |
| --- | --- | --- |
| P01 | Cadastro e identidade | Aceitar pasta de projeto, programa instalado e executável portátil. Editar nome, ícone e localização. A mudança de pasta oferece **Locate folder** e preserva histórico, perfis e grupos. Remover do catálogo atua sobre o registro. |
| P02 | Descoberta e importação | Listar candidatos sob a pasta escolhida, incluindo pacotes e raiz de monorepo. Pré-seleção é revisável, importação é em lote. Acompanhamento opcional sugere entradas novas. Detectar ou abrir o cadastro não dispara scripts. |
| P03 | Biblioteca e grupos | Busca, lista, grade, **Ungrouped**, subgrupos, nome, descrição, cor, ícone ou emoji, fixar e ordenar. Seleção múltipla, ordem por grupo, filtro/vista salva e sessão favorita. O mesmo projeto em dois grupos tem um só estado. Excluir grupo preserva projetos. |
| P04 | Perfis locais | Guardar nome, diretório, executável/comando, argumentos e variáveis. Listar scripts e versão do package.json. Permitir comando manual, seleção da subpasta e perfis Develop, Test ou Preview build na mesma pasta. Mostrar o que será executado. |
| P05 | Etapas de execução | Configurar instalação, geração, build e início em ordem. Condições incluem sempre, primeira execução, alteração de arquivo ou lockfile e sucesso da etapa anterior. Distinguir etapa obrigatória e opcional, **Skip this run**, **Retry step** e reiniciar tudo. Uma etapa selecionada que falha interrompe as sucessoras. |
| P06 | Ferramentas e diagnóstico de versão | Exibir versão e origem do projeto, requisitos declarados, versão efetiva e caminho de Node, Python, uv, Java e ferramentas configuradas. Resolver no contexto do perfil, com ambiente virtual e caminho personalizado. Mostrar ausência ou **Unspecified** conforme o caso. |
| P07 | Porta e prontidão | Guardar porta esperada, forma de passá-la ao app e porta efetiva observada. Configurar início observado, resposta HTTP, abertura de porta ou conclusão bem-sucedida conforme o serviço. Um endpoint confirmado libera prévia. Porta ocupada leva ao detalhe do processo ou à edição do perfil. |
| P08 | Dependências | Selecionar dependências por checkbox, identificar perfil de destino e condição, mostrar ordem e cadeia de ciclo inválida. Dois inícios concorrentes podem compartilhar o mesmo serviço compatível. Uma falha informa qual dependência bloqueou a partida. |
| P09 | Sessões e controles | Salvar perfis e vista, iniciar por um gesto, mostrar o plano e a sequência de eventos. Start, Stop e Restart usam alvo explícito. Confirmar impacto quando outro projeto depende do alvo. Stop session conserva serviços preexistentes ou compartilhados. |
| P10 | Apps gráficos e janela do launcher | Abrir janela nativa no host. Mostrar **Launch requested** quando só houver confirmação de despacho. Habilitar comando de gerenciamento conforme capacidade. Recolher launcher para bandeja/menu quando disponível, reabrir e revisar impacto antes de sair. |
| P11 | Terminal e histórico de saída | Terminal integrado por execução, entrada interativa quando suportada, stdout/stderr identificáveis quando disponíveis, ANSI, busca, filtro, cópia, zoom e quebra de linha. A saída combinada identifica serviço e hora. Scroll manual pausa acompanhamento. **Jump to latest** volta à última linha filtrada. |
| P12 | Espaço de trabalho | Abas por projeto e saída combinada. CPU e RAM atribuíveis à execução, porta, runtime e versão do projeto. Split apresenta dois painéis resumidos com filtro, rolagem e ações independentes. Details recupera os dados completos. Janela estreita volta a abas e preserva o par escolhido. |
| P13 | Histórico e recuperação | Guardar resultado, etapa, duração, saída e código de saída disponível. Comparar tentativa com última execução saudável em versões, comandos, caminhos e portas. Permitir retomar da etapa válida. Um valor de segredo não pode aparecer no comparativo. |
| P14 | VPNs | Integrar NetBird self-hosted, ZeroTier e Headscale com cliente compatível. Configurar provedor, conectar/desconectar o host, exibir rede, endereço, pares visíveis e último estado informado. Mostrar permissões e limite de observação do provedor. Desconectar informa impacto em outros usuários do perfil local. |
| P15 | Prévia web privada | Compartilhamento explícito por projeto com URL copiável e QR, rota privada do front até a API e política para aparelhos autorizados. Retirar a prévia mantém o processo local. A interface diferencia host conectado, dispositivo visível e prévia publicada. |
| P16 | Handoff temporário | Escolher uma prévia, aparelho autorizado e validade. Consultar vencimento, uso observado e revogar antecipadamente. Expiração e revogação encerram o acesso concedido inclusive em uma conexão já aberta. |
| P17 | Celular e desktop remoto | No celular ver projetos compartilhados, host e última observação. Abrir web app em tela cheia e operar a janela nativa autorizada, com toque, teclado e ajuste de escala. Encerrar visualização mantém o app no host. Tratar permissão recusada, host inalcançável e retomada de conexão. |
| P18 | Receitas open source | Consultar catálogo, buscar por stack, inspecionar origem, comandos, etapas e ferramentas. Escolher pasta e valores locais e importar perfil revisado. A receita pode ser compartilhada por mantenedores e deve ser portável sem caminhos pessoais nem segredos. |
| P19 | Identidade e acessibilidade | Interface em inglês. Temas Paper/Carbon/sistema, ferrugem/cobalto/amora e cor própria, contraste, navegação por teclado, busca rápida e foco restaurado. Abertura ASCII de cinco segundos na primeira visita, Enter/Esc imediatos, replay e movimento reduzido. |
| P20 | Continuidade e distribuição | Biblioteca, perfis, histórico e preferências persistem ao reabrir o app. A experiência local continua quando a VPN está desligada. Entregar app open source instalável e verificável nos três sistemas. Reconciliar execução após interrupção e identificar observações desatualizadas. |

## Regras que evitam interpretações divergentes

- **Ambiente local** significa variáveis, ferramentas e diretório da máquina. Um perfil pode usar dados locais diferentes sem introduzir uma entidade “servidor de homologação”.
- A dependência expressa necessidade de execução. A associação a um grupo expressa organização. A inclusão em uma sessão expressa intenção de iniciar juntos. Só a dependência impõe espera.
- **Running** significa processo ativo. **Ready** exige a condição configurada satisfeita. **Completed** significa tarefa finita encerrada com sucesso. Um checkout que exibe HTML e falha ao consultar pedidos ainda falha no aceite da prévia mobile.
- Logs e métricas do protótipo são exemplos. Mostrar indisponibilidade quando o sistema não fornecer evidência. Se a API cair depois de ficar pronta, expor a falha e seu impacto sobre o front.
- O painel móvel oferece as ações de prévia e desktop remoto autorizadas. Configurar runners, enviar texto ao terminal local e administrar a VPN são operações de controle no host. A permissão de prévia por si só concede acesso ao conteúdo definido para aquela prévia.
