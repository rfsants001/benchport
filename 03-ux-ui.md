# UX/UI · Da biblioteca à prévia no celular

A [especificação do sistema visual](docs/v1/09-design-system.md) reúne os componentes, o mapa de ícones, a abertura ASCII e as regras de motion para o SDD.

## Modos de visualização da execução

O [atlas visual](Benchport-layouts-v1.pdf) mostra a mesma sessão nas páginas 3 a 6. **Tabs** abre um serviço por vez com CPU, memória, runtime, versão do projeto, porta e terminal. **Split** coloca dois serviços lado a lado, com CPU, RAM, porta e estado resumidos. **Details** abre a ficha completa. Cada painel conserva o alvo de Restart e Stop, o filtro e a posição no histórico. Em janela estreita, usar abas para preservar a largura de leitura e lembrar o par selecionado para quando houver espaço.

As métricas se referem à execução local e aos processos filhos atribuíveis a ela. O consumo indisponível aparece como traço. As versões vêm do perfil efetivamente usado e do manifesto do projeto. **Session output** reúne a saída por serviço e horário. Subir na rolagem pausa o acompanhamento automático. **Jump to latest** retorna à linha mais recente que passa pelo filtro e volta a acompanhar a saída.

## Estrutura de navegação

**Projects** é a tela inicial. A barra lateral também contém **Runs** para voltar às execuções anteriores e **Network** para ver a conexão e os dispositivos. **Settings** fica no rodapé. Ações frequentes vivem ao lado do projeto. A bandeja do sistema dá acesso rápido a **Open Benchport** e aos projetos ativos.

### Desktop · biblioteca e projeto selecionado

Esboço de uma sessão fictícia. A lista preserva a posição enquanto a pessoa alterna entre detalhes e logs.

    Benchport             Projects                          + Add project
    ──────────────────────────────────────────────────────────────────────
    ▸ Projects            Search projects…                  All ▾
      Runs
      Network             PROJECT                  STATUS       ACTION
                        ▸ S  Storefront            Ready        Open ↗
                          A  Orders API            Ready        Logs
                          D  Orders Desktop        Stopped      Launch
                          W  Receipt worker        Failed       View error
    ──────────────────────────────────────────────────────────────────────
      This computer       Storefront                     Restart   Stop
      VPN connected       Overview   Runs   Dependencies   Settings
                          Develop · pnpm dev         Preview on phone
                          Started with Orders API    App version 1.4.0

                          Session output                 All projects ▾
                          10:42:08  Orders API   Health check passed
                          10:42:09  Storefront   Preview ready

Dar mais espaço a nomes e causas de falha do que a números de porta. O ícone à esquerda identifica o projeto. O estado tem texto próprio para continuar legível com ícones parecidos ou em escala de cinza. Numa janela estreita, selecionar uma linha abre os detalhes em tela cheia e **Back to projects** devolve a pessoa à mesma posição.

### Terminal integrado do projeto

Ao iniciar Storefront com Orders API vinculada, o Benchport abre uma execução local para cada serviço. No painel inferior, a pessoa alterna entre **Terminal · Storefront**, **Terminal · Orders API** e **Session output**. Os dois primeiros acompanham o processo selecionado, inclusive quando ele pede entrada. A visão da sessão reúne a saída dos dois com a origem em cada linha.

No terminal da API, **Restart Orders API** encerra a execução gerenciada da API e inicia outra com o perfil selecionado. O front continua aberto. **Stop Orders API** informa quais projetos dependem dela. **Stop session** atua sobre o conjunto e apresenta os serviços afetados. Trocar de aba preserva as execuções e o ponto de leitura. Um programa gráfico abre sua janela no desktop, e o painel do Benchport mostra o estado e a saída que ele disponibilizar.

### Cadastro · o menor caminho até a primeira execução

