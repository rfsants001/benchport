# Benchport · Sistema visual, componentes e movimento

**Referência para o SDD da v1.** O [atlas](../../Benchport-layouts-v1.pdf) define a composição das telas. O [inventário](05-ux.md) associa as 35 vistas aos requisitos. Este documento explica como construir controles consistentes quando o conteúdo ou o estado muda. A identidade, os temas, o fluxo e a abertura já foram definidos. Medidas de componentes, mapeamentos de ícones e tempos de microinteração abaixo são recomendações para a implementação quando identificados como propostas.

## Linguagem visual e tokens

A janela lembra uma bancada de equipamento. A barra lateral escura concentra a navegação, filetes separam controles e um recuo curto indica o botão pressionado. A assinatura serifada aparece na marca. O B em matriz de pontos funciona em tamanho pequeno. A superfície do terminal permanece uniforme durante leitura e seleção de texto.

| Papel | Paper | Carbon | Uso |
| --- | --- | --- | --- |
| Fundo | #EBE1CE | #17171D | Área de fundo do estudo |
| Superfície | #F8F1E2 | #222128 | Painéis principais |
| Texto | #302925 | #F1E7D5 | Nome, valor e ação |
| Texto secundário | #65594E | #C5B6A8 | Fonte da versão, horário e caminho |
| Divisor | #B8AA94 | #524C51 | Limite de painel, linha de tabela e campo |
| Ação e seleção | #903D24 | #FFAC73 | Destaque padrão ferrugem/cobre |
| Terminal | #201F28 | #15151D | Fundo dos dois painéis de saída |
| Texto de terminal | #F0E9D8 | #F0E9D8 | Saída comum antes das cores ANSI |

