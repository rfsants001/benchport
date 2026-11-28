# Aceite e rastreabilidade da v1

**Situação inicial.** Casos especificados, ainda sem execução contra um binário do Benchport. Para cada execução futura registrar build, SO/arquitetura, provedor/cliente quando aplicável, fixture, resultado observado, evidência local e defeito associado. Os registros de exemplo dos mockups não servem de evidência de teste.

## Conjunto mínimo de dados

Preparar um monorepo de teste com front Node, API Python/uv, uma tarefa curta bem-sucedida e outra com falha controlada. Acrescentar serviço Java, um programa nativo instalado e um executável portátil. Criar caminhos com espaços e acentos, ambiente virtual diferente do global, dependência compartilhada por dois perfis e lockfile alterável. Usar dados de pedidos descartáveis, dois dispositivos autorizados e um aparelho sem concessão. Definir uma credencial fictícia rastreável para verificar redação sem usar segredo real.

## Cenários de aceite

| Caso | Preparação e ação | Resultado observável |
| --- | --- | --- |
| A01 | Cadastrar as três origens, renomear uma pasta e usar Locate folder | O mesmo ID de projeto volta a abrir com seus vínculos, ícone e histórico. Remover o registro do portátil preserva seu arquivo. |
| A02 | Importar raiz e dois pacotes, repetir importação e ativar observação. Criar um novo pacote com script de instalação | A lista diferencia raiz/pacotes. A repetição reconhece a mesma origem. O pacote novo aparece como sugestão e nenhum script roda na descoberta. |
| A03 | Associar a mesma API a dois grupos; criar subgrupo, vista filtrada e sessão favorita. Iniciar a API e excluir um grupo | Os dois grupos mostram a mesma execução. Vista e ordem são recuperáveis. O outro grupo e o projeto sobrevivem à exclusão. A sessão favorita inicia apenas seus perfis. |
| A04 | Escolher Develop e Test numa pasta com espaços. Executar com PATH diferente do shell e variável definida no perfil | Cwd, argumentos e executável batem com o resumo. A tarefa Test termina com resultado e a mesma pasta pode depois iniciar Develop. |
| A05 | Rodar instalação, geração, build e start. Repetir sem mudanças, alterar schema, pular etapa opcional e provocar falha no build obrigatório | O plano indica reutilização e motivos. O build com erro impede servir artefato antigo. Retry preserva falha no histórico e reavalia entradas; novo build saudável libera start. |
| A06 | Abrir projetos Node, uv/Python e Java; remover caminho de uma ferramenta e testar projeto sem versão declarada | O painel exibe versão do projeto, fonte, requisitos, executável e versão efetiva em seu contexto. Diferencia ferramenta ausente de requisito não declarado. |
| A07 | Ocupar a porta com outro processo, configurar porta alternativa e atrasar /health | O processo alheio continua vivo. Porta efetiva e método de configuração são visíveis. Ready só aparece após a checagem da execução correta. |
| A08 | Tentar A → B → A, iniciar dois fronts simultaneamente e clicar duas vezes em Start | Ciclo rejeitado antes de salvar. Existe uma API gerenciada compatível, duas sessões intencionais e nenhuma duplicata pelo clique repetido. Falha da API identifica o bloqueador. |
| A09 | Parar uma sessão de duas que compartilham API. Repetir com serviço externo aceito pelo usuário. Reiniciar a API gerenciada e cancelar uma partida em espera | Front alvo encerra, API compartilhada/externa é preservada. Restart cria execução nova com impacto indicado. Cancelamento encerra a espera e resolve as referências. |
| A10 | Abrir um app instalado já ativo, recolher a janela e reabrir pela bandeja/menu; em ambiente sem bandeja testar saída | Launch requested é usado se só houver despacho. A UI restaura a sessão. Quit apresenta impacto. O usuário conserva um caminho acessível até a janela ou saída. |
| A11 | Emitir saída ANSI e stderr, interagir com prompt e redimensionar. Misturar a saída de dois serviços, filtrar e copiar | Entrada chega ao processo escolhido. Origem e sequência permitem interpretar a sessão. PTY combinado é identificado. Copiar preserva a seleção e o filtro. |
| A12 | Abrir Split sob carga, pausar rolagem esquerda e aplicar filtro. Estreitar a janela, restaurar e usar Jump to latest | O lado direito segue ao vivo. O esquerdo preserva filtro e ponto de leitura até a ação do usuário. CPU/RAM pertencem ao processo, amostra indisponível tem sinal próprio e Details mostra versões. |
| A13 | Trocar interpretador após execução saudável e provocar falha. Comparar tentativas e abrir a etapa que falhou | O comparativo aponta mudança com valores e fontes seguros. O histórico conserva saída, ID de tentativa e código disponível. Segredo fictício configurado não aparece em snapshot/exportação de receita. |
| A14 | Exercitar os três provedores. Testar cliente ausente, rede pendente, conexão autorizada, identidade sem permissão, desconexão e peer offline | Estado deriva do provedor e expõe capacidades reais. Desconexão aponta impacto e não interrompe processo local. Quando indisponível, informação do peer aparece como desconhecida. |
| A15 | Host e telefone autorizados; fora do Wi-Fi, ler QR e alterar pedido que depende da rota /api. Despublicar a prévia | O novo pedido aparece no host. Acesso privado cessa, inclusive para URL copiada. Front e API seguem locais. Outro projeto permanece privado. |
| A16 | Conceder prévia temporária ao aparelho A. Abrir pelo aparelho B sem concessão, expirar com conexão aberta e repetir com revogação manual | Somente o recurso e o aparelho autorizados acessam dentro da janela. Vencimento ou revogação fecham a conexão concedida e impedem reabertura. Registrar decisão sem tokens. |
| A17 | Em app nativo, recusar captura, depois autorizar a janela. Do telefone, girar, tocar num pedido, digitar e encerrar visualização | Recusa deixa a janela privada. Entrada autorizada afeta o pedido correto, sem ampliar alvo silenciosamente. Encerrar libera acesso remoto e preserva o app no PC. |
| A18 | Exportar/compartilhar receita de duas etapas, revisar origem e comandos em outra máquina e importar com pasta diferente | A importação gera um perfil revisável. Os comandos só rodam em partida local intencional. Segredos e caminhos pessoais permanecem na origem. |
| A19 | Abrir pela primeira vez, pular a introdução, voltar no dia seguinte, reproduzir novamente e ativar movimento reduzido. Usar somente teclado e testar cor própria em ambos os temas | Abertura pulável desde o primeiro quadro e estática com movimento reduzido. Preferências persistem. Foco, estado e controles de terminal continuam identificáveis após troca de tema. |
| A20 | Cortar internet, reiniciar launcher durante execução, simular PID reaproveitado e migração interrompida em cópia dos dados | Biblioteca e operação local voltam sem depender de VPN. Processo alheio não recebe sinal. Recuperação mantém base consistente ou restaura a cópia anterior com diagnóstico. |