1. **Add project** oferece **Project folder**, **Installed app** e **Executable file**. Após a escolha, mostrar nome sugerido, localização e ícone. Um projeto adicionado pode ficar salvo antes da primeira execução.
2. Em uma pasta Node, listar scripts encontrados e deixar **dev**, **test** e **build** distinguíveis pela descrição e pelo comando completo. Para uma pasta ambígua ou sem manifesto, abrir **Custom command**. Em monorepo, a pessoa escolhe a subpasta de trabalho de cada perfil.
3. Apresentar **Run profile** com nome, diretório e comando à vista. Recolher argumentos avançados e variáveis. Exibir “Project version · 1.4.0 · package.json” perto do nome e “Node · required / detected / path” nos detalhes do perfil. Uma ferramenta ausente leva a **Choose executable**.
4. Em **Dependencies**, o rótulo da caixa é o projeto e o texto auxiliar explica o efeito. Marcar uma opção atualiza o resumo antes de salvar.

       Start with Storefront
       [✓] Orders API        Wait until its health check passes
       [ ] Orders Desktop    Launch on this computer

       Start order     1. Orders API    2. Storefront
                                              Save profile

5. **Save profile** volta ao projeto; **Start** inicia a sessão. A importação permite revisar comandos antes da execução. Em um primeiro uso bem-sucedido, a ação predominante passa a **Open preview**.

### Celular · acessar e observar

       Benchport                        My workstation
       Projects
       ──────────────────────────────────────────────
       Storefront                       Ready
       Web app · Shared privately
       [ Open preview ]

       Orders Desktop                   Launch requested
       Desktop app · My workstation

       Network                          Connected

Quando a sessão remota do app desktop estiver disponível para o aparelho, oferecer **Open desktop session**. A tela deve acomodar orientação horizontal, toque e teclado virtual. Ao sair da visualização, indicar se o app continua aberto no computador.

O QR na tela do PC abre a prévia privada escolhida. Ao abrir o painel móvel separadamente, a lista prioriza as prévias disponíveis. A ação **Open preview** abre a aplicação web na área inteira do navegador. No PC, **Preview on phone** reúne QR, **Copy private link**, aparelhos autorizados conforme a política e **Stop sharing**. No telefone, manter endereço copiável para quem recebeu o link no próprio aparelho.

Se o PC perder a rede, mostrar a hora da última atualização. Quando o motivo for incerto, usar **Host unreachable** com as verificações “PC acordado?”, “VPN conectada nos dois aparelhos?” e “prévia ainda compartilhada?”. Evitar atribuir ao host uma causa que só o telefone tentou inferir.

## Componentes e direção visual

| Componente | Anatomia e comportamento |
| --- | --- |
| Linha de projeto | Ícone de 32 px, nome, tipo, estado textual e ação contextual. Preferir o ícone cadastrado ou do app e usar iniciais como fallback. Clique abre detalhes; Enter repete a ação com foco na linha. |
| Estado de execução | **Starting**, **Waiting for Orders API**, **Ready**, **Running**, **Completed**, **Failed** ou **Stopped**. Usar **Ready** apenas após o teste configurado passar. Um processo vivo sem teste recebe **Running**. |
| Painel de saída | Identificar hora, origem e fluxo de saída. Oferecer busca, quebra de linha, pausa da rolagem e cópia da seleção. Preservar o ponto de leitura quando chegarem linhas novas. Uma linha em stderr, sozinha, não comprova falha da execução. |
| Seletor de dependências | Checkbox, nome, condição de espera e prévia da ordem. Para um ciclo, mostrar a cadeia completa e manter o último vínculo válido. |
| Cartão de rede | Nome do provedor, rede selecionada, estado do host e ação **Connect** ou **Disconnect**. Na lista de dispositivos, indicar este computador, nome do aparelho e última observação disponível. |
| Aviso recuperável | Uma frase sobre o ocorrido e a próxima ação no contexto. Exemplo de porta ocupada: “Orders API could not use port 8000.” Ações **View process** e **Edit profile**. |

