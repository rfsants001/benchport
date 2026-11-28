# Registro de decisões, hipóteses e riscos

## Decisões de produto já tomadas

| Assunto | Decisão e consequência |
| --- | --- |
| Localidade | O host inicia e gerencia os processos. A rede leva o aparelho ao recurso autorizado que continua rodando no host. |
| Versão | Todas as capacidades do PRD integram a primeira versão. O desenvolvimento pode ocorrer em incrementos internos. |
| Plataformas | Aplicativo desktop em Linux, Windows e macOS. Android e iOS entram como clientes para teste privado de web e acesso a desktop. |
| Redes | NetBird, ZeroTier e Headscale com clientes compatíveis fazem parte da v1. Administração e visibilidade têm limites por provedor. |
| Identidade | Nome Benchport, interface em inglês, aparência retrô aprovada, temas Paper/Carbon/sistema, destaque ajustável, ASCII e movimento reduzido. |
| Trabalho diário | Projeto, perfil, sessão e grupo são objetos distintos. Abas e Split têm controles e rolagem independentes. Uma execução compartilhada tem identidade única. |

## Decisões que o SDD precisa conduzir

Os responsáveis abaixo são papéis sugeridos. Uma escolha que mude a experiência acordada deve voltar ao dono do produto com alternativas e impacto. O desenho das outras áreas pode avançar enquanto uma hipótese é validada.

| ID | Pergunta e alternativas | Evidência para decidir | Responsável e efeito |
| --- | --- | --- | --- |
| D01 | Qual shell desktop e linguagem do núcleo? Comparar, por exemplo, Tauri com núcleo nativo, Electron com supervisor separado ou uma UI desktop nativa. | Mesmo recorte em três hosts: terminal com resize e input, processo filho, reabertura da janela, custo ocioso e distribuição. Documentar custo de manutenção. | Arquitetura desktop. Afeta IPC, UI e empacotamento. |
| D02 | Qual a fronteira entre janela, bandeja e supervisor, e qual política após fechar, sair ou cair? | Fechar/reabrir UI, provocar queda e reanexar quando possível. Simular PID reutilizado e serviço independente. Definir reação ao logoff por plataforma. | Engenharia de runtime. Afeta posse e continuidade. |
| D03 | Como persistir configurações e saída e guardar valores sensíveis? Comparar alternativas transacionais com spool separado. | Medir importação, busca, migração interrompida, disco cheio e recuperação sem duplicar registros. Definir retenção, descarte e tratamento de saída arbitrária que pode conter segredos. | Engenharia de dados local. Afeta histórico e diagnóstico. |
| D04 | Como reconhecer o aparelho nos três provedores e aplicar autorização por recurso? Como definir endereço, TLS e rotas privadas? | Dois clientes autorizados na rede com concessões diferentes. Provar que copiar URL não amplia acesso. Testar expiração em canal longo, troca de IP, DNS/Host do dev server e queda da VPN. | Engenharia de rede. Bloqueia o desenho final de prévia e handoff. |
| D05 | Qual mecanismo de captura e entrada satisfaz desktop remoto por plataforma e rede? Janela específica, seletores do sistema e alternativas têm capacidades diferentes. | Prova real em cada SO e telefone, com toque, teclado, escala, negação de permissão e encerramento. Registrar se pode garantir o isolamento do alvo selecionado. | Engenharia nativa + UX. Afeta privacidade e compatibilidade. |
| D06 | Como descobrir, versionar e distribuir receitas? Comparar índice estático versionado e importação por arquivo com catálogo hospedado. | Receita em outra máquina, revisão antes de executar, comportamento offline, atualização da origem e importação de versão incompatível. | Mantenedor da comunidade. Afeta operação do catálogo. |
| D07 | Quais orçamentos de latência, memória, retenção e carga são realistas? | Aplicar os experimentos do TRD, comparar hosts e estabelecer limites acompanhados do perfil das máquinas. | Engenharia de performance + produto. Afeta critérios quantitativos. |
| D08 | Quais versões mínimas de SO, arquiteturas, formatos de pacote, licenças e estratégia de assinatura? | Inventário por binário, componente e recurso visual. Construção limpa, instalação/atualização em cada plataforma e verificação dos avisos de redistribuição. | Mantenedor de release. Afeta publicação open source. |
| D09 | Qual política de instâncias, dependências externas e falha parcial? | Mesma API em duas sessões, perfis incompatíveis, porta ocupada por app externo, Stop durante Start, retry após alteração do perfil. Explicitar o comportamento para cada caso. | Engenharia do supervisor + produto. Afeta previsibilidade dos controles. |
| D10 | Como abstrair capacidades de terminal e garantir acessibilidade em uma saída interativa? | PTY e pipes, texto reescrito na mesma linha, unicode, resize, cópia filtrada, navegação por teclado e leitor de tela sob carga. | Engenharia desktop + UX. Afeta qualidade do terminal. |

