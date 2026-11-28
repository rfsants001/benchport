# Domínio, estados e contratos de referência

Os nomes de campos são conceituais. O SDD pode ajustar a representação, desde que preserve as relações, garantias e resultados observáveis.

## Entidades e relações

| Entidade | Informações mínimas | Relações e invariantes |
| --- | --- | --- |
| Project | ID, tipo de origem, referência local, nome, ícone, metadados e origem da versão | Possui perfis. Alterar nome ou caminho preserva identidade. |
| Group, Membership, SavedView | ID, pai opcional, aparência, posição, fixação, filtro e layout | Hierarquia acíclica. Associação projeto/grupo é única e tem ordem própria. Sessão favorita referencia definição salva. |
| RunProfile, Step | Revisão, diretório, comando, argumentos, referências de ambiente, parâmetros de porta, etapas e checagens | Um perfil pertence a um projeto. A tentativa iniciada conserva a revisão usada. Etapas têm ID estável, posição, obrigatoriedade e entradas observadas. |
| Dependency | Perfil consumidor, perfil provedor e condição | A seta consumidor → provedor significa que o provedor precisa satisfazer a condição primeiro. Ciclo impede salvar o vínculo. |
| SessionDefinition, SessionRun | Nome, perfis e vista preferida / ID, instante e membros efetivos | Editar a definição salva só altera partidas futuras. Uma execução física pode atender a duas sessões ativas. |
| Run, StepAttempt, RunLease | Identidade e origem da execução, evidência de posse, revisão efetiva, estado, código de saída e sequência de tentativas | A sessão adquire uma referência à execução. Uma tentativa nova não sobrescreve a anterior. PID é um atributo, nunca a identidade completa. |
| RuntimeSnapshot, OutputEvent, Sample | Ferramenta, fonte, valores redigidos, hora, sequência, execução, canal e unidade | O comparativo usa evidência capturada naquela execução. Registros históricos permanecem interpretáveis após troca de perfil. |
| NetworkProfile, PeerObservation | Provedor, perfil externo, estado e observações com tempo/fonte | Identificador de aparelho tem escopo do provedor e rede. Ausência na lista local pode significar falta de visibilidade. |
| Preview, Grant, RemoteSession | Execução/rotas, interface, recurso publicado, identidade autorizada, expiração, revogação e alvo de captura | Concessão referencia um recurso e uma capacidade. Retirar a prévia invalida suas concessões. Permissão web e controle de janela são distintas. |
| Recipe, Preferences | Versão e origem da receita, perfil proposto / tema, cor, movimento, atalhos e comportamento da janela | Importação gera perfil local revisado. Preferências e segredos pertencem à máquina/usuário. |

## Fluxo nominal e concorrente

**Exemplo fictício.** O grupo Aurora Store contém Storefront e Orders API. O perfil Develop da loja depende de Develop da API, com resposta de saúde. As sessões Checkout mobile e Admin tools usam essa API com a mesma configuração. Iniciar as duas em paralelo deve produzir uma execução da API, duas referências e a ordem de prontidão correta. Se a configuração efetiva for incompatível, apresentar a diferença ou conflito e exigir uma escolha local. Não reaproveitar silenciosamente um serviço com outros parâmetros.

1. O host resolve IDs e revisões, valida alvos e gera um plano. Ao efetivar o plano, revalida disponibilidade e mudanças observadas desde a prévia. Um clique repetido para a mesma intenção recebe o resultado existente.
2. O supervisor adquire ou cria a referência de cada serviço e registra a tentativa antes de anunciar que ele está ativo. Prontidão antiga ou resposta de um serviço desconhecido exige nova correlação. Um processo externo só pode satisfazer uma dependência com associação local explícita.
3. Ao parar Checkout mobile, o supervisor libera suas referências e encerra, em ordem inversa, somente processos gerenciados que ficaram sem consumidores e cuja política da sessão permite parar. A API continua servindo Admin tools.
4. Em falha parcial, registrar quais etapas rodaram, quais recursos o supervisor criou e quais sessões ainda os utilizam. Proposta de política: manter disponíveis os serviços saudáveis já iniciados para diagnóstico, indicar que continuam ativos e oferecer Stop session. O SDD deve documentar a limpeza se o usuário cancelar durante a partida.

## Estados e evidência

| Origem | Evento verificável | Saída esperada |
| --- | --- | --- |
| Stopped / tentativa encerrada | Intenção aceita, dependência pendente | Waiting com o nome do bloqueador, ou Starting quando liberado |
| Starting | Processo próprio observado | Running; a presença de um PID ainda não confirma resposta da aplicação |
| Running | Checagem configurada satisfeita pela execução corrente | Ready, com hora e critério |
| Launch solicitado por associação do sistema | SO aceita o pedido, sem evidência de processo controlável | Launch requested, com capacidades declaradas ao operador |
| Waiting/Starting | Dependência falhou, timeout ou usuário cancelou | Motivo distinto, tentativa preservada, sucessoras bloqueadas e ação de recuperação |
| Running/Ready | Tarefa finita sai com sucesso, processo falha ou usuário para | Completed, Failed ou Stopped conforme intenção, tipo e código observado |
| Ready | Checagem deixa de responder, processo continua vivo | Exibir perda de prontidão e dependentes afetados. Capturar nova observação para recuperar Ready. |
| Qualquer estado ativo | Supervisor perde contato ou torna a abrir | Estado desconhecido ou interrompido até reconciliar. Preservar histórico e evitar comando em PID reutilizado. |

