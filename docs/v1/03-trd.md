# TRD · Garantias técnicas e interfaces de plataforma

**Mandato.** A aplicação desktop gerencia processos locais. O SDD deve escolher a tecnologia que cumpra os contratos abaixo e justificar as diferenças de implementação por SO. Linguagem, framework de UI, banco, protocolo interno e tecnologia de desktop remoto continuam abertos.

## Fronteiras de responsabilidade

| Área lógica | Recebe | Entrega e limite de autoridade |
| --- | --- | --- |
| Interface desktop | Intenção de uma pessoa no host | Exibe plano, estado e eventos. Encaminha comandos ao supervisor local. O ciclo de vida da janela e o da execução são independentes. |
| Catálogo e planejador | Registro de origem, perfis, referências e condições | Resolve a configuração efetiva, valida DAG e produz plano revisável. Importação interpreta metadados como dados. |
| Supervisor e adaptador de SO | Plano validado e alvo de controle | Inicia, observa e finaliza processos próprios. Emite identidade, capacidade, estado, resultado da etapa e métricas. |
| Terminal e histórico | Saída, entrada local, observações e transições | Entrega fluxo interativo ao vivo e histórico consultável. Aplica limites, ordenação e tratamento de conteúdo sensível. |
| Adaptadores de rede | Intenção local de conexão e observações do provedor | Traduz capacidades reais. A política de publicação de projetos é uma responsabilidade separada. |
| Acesso privado | Identidade autorizada, concessão, alvo publicado | Encaminha apenas o serviço ou sessão permitido. Expiração e revogação valem inclusive para conexões persistentes. |
| Dados locais | Alterações da biblioteca e evidência de execução | Mantém identidade, relações, histórico e preferências com gravações consistentes e recuperação. |

Os limites acima são lógicos. O SDD decide quais compartilham processo e quais precisam de isolamento. Um celular pode acessar o conteúdo da prévia sem ter acesso ao canal local de controle do launcher.

## Requisitos verificáveis

| ID | Garantia | O que o SDD deve especificar |
| --- | --- | --- |
| T01 | Identidade estável e integridade referencial | IDs independentes de caminho ou nome. Deduplicação de origem respeitando o sistema de arquivos, monorepo e identificadores de apps. Reparo de caminho e exclusão de associação preservam as outras entidades. |
| T02 | Resolução reproduzível | Resolver cwd, executável, argumentos e ambiente efetivos no host. Declarar precedência e modo shell quando necessário. Tratar espaços, Unicode, script de manifesto e diferença de PATH entre GUI e terminal. Registrar referência redigida para comparação. |
| T03 | Plano ordenado e reentrante | Validar ciclos, referência removida, ordem de dependências e condição de etapa. Uma tentativa que falha não atualiza a referência de sucesso. Retry reavalia entradas alteradas e preserva a história das tentativas. |
| T04 | Concorrência e propriedade | Definir chave de compatibilidade de execução, aquisição atômica, referência por sessão, cancelamento e serialização de start/stop/restart por alvo. Verificar identidade nativa antes de encerrar. Nunca assumir propriedade a partir de PID ou porta isolados. |
| T05 | Vida, prontidão e saída | Distinguir processo gerenciado, tarefa finita, serviço externo observado e app entregue ao SO. Testes de prontidão limitados no tempo, canceláveis e vinculados à execução corrente. Explicitar parada ordenada, término de descendentes próprios e reconciliação após queda. |
| T06 | Terminal utilizável sob carga | Distinguir PTY interativo de captura por pipes, resize e entrada. Em PTY com fluxos unidos, marcar canal combinado. Ordenar eventos por sequência do host. Limitar fila/memória e expor lacunas recuperáveis após reconexão ou saturação. |
| T07 | Observabilidade correta | Amostrar CPU e memória da árvore atribuível. Documentar unidade, base de CPU e período. Isolar instâncias em restart, evitar dupla contagem por sessão e sinalizar amostra parcial/ausente. Capturar versão declarada e observada separadamente. |
| T08 | Persistência e recuperação | Gravar alterações dependentes de forma atômica, versionar esquema, simular migração interrompida e disco cheio. Persistir configuração e metadados separados da retenção de saída. Tratar histórico de execução interrompida e credenciais do sistema. |
| T09 | Capacidades de VPN | Detectar presença, versão, autorização e capacidades de cliente/provedor. Conectar, desconectar, reconciliar estado real e informar o que é desconhecido. Distinguir peers visíveis, autorizados e visitantes de uma prévia. |
| T10 | Publicação privada e concessões | Vincular rotas explícitas ao alvo e à interface/identidade privada. Resolver front, API e conexões persistentes usadas pelo app. Falhar de forma fechada quando a identidade, a rede ou a validade da concessão não puder ser confirmada. |
| T11 | Desktop remoto com consentimento | Modelar captura, seleção do alvo, permissão de entrada, escala, foco, revogação e indicação no host. Se o adaptador só puder capturar a tela inteira, exigir decisão explícita de escopo antes de qualquer captura ampliada. |
| T12 | Confiança e privacidade | Revisar comandos de receitas antes de salvar. Isolar contexto da prévia do controle privilegiado, tratar logs como conteúdo inerte e limitar acesso a segredos. Credenciais de VPN ficam no provedor ou cofre do SO conforme integração. |
| T13 | Qualidade da experiência | Respeitar contraste, teclado, foco, tamanhos móveis e movimento reduzido. Pintura e rolagem da UI independentes da captura do terminal. Uma vista fechada deixa de consumir trabalho de apresentação, enquanto o processo continua gerenciado. |
| T14 | Portabilidade e release | Definir arquiteturas, versões mínimas de SO, dependências, empacotamento, verificação de distribuição e procedimento de retorno após falha de atualização. Listar licenças e origem de binários, fontes, ícones e demais recursos distribuídos. |