## Matriz de cobertura

| Produto | Negócio | Garantia técnica | Caso principal |
| --- | --- | --- | --- |
| P01 | B01, B04 | T01, T08 | A01 |
| P02 | B01, B05 | T01, T12 | A02 |
| P03 | B04 | T01, T08, T13 | A03 |
| P04 | B01 | T02, T03 | A04 |
| P05 | B01, B02 | T02, T03 | A05 |
| P06 | B02, B05 | T02, T07 | A06 |
| P07 | B01, B02 | T04, T05 | A07 |
| P08 | B01 | T03, T04, T05 | A08 |
| P09 | B01, B02 | T04, T05 | A09 |
| P10 | B01, B05 | T04, T05, T14 | A10 |
| P11 | B02 | T06, T12 | A11 |
| P12 | B02, B04 | T06, T07, T13 | A12 |
| P13 | B02 | T03, T07, T08, T12 | A13 |
| P14 | B03, B05 | T09, T12 | A14 |
| P15 | B03 | T09, T10 | A15 |
| P16 | B03 | T10, T12 | A16 |
| P17 | B03, B05 | T10, T11 | A17 |
| P18 | B01, B05 | T02, T12, T14 | A18 |
| P19 | B04 | T13 | A19 |
| P20 | B01, B05 | T04, T08, T14 | A20 |

## Matriz de plataforma e rede

Executar A01, A04–A13, A19 e A20 em cada host desktop e no formato instalado que será distribuído. Para A14, preencher as nove combinações de três sistemas × três provedores. Para A15–A17, cobrir os três tipos de host, os três provedores, Android e iOS. Uma combinação sem suporte comprovado precisa de limitação explícita e impacto documentado. Uma divisão inicialmente econômica é rodar a jornada nominal de web e desktop remoto em cada host e em cada combinação provedor/cliente móvel, concentrando falhas e permissões nas combinações com adaptadores diferentes. O SDD deve identificar células efetivamente exercitadas e lacunas.

| Evidência transversal | Exercício | Responsável proposto |
| --- | --- | --- |
| Segurança do acesso | Tentar abrir outro recurso com uma concessão válida, copiar o link a um aparelho sem acesso e repetir após revogação e reinício | Engenharia de rede + QA |
| Recursos e responsividade | Executar os benchmarks descritos no TRD, alternando Tabs/Split, filtro e rolagem. Medir memória, perdas e latência com configuração da máquina | Engenharia desktop |
| Distribuição | Em máquina limpa, instalar, abrir, cadastrar um projeto, atualizar preservando dados e seguir o procedimento de recuperação. Conferir construção a partir de fonte e inventário dos recursos incluídos | Mantenedor de release |
| Usabilidade | Aplicar o roteiro do caso de checkout, registrar números absolutos e dificuldades de descoberta, medir primeira configuração separadamente de retomada | Produto/UX |
| Dados e privacidade | Negar acesso ao cofre ou simular disco cheio. Verificar diagnóstico local, consistência após reinício e quais dados podem ser copiados pelo usuário | Engenharia + QA |

**Saída para release.** Para cada linha da matriz, anexar evidência ou limitação datada com impacto e decisão do responsável. Registrar separadamente hipóteses ainda sem benchmark, defeitos reproduzidos e cenários bloqueados por equipamento. O aceite do SDD comprova cobertura do desenho. O aceite da v1 requer testes sobre o produto.