**Prontidão e comparação.** Para serviço com checagem, referência saudável é a última execução que a satisfez. Para tarefa finita, é a última concluída com sucesso. Para serviço sem verificação, mostrar a última execução observada com a qual se compara e identificar o critério. Guardar snapshots sem material confidencial.

## Contratos de operação

| Operação lógica | Entrada | Resultado, repetição ou falha |
| --- | --- | --- |
| PlanStart / Start | IDs de perfil ou sessão, revisão e opções desta partida | Plano com ações ordenadas e motivos; Start retorna ID da sessão/tentativa. Deduplicar a intenção repetida e reportar configuração alterada. |
| Stop / Restart | ID da execução ou sessão, impacto apresentado e identidade vigente | Stop repetido de alvo já encerrado é seguro. Restart cria nova tentativa e liga o histórico. Se surgirem dependentes entre resumo e confirmação, atualizar impacto. |
| RetryStep | Tentativa anterior, etapa e revisão ativa | Reavaliar arquivos e condições. Mudança na definição exige novo plano. Falha anterior permanece consultável. |
| AttachTerminal / SendInput | ID de execução, cursor de saída, tamanho do terminal e capacidade de entrada local | Replay disponível até o cursor vivo ou indicação de trecho expirado. Entrada vai somente para o processo local selecionado. |
| SubscribeEvents | Escopo de sessão/execução e último cursor observado | Entregar eventos ordenados e identificáveis. Reconectar sem duplicar linhas visíveis. Horários de parede podem coincidir ou regredir. |
| Publish / Grant / Revoke | Alvo local aprovado, rotas, recurso, identidade privada e duração | Retornar endereço privado e status de concessão. Repetir revogação é seguro. Interromper conexões quando a concessão perder validade. |
| OpenRemote / EndViewing | Identidade, janela/dispositivo de destino, capacidades e consentimento | Abrir visualização autorizada e opcional entrada. Encerrar visualização libera captura e recursos. O app no host segue seu ciclo próprio. |

## Falhas que precisam atravessar a interface

Pasta ausente → Locate folder. Ferramenta ausente → Choose executable. Porta ocupada → identificar proprietário quando possível e editar porta. Checagem vencida → abrir saída da dependência. Cliente VPN indisponível → configurar provedor. Acesso negado → mostrar qual ação e recurso exigem permissão. Host inalcançável → expor última observação. Toda falha carrega ID de correlação, alvo, fase e ação de recuperação. O SDD define o formato no transporte escolhido.

## Exemplo integrado para acompanhar as sequências do SDD

Este exemplo define valores de teste. Os nomes de operações e o formato serializado podem mudar no desenho final.

| Instante | Intenção ou evidência | Estado que o usuário deve conseguir reconstruir |
| --- | --- | --- |
| 10h42min00s | Start de Checkout mobile, intenção I-41. Perfis storefront/develop rev. 3 e orders-api/develop rev. 7 | Plano S-12 seleciona CMD do front, dependência da API, porta esperada 5173 e health da API em 8000 |
| 10h42min01s | Processo próprio R-80 abre para orders-api. A checagem ainda aguarda resposta | R-80 Running, Storefront Waiting for Orders API. S-12 mantém uma referência a R-80 |
| 10h42min02s | Admin tools inicia S-13 com o mesmo perfil da API. A intenção I-41 é recebida de novo | S-13 reutiliza R-80. I-41 devolve S-12. Continua existindo uma única API |
| 10h42min03s | Checagem da API responde para R-80. Supervisor inicia R-81 para storefront | API Ready, front Starting. Salvar a evidência de prontidão e as revisões efetivas |
| 10h42min04s | Checagem do front responde. Usuário publica a rota da loja e da API e concede acesso ao telefone T até 11h | Prévia W-9 ligada a R-81, rota /api apontando para R-80, concessão G-5 vinculada a T e W-9 |
| 10h48min12s | Operador revoga G-5 durante a consulta de pedidos e seleciona Stop session em S-12 | T perde acesso concedido. R-81 para. R-80 segue Ready por causa de S-13. A UI explica o serviço mantido |
| 10h49min00s | Última referência de R-80 é liberada por S-13 | A API iniciada pelo supervisor pode ser encerrada e seu resultado fica no histórico |

**Contrato de saída ilustrativo.** Um evento de saída da API tem cursor do host 1042, execução R-80, tentativa 1, canal combinado se usou PTY e texto “GET /orders 200”. Uma vista que consumiu até 1041 solicita a partir desse cursor. O supervisor pode entregar 1042 e seguintes ou indicar que parte expirou pela retenção. Uma segunda inscrição da mesma vista não duplica a linha. Um evento de saída do front com timestamp idêntico conserva cursor e origem distintos.