Oferecer Paper, Carbon e tema do sistema. A cor de destaque pode ser ferrugem, cobalto, amora ou personalizada. Guardar a escolha e derivar, por tema, uma variante legível para texto, seleção e ação. O estudo usa contraste de 4,5:1 como alvo para texto normal. Exercitar também foco, botão pressionado e erros com a cor de grupo coincidente. [Comparar temas e cores](../../Benchport-estudo-interativo.html#appearance)

| Família | Aplicação | Referência de escala proposta |
| --- | --- | --- |
| Liberation Serif Bold Italic | Assinatura Benchport | Ajustar ao espaço reservado à marca sem cortar o B ou o último caractere |
| Noto Sans Condensed Black | Título de janela, título de painel, leitura de métrica | 30–36 px em vista principal e 18–22 px em painel |
| Inter | Navegação, formulários e ações | 14–16 px no corpo e 12–14 px nos controles compactos |
| Adwaita Mono | Terminal, caminhos, versões, horas e atalhos | 13–14 px de partida no terminal, com zoom e altura de linha independente |

Usar espaçamento em passos de 4, 8, 12, 16 e 24 px. Linhas finas, cantos quase retos e sombra curta de 1–2 px dão relevo aos controles. O ícone visual pode ser compacto, enquanto a área clicável é maior. No telefone, reservar ao menos 44 × 44 px para cada ação de toque.

## Catálogo de componentes

| Componente | Anatomia e estados | Contrato de interação |
| --- | --- | --- |
| Janela e navegação lateral | Marca, destino atual, grupos fixados, Appearance, Settings e host | Indicar seleção com posição, texto e destaque. Recolher a janela preserva as execuções. Controles da janela respeitam o SO. |
| Linha e cartão de projeto | Ícone, nome, tipo, grupo, estado e ação contextual | Seleção abre o projeto. Botão contextual atua naquele projeto. Lista e grade compartilham identidade e resultado. |
| Campo, seletor e checkbox | Rótulo persistente, valor, foco, descrição de erro e caminho de correção | Salvar perfil preserva campos válidos quando outro exige correção. Um vínculo altera a prévia da ordem antes de salvar. |
| Etapa de execução | Nome, comando, condição, obrigatoriedade, ordem e última tentativa | Reordenar por arraste ou teclado. Falha abre a saída da tentativa. **Retry step** e **Skip this run** têm efeitos distintos. |
| Botão de comando | Verbo e alvo, padrão/primário/perigo, foco, pressionado, pendente e indisponível | Ao iniciar ou parar, reconhecer a ação imediatamente e refletir o estado real ao receber evidência. Nomear a ação como **Stop Orders API** em contexto ambíguo. |
| Indicador de estado | Marca pequena e texto; opcionalmente motivo e hora | **Running** depende de processo observado, **Ready** exige prontidão confirmada. Texto, ícone e ação explicam espera, falha, conclusão ou despacho ao SO. |
| Abas, seletor Tabs/Split e painel | Projeto ativo, estado, controles, cabeçalho resumido ou completo | Cada painel conserva alvo, filtro, seleção e rolagem. Na largura insuficiente, manter o projeto focado como aba e recordar o par. |
| Métrica e versão | Rótulo, valor, unidade, origem e tendência opcional | Distinguir zero de amostra ausente. Mostrar caminho e fonte em Details. Atualizar valores sem mover o terminal. |
| Terminal e saída combinada | Hora, origem/canal, busca, filtro, viewport, indicador de acompanhamento e Jump to latest | Scroll manual preserva a leitura. Voltar ao fim acompanha a última linha filtrada. Entrada pertence ao terminal local selecionado. Na saída combinada, mostrar o projeto de origem. |
| Grupo e vista salva | Nome, cor, ícone/emoji, grupo pai, ordem e filtro | Cor personaliza o grupo. Estado continua atrelado ao projeto. Remover associação conserva a execução e o arquivo de origem. |
| Diálogo de impacto e aviso recuperável | Alvo, consequência, alternativa e ação confirmada | Parar sessão lista o que termina e o que outros projetos ainda usam. Escape fecha o diálogo e devolve o foco. Falha recorrente continua visível junto à ação de correção. |
| Rede, concessão e QR | Provedor, host, aparelho, recurso, validade e último uso observado | Connect, Stop sharing e Revoke têm escopos diferentes. Sempre oferecer endereço copiável junto ao QR. |
| Painel móvel e sessão nativa | Recurso, host, disponibilidade, teclado, escala e ação de sair | Abrir prévia ocupa a área do navegador. **End viewing** encerra a visualização autorizada e mantém o aplicativo local. |

## Iconografia

Adotar Lucide como biblioteca de ações. A tabela é o mapeamento proposto para a implementação. Renderizar os ícones localmente e incluir os avisos de licença aplicáveis no pacote distribuído. [Biblioteca](https://lucide.dev/icons/) · [Licenças](https://lucide.dev/license)

| Ação | Ícone Lucide proposto | Texto ou nome acessível |
| --- | --- | --- |
| Iniciar / parar / reiniciar | Play / Square / RotateCw | Start Storefront / Stop Orders API / Restart Orders API |
| Abrir terminal | Terminal | Open terminal |
| Alternar para dois painéis | Columns2 | Split view |
| Filtrar / ir à última linha | ListFilter / ArrowDownToLine | Filter output / Jump to latest |
| Ver dispositivos | Network / Smartphone | Network / Test phone |
| Abrir prévia / copiar link | ExternalLink / Copy | Open preview / Copy private link |
| Mostrar QR | QrCode | Show private preview QR code |
| Informar erro | CircleAlert | Run failed, com serviço e próxima ação |

Manter uma família e espessura de traço por densidade. Usar ícone de ação com rótulo visível nas operações de alto impacto. Um botão compacto recebe nome acessível e tooltip acionável por foco. Ícones decorativos ficam fora da leitura assistiva quando o texto próximo já descreve a ação. Para identidade de projeto, a ordem de preferência é ícone cadastrado, ícone do aplicativo e iniciais. A marca matricial B e a arte ASCII são recursos próprios do Benchport.

## Abertura ASCII

O master de referência é silencioso, tem cinco segundos, 1280 × 720 e 24 quadros por segundo. O estudo inclui versões sobre Paper e Carbon. O texto e a ação **Open workspace** já estão disponíveis no primeiro quadro. [Assistir ao master em Carbon](../../Benchport-abertura.mp4) · [Abrir a introdução no estudo](../../Benchport-estudo-interativo.html#intro)

| Tempo aproximado | Ação visual observada |
| --- | --- |
| 0,00–0,60 s | Os primeiros caracteres começam a revelar o gabinete, sobre a malha pontilhada. A marca e o botão estão estáveis. |
| 0,60–1,10 s | O sinal de prompt surge dentro do monitor enquanto o conjunto ganha forma. |
| 1,10–4,00 s | O cursor completa o prompt. A perspectiva varia suavemente e o brilho passa pelos caracteres do equipamento. |
| 4,00–5,00 s | A máquina repousa na pose final. O quadro permanece estável e legível. |

Mostrar na primeira visita e disponibilizar replay em Appearance. Enter abre a biblioteca e Esc pula a introdução desde o começo. Movimento reduzido usa diretamente a pose final com a mesma ação de entrada. Conservar proporções ao redimensionar e preservar o acesso ao botão. O monitor e o teclado são uma única ilustração para fins assistivos. Centenas de caracteres decorativos não devem gerar centenas de anúncios.

## Motion da interface

Os tempos seguintes são **propostas para o SDD validar no desktop**. A abertura acima tem duração fechada. Vincular atualização de dados a eventos reais em todos os modos de movimento.

| Interação | Comportamento proposto | Movimento reduzido |
| --- | --- | --- |
| Pressionar botão | Recuo de 1 px durante a pressão; retorno em até 100 ms | Mudar contorno ou preenchimento imediatamente |
| Trocar aba | Mover a indicação de seleção ou fazer transição de opacidade em até 120 ms | Seleção e conteúdo imediatos |
| Entrar em Split | Revelar o divisor e assentar os dois painéis em até 160 ms. Preservar a linha de leitura | Reorganização imediata, mesmo foco e mesma linha |
| Abrir diálogo | Entrada de opacidade em até 140 ms; foco inicial na ação apropriada ao risco | Diálogo e foco imediatos |
| Chegar saída / atualizar CPU | Acrescentar linhas e amostras sem animação individual. Rolar só quando o painel acompanha a saída | Mesma regra |
| Trocar tema ou cor | Atualizar tokens em conjunto. Evitar flash entre superfícies do terminal | Aplicação imediata |

## Revisão no produto executável

Usar P11, P12 e P19, T13 e os casos A11, A12 e A19 do [plano de aceite](06-aceite.md). Verificar no mínimo: teclado e restauração de foco, alto volume de logs, troca de tema com cor própria, pausa independente em Split, primeira visita, replay, Enter/Esc desde o primeiro quadro e abertura com redução de movimento já ativa. O atlas serve de referência de composição. Os testes nativos validam foco, desempenho e comportamento assistivo.