## Compatibilidade a provar antes de fechar a arquitetura

| Superfície | Questão prática | Prova mínima |
| --- | --- | --- |
| Windows | Executável, associação de app, terminal e árvore de processos têm capacidades diferentes. Avaliar pseudoconsole e Job Objects quando aplicáveis. | Abrir um caminho com espaços e acentos, responder a um prompt, reiniciar processo com filhos e preservar um processo alheio. [Pseudoconsoles](https://learn.microsoft.com/en-us/windows/console/pseudoconsoles) · [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) |
| Linux | Definir escopo de distribuição, sessão gráfica e adaptador. Investigar portal de desktop remoto e consentimento do ambiente para entrada e captura. | Repetir o percurso em Wayland e, se incluído na matriz aprovada, X11. Registrar comportamento sem bandeja e com captura recusada. [RemoteDesktop portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html) |
| macOS | Separar abertura de bundle, captura autorizada e encaminhamento de entrada. Avaliar a captura de janela com a API disponível. | Abrir app já em execução, distinguir despacho de posse, recusar e depois conceder captura. Testar teclado e revogação separadamente. [ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit) |
| NetBird | Consultar cliente e pares visíveis na rede self-hosted do usuário. | Cliente ausente, conectado, offline e usuário sem permissão. [CLI](https://docs.netbird.io/get-started/cli) |
| ZeroTier | Entrar/sair de rede específica, interpretar interfaces, associação e peers de infraestrutura. | Duas redes cadastradas, uma autorizada e uma pendente. Sair de uma preserva a outra. [CLI](https://docs.zerotier.com/cli/) |
| Headscale | O cliente compatível usa um servidor de coordenação próprio. | Comprovar login e seleção do servidor por plataforma e reconexão sem expor credencial no log. [Servidor de coordenação próprio](https://tailscale.com/docs/how-to/set-up-custom-coordination-server) |

## Hipóteses mensuráveis para o SDD

São valores de partida propostos, sujeitos a benchmark e decisão D07. Para medições, registrar SO, CPU, RAM, versão do app, ferramenta do projeto, intervalo, tamanho da amostra e estado frio/quente. Separar custo do launcher e tempo dos comandos do usuário.

| Indicador | Proposta para o experimento | Instrumentação |
| --- | --- | --- |
| Resposta ao clique em Start | Atualização visual local em até 200 ms no p95 | 30 inícios quentes em cada host de referência, entre evento de UI e primeiro estado visível |
| Fluxo de terminal | Dois serviços, 1.000 linhas/s no total por 60 s. p95 de até 500 ms até apresentação quando seguindo a saída | Gerador determinístico com sequência e timestamp. Registrar perdas na origem, spool e vista separadamente. Medir também rolagem pausada. |
| Biblioteca | Filtrar 500 projetos em até 150 ms no p95 após entrada | Amostra local preenchida, 30 buscas, com e sem filtro de grupos |
| Amostragem | Proposta de uma leitura por segundo por árvore ativa | Comparar com ferramenta de referência do SO sob carga fixa e validar a unidade exibida |
| Recursos persistentes | Fila de eventos e histórico com orçamentos finitos | Sob carga prolongada, provar que memória deixa de crescer e que atingir a política de retenção não derruba o processo |

## Ciclo de entrega dentro da v1

Começar pela jornada local vertical em um SO, com cadastro, execução e evento real. Exercitar cedo a mesma jornada em todos os adaptadores nativos. Em paralelo ao desenho da biblioteca, realizar provas de captura/entrada e identidade privada, pois elas podem mudar a arquitetura. Integrar perfis, observabilidade e recuperação antes de declarar o fluxo compartilhável. Fechar a release com os três provedores, dois ambientes móveis, distribuição e a matriz de aceite. Nenhuma dessas ondas altera o escopo do lançamento.