**Tipografia.** A assinatura Benchport usa Liberation Serif Bold Italic, com o desenho de uma etiqueta impressa. Os títulos de janela usam Noto Sans Condensed Black. Inter mantém ações e formulários legíveis, e Adwaita Mono alinha caminhos, portas e linhas de terminal. O estudo interativo inclui as fontes para leitura offline.

**Aparência.** Paper combina painel marfim (#F8F1E2), tinta escura (#302925) e destaque ferrugem (#903D24). Carbon combina grafite (#222128), texto claro (#F1E7D5) e cobre (#FFAC73). Também há cobalto, amora e seletor de cor livre. O tom aplicado ao comando pode clarear ou escurecer para preservar o contraste. As cores da ilustração e a sinalização de erros e avisos têm funções próprias.

**Controles de desktop.** A barra de título traz o caminho da tela. Abas compactas, filetes de separação, cantos quase retos e uma sombra curta nos botões lembram um equipamento de bancada. A saída dos processos recebe uma superfície uniforme. Os destaques de troca de tema podem ser comparados diretamente em [Appearance](Benchport-estudo-interativo.html#appearance).

**Abertura e movimento.** No primeiro acesso, os caracteres compõem um microcomputador com teclado e o prompt acende. O plano dura cinco segundos e se acomoda em um quadro estável. Enter abre a biblioteca desde o primeiro quadro e Esc pula a introdução. O estudo guarda a preferência no navegador. Movimento reduzido mostra a pose final. A tela de aparência oferece replay. [Abertura em ASCII](Benchport-abertura.mp4)

**Referências de direção de arte.** O tubarão da Inspora inspirou a silhueta construída com caracteres. Nas peças de Violet, a cor e o movimento ficam concentrados na ilustração. Aqui, a silhueta é um computador com monitor e teclado desenhados para o Benchport. [Shark ASCII Animation](https://www.inspora.design/posts/shark-ascii-animation) · [Features Cards for Violet](https://www.inspora.design/posts/features-cards-for-violet)

A escolha de estados visíveis para os controles dialoga com a coleção da Spell. Os exemplos de Refero orientaram a atribuição de papéis diferentes para cor do texto, superfície e comando ativo. [Spell UI](https://spell.sh/) · [Refero Styles](https://styles.refero.design/ai-agents/design-md-examples)

**Ícones e biblioteca de componentes.** Lucide fornece uma família coerente para as ações: Play, Square, RotateCw, Terminal, Network, Smartphone e ExternalLink. A marca de cada projeto vem de seu próprio ícone. Usar nome acessível em todo botão apenas com ícone. Como referência de comportamento para checkbox, diálogo, abas e menu, avaliar Radix Primitives se a interface adotar React. [Lucide](https://lucide.dev/license) · [Radix Primitives](https://www.radix-ui.com/primitives/docs/overview/introduction)

**Teclado e toque.** Permitir Tab e Shift+Tab em ordem previsível, Espaço para marcar dependência, Escape para fechar painéis e devolução do foco ao controle de origem. Ctrl+K ou ⌘K busca um projeto. No celular, reservar pelo menos 44 × 44 px para alvos de toque. Leitor de tela anuncia mudança de estado do projeto sem ler todo o fluxo de logs.

## Estados que merecem desenho antes da implementação

| Situação | Mensagem proposta | Ação disponível |
| --- | --- | --- |
| Biblioteca vazia | “Add the first project you want to run.” | **Add project** |
| Pasta movida | “Storefront’s folder has moved.” | **Locate folder** |
| Dependência em atraso | “Waiting for Orders API to accept requests.” | **View API logs** |
| API falhou após a partida | “Orders API stopped. Storefront may show incomplete data.” | **Restart API** |
| Rede ligada, projeto privado só no PC | “This preview is available on this computer.” | **Share over VPN** |
| Cliente VPN ausente | “Install the selected VPN client to use private previews.” | **View setup guide**; a biblioteca local segue disponível |
| Acesso de rede sem permissão | “Your account can view this network.” | **Open provider settings** para consultar as permissões |
| App desktop aberto pelo sistema | “Launch requested on My workstation.” | **Show details** |