## Fronteiras de confiança para o desenho

| Recurso | Quem concede acesso | Limite que precisa ser verificável |
| --- | --- | --- |
| Comando e terminal do host | Operador local escolhe perfil e inicia | Receita, manifesto e saída de processo são dados ao serem exibidos. Entrada de terminal fica ligada a processo e sessão autorizados no host. |
| Prévia de um projeto | Operador seleciona projeto, rotas e rede | Checar o recurso e o destinatário no host, inclusive em subrotas, streams e reaberturas. Nunca generalizar uma rota válida para qualquer porta do PC. |
| Acesso temporário | Operador define aparelho e prazo | Decisão de acesso usa autoridade do host. Falha do cliente ou relógio do telefone não prolonga a concessão. Encerrar o acesso não para a aplicação. |
| Janela e dispositivos de entrada | Operador autoriza o alvo com as permissões pertinentes | Mostrar no host quando existe sessão remota. Conter captura e entrada ao escopo concedido, interromper na revogação e registrar motivo sem gravar a tela como log. |
| Histórico e diagnóstico | Usuário local controla dados da máquina | Redigir campos de segredo fornecidos ao launcher e restringir leitura da saída armazenada. Um processo pode imprimir dados arbitrários. O desenho deve prever retenção e limites da redação. |

## Registro de riscos

| Risco | Como aparece para o usuário | Mitigação a provar |
| --- | --- | --- |
| Parada de processo alheio ou usado por outra sessão | Outro projeto cai ao clicar Stop | Identidade estável, vínculo de posse e revalidação no momento da ação. A08–A10 e A20. |
| Rede privada acessa conteúdo fora da concessão | Link de teste abre outra aplicação ou sobrevive à revogação | Regra de destino fechada e revalidação em canais ativos. A15–A17. |
| Front funciona no host e falha no telefone | Página carrega e lista de pedidos fica vazia | Mesmo fluxo de dados do usuário via rede móvel e rota de API resolvida. A15. |
| Capacidades do SO divergem | App gráfico parece pronto ou capturado sem evidência | Declarar capacidade real e pedir consentimento compatível. A10 e A17. |
| Saída em excesso trava a janela ou consome o disco | Scroll para, dados somem sem indicação | Buffer e retenção limitados, cursor retomável e indicação de truncamento. A11 e testes de carga. |
| Receita ou snapshot carrega dado pessoal | Perfil comunitário contém token ou caminho doméstico | Formato portátil e revisão local antes de compartilhar, com campos sensíveis excluídos. A13 e A18. |
| Manutenção da v1 supera a capacidade disponível | Uma integração só funciona no ambiente de quem a escreveu | Construções verticais e provas antecipadas de alto risco, matriz de plataforma explícita, decisão de produto sobre desvios. |

Para cada decisão concluída, o SDD deve registrar data, autor, alternativas, evidência observada, consequência e gatilho de revisão. Um experimento ainda não executado permanece identificado como tal.
