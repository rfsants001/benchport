# SDD · Benchport v1 · Software Design Document

**Status do documento:** desenho da v1 para implementação incremental.
**Data:** 27 de novembro de 2026. **Autor do desenho:** arquitetura Benchport.
**Idioma:** corpo em português (como o pacote `docs/v1`), rótulos de interface em inglês.

> Este SDD cumpre a [instrução de handoff](07-handoff-claude.md). Ele escolhe uma
> arquitetura, justifica as alternativas, mapeia P01–P20 e T01–T14 para componente,
> decisão e teste, e marca separadamente o que é **comprovado**, **inferido de
> documentação** e **pendente de experimento**. Nenhum experimento de hardware,
> compatibilidade de SO, VPN real ou aparelho físico é declarado executado só
> porque a API tem documentação. O aceite deste SDD comprova cobertura de desenho;
> o aceite da v1 exige testes sobre o produto ([06-aceite.md](06-aceite.md)).

## Convenções

- **B/P/T/A/D** referenciam os IDs do pacote (negócio, produto, técnico, aceite, decisão).
- **Comprovado** = exercitado contra código executável nesta base. **Inferido** =
  derivado de documentação oficial da API/SO, sem execução. **Pendente** = exige
  experimento em SO, provedor ou aparelho ainda não realizado.
- Rótulos entre aspas e em inglês (`Start`, `Stop Orders API`, `Jump to latest`,
  `Locate folder`, `Launch requested`) são os textos de interface.

---

## 1. Contexto e objetivos

### 1.1 Jornada principal e atores

O **host** é o computador do desenvolvedor; ele inicia e gerencia todos os
processos. Os atores são: o **desenvolvedor no host** (cataloga, executa, observa,
compartilha), a **pessoa que testa em outro aparelho** (consome uma prévia ou um
desktop remoto autorizado), o **mantenedor open source** (publica receitas
portáveis) e o **contribuidor do Benchport** (reproduz a matriz de aceite).

A jornada canônica (PRD §Jornada) é: cadastrar `Storefront` e `Orders API` →
marcar a API como dependência do front → iniciar uma sessão salva → comparar os
dois serviços em `Split` → compartilhar o checkout com um telefone autorizado →
encerrar a prévia e a sessão preservando um serviço que outra sessão ainda usa.

### 1.2 Objetivos de negócio e o valor que o desenho produz

| ID | Objetivo | Decisão de desenho que entrega valor | Como medir (B = hipótese) |
| --- | --- | --- | --- |
| B01 | Reduzir esforço de retomada | `SessionDefinition` + plano reentrante: um gesto `Start` reusa serviços vivos e só inicia o que falta (§4, §5) | Contar ações manuais até o conjunto iniciar; medir espera do app à parte |
| B02 | Falhas localizáveis e recuperáveis | Estados `Running`/`Ready`/`Failed` com motivo, `StepAttempt` preservada, comparação com última execução saudável (§3, §5) | 4/5 participantes acham a origem e abrem a saída certa em ≤30 s |
| B03 | Testes privados fora do PC | `Preview`/`Grant` com destino fechado e revogação que derruba conexão viva (§6, §7) | Abrir checkout em rede móvel, alterar pedido, perder acesso ao revogar |
| B04 | Organizar biblioteca crescente | `Group`/`Membership`/`SavedView`, estado único por projeto em vários grupos (§3) | Encontrar projeto por grupo/busca; distinguir estado nos dois temas |
| B05 | Uso e contribuição multiplataforma | Núcleo portável + adaptadores de SO atrás de traits; receita sem caminho pessoal (§2, §6) | Rodar a jornada em Linux/Windows/macOS; importar receita e trocar só valores locais |

### 1.3 Restrições e fronteiras

O mandato é **gerência de processos locais**. Homologação, deploy e hospedagem
comercial estão fora. A interface e a execução local funcionam **sem internet**
(dadas as ferramentas locais); catálogo remoto de receitas e acesso de outros
aparelhos têm dependências de conectividade próprias. O usuário controla o que
compartilha, com quem e por quanto tempo. Distribuição open source sob **MIT**
(D08, §9), com inventário de redistribuição.

---

## 2. Arquitetura e alternativas

### 2.1 Decisão D01 — shell desktop e linguagem do núcleo: **Tauri 2 + núcleo Rust + UI web**

**Escolhido.** Um binário Tauri 2 com o núcleo de supervisão em Rust e a interface
em WebView (React + TypeScript). A lógica de domínio vive em um crate de biblioteca
**`benchport-core`** independente do Tauri, para ser testável headless; o crate
**`benchport`** (binário Tauri) é a casca que liga núcleo, IPC e janela.

**Por que atende cada superfície do TRD:**

| Requisito de plataforma | Como o Tauri+Rust atende | Classe |
| --- | --- | --- |
| Terminal interativo (resize, input) | `portable-pty` abre PTY nativo (ConPTY no Windows, `openpty` em Unix) | Inferido → a comprovar na fatia P1 |
| Processos filhos e árvore | `std::process`/`tokio::process` + Job Objects (Win) / grupos de processo (Unix) | Inferido → P1/P2 |
| Bandeja e menu | API de tray do Tauri 2 (`tauri::tray`) | Inferido → P2 |
| Abrir app nativo | `std::process::Command` + associação do SO (`open`/`xdg-open`/`start`) | Inferido → P2 |
| Métricas por processo | `sysinfo` amostra CPU/RAM por árvore | Inferido → P2 |
| VPN | CLIs dos provedores via `Command` (NetBird/ZeroTier/Headscale) | Parcial: ZeroTier local; resto pendente |
| Captura de janela | Adaptadores nativos (ScreenCaptureKit/portal xdg/Windows) atrás de trait | Pendente (experimento D05) |
| Distribuição 3 SOs | `tauri bundle`: `.deb`/`.rpm`/`.AppImage`, `.msi`/NSIS, `.app`/`.dmg` | Inferido → P4 |

**Alternativas e trade-offs (registrados para D01):**

- **Electron + supervisor separado:** runtime maior e ocioso mais caro; o
  supervisor seria processo Node ou nativo à parte, duplicando IPC; controle de
  processo e PTY exige módulos nativos adicionais. Vantagem: ecossistema JS maior.
  Rejeitado pelo custo de runtime e pela supervisão nativa mais fraca.
- **UI desktop nativa (uma por SO ou um toolkit como Qt):** melhor integração de
  SO, mas ~3× o custo para 35 vistas com dois temas e abertura ASCII, e divergência
  visual entre plataformas. Rejeitado pelo custo de UI e manutenção.
- **Consequência da escolha:** afeta IPC (comandos + eventos Tauri), empacotamento
  e o fato de a UI ser WebView (variação de motor por SO — WebKitGTK no Linux,
  WebView2 no Windows, WKWebView no macOS; a §6 trata a matriz).

### 2.2 Diagrama de contexto

```mermaid
flowchart LR
  Dev[Desenvolvedor no host] -->|intenção| UI[Benchport UI - WebView]
  UI <-->|comandos / eventos| Core[Núcleo Benchport - Rust]
  Core -->|spawn/observa/finaliza| Proc[Processos do projeto]
  Core -->|amostra| OS[(SO: PTY, árvore, métricas, tray)]
  Core -->|CLI| VPN[Cliente VPN: NetBird / ZeroTier / Headscale]
  Phone[Telefone / outro PC autorizado] -->|rede privada| VPN
  Phone -->|prévia web / desktop remoto| Core
  Core <-->|SQLite + spool| Data[(Dados locais)]
```

### 2.3 Componentes do núcleo (`benchport-core`)

```mermaid
flowchart TB
  subgraph Core[benchport-core]
    Catalog[catalog: Project/Profile/Group/Session]
    Planner[planner: DAG + plano revisável]
    Supervisor[supervisor: Run/RunLease/estado]
    Pty[pty: PTY vs pipe, spool ordenado]
    Metrics[metrics: sysinfo por árvore]
    Persist[persistence: SQLite + output spool]
    Network[network: VpnAdapter + preview/grant/revoke]
    Remote[remote: captura/entrada por SO]
    OsAdapter[os: adaptador de processo por SO]
  end
  Planner --> Catalog
  Supervisor --> Planner
  Supervisor --> OsAdapter
  Supervisor --> Pty
  Supervisor --> Metrics
  Supervisor --> Persist
  Network --> Supervisor
  Remote --> Network
```

Cada fronteira do TRD §Fronteiras é um módulo. **Interface desktop** (casca Tauri)
encaminha comandos ao supervisor; **catálogo/planejador** resolve configuração e
valida o DAG; **supervisor/adaptador de SO** possui o ciclo de vida de processos;
**terminal/histórico** entrega fluxo vivo e consulta; **adaptadores de rede** e
**acesso privado** são responsabilidades separadas (uma prévia não concede o canal
de controle local); **dados locais** mantêm identidade, relações, histórico e
preferências.

### 2.4 Fronteiras de processo e “o que continua vivo ao recolher a janela”

O **ciclo de vida da janela é independente do ciclo de execução** (TRD T13). Os
processos do projeto são filhos do **núcleo**, não da WebView. Ao recolher a janela
para a bandeja, a WebView pode parar de pintar, mas o núcleo Tauri segue vivo
supervisionando os processos; reabrir reanexa a UI ao estado corrente por replay de
cursor (§4). Ao **sair** (`Quit`), a UI apresenta impacto (o que será encerrado) e
o núcleo encerra em ordem inversa apenas os processos gerenciados sem consumidores.

Separação de planos:
- **Plano de controle local** (núcleo + UI no host): inicia/para processos, envia
  entrada ao terminal, administra VPN. Nunca exposto a um aparelho remoto.
- **Dados privados** (conteúdo de uma prévia): encaminhados a um aparelho
  autorizado, com destino fechado.
- **Visualização remota** (desktop remoto): captura/entrada de uma janela
  específica, com consentimento e indicação no host.

---

## 3. Domínio e persistência

### 3.1 Entidades e invariantes (deriva de [04-dominio-contratos.md](04-dominio-contratos.md))

| Entidade | Campos mínimos | Invariantes |
| --- | --- | --- |
| `Project` | id, origin_kind (folder/app/portable), local_ref, name, icon, version_source | id estável, independente de caminho/nome; renomear ou mover preserva id |
| `RunProfile` | id, project_id, revision, dir, command, args, env_refs, port_params | pertence a um projeto; a tentativa iniciada conserva a revisão usada |
| `Step` | id, profile_id, position, command, condition, required, observed_inputs | id estável; ordem própria; obrigatória vs opcional |
| `Dependency` | consumer_profile, provider_profile, condition | aresta consumidor→provedor; ciclo impede salvar |
| `Group`/`Membership`/`SavedView` | id, parent?, aparência, posição, pin, filter, layout | hierarquia acíclica; associação projeto↔grupo única e ordenável; estado é do projeto, não da associação |
| `SessionDefinition`/`SessionRun` | nome, profiles[], preferred_view / id, instante, membros efetivos | editar definição só afeta partidas futuras; uma execução física atende a duas sessões |
| `Run`/`StepAttempt`/`RunLease` | identidade+origem, evidência de posse, revisão efetiva, estado, exit_code, seq | sessão adquire referência; tentativa nova não sobrescreve anterior; PID é atributo, nunca identidade |
| `RuntimeSnapshot`/`OutputEvent`/`Sample` | tool, source, valores redigidos, hora, seq, run, channel, unit | comparação usa evidência daquela execução; histórico legível após troca de perfil |
| `NetworkProfile`/`PeerObservation` | provider, external_profile, estado, observações (tempo/fonte) | id de aparelho tem escopo provedor+rede; ausência pode ser falta de visibilidade |
| `Preview`/`Grant`/`RemoteSession` | run/rotas, interface, recurso, identidade, expiração, revogação, alvo de captura | retirar prévia invalida concessões; permissão web ≠ controle de janela |
| `Recipe`/`Preferences` | versão/origem, perfil proposto / tema, cor, movimento, atalhos, janela | importação gera perfil local revisado; preferências/segredos pertencem à máquina |

**Distinção que o SDD fixa (handoff):** *grupo* é organização, *perfil* é uma forma
de executar um projeto, *sessão* é intenção de iniciar junto, *execução física*
(`Run`) é um processo real com identidade única. Só a **dependência** impõe espera.

### 3.2 Esquema lógico e persistência (D03)

Dois armazenamentos separados, como o TRD T08 exige:

1. **SQLite** (`benchport.db`) para configuração e metadados: projetos, perfis,
   passos, dependências, grupos, vistas, sessões, histórico de execução (sem a
   saída bruta), preferências. Escritas dependentes em **transação** (ex.: salvar
   perfil + passos é atômico). Esquema **versionado** (`schema_version`), migração
   idempotente e simulável; cópia de recuperação antes de migrar.
2. **Output spool** (arquivos append-only por `Run`, ex.: `spool/<run_id>.log`
   com índice de cursor) para a saída do terminal, com **orçamento de retenção**
   finito (por execução e global). A saída pode conter dados arbitrários; é tratada
   como conteúdo inerte e sujeita a **redação** de segredos conhecidos (§7).

**Reparo de pasta movida:** `Project.local_ref` guarda o caminho e um identificador
estável do sistema de arquivos quando disponível. Pasta ausente → estado de erro
com `Locate folder`; reapontar atualiza `local_ref` **preservando** id, perfis,
grupos e histórico (A01). Deduplicação de origem respeita FS, monorepo e
identificadores de app (T01).

**Falhas de dados que atravessam a UI:** migração interrompida → restaura a cópia
anterior com diagnóstico; disco cheio → falha fechada sem corromper a base;
credenciais do SO indisponíveis → degrada para funcionalidade local e sinaliza.

---

## 4. Contratos e concorrência

### 4.1 Operações lógicas (IPC)

Transporte: comandos Tauri (request/response) + canais de eventos (stream). Cada
operação carrega **ID de correlação**; toda falha carrega `{correlation_id, target,
phase, recovery_action}` (04-dominio §Falhas).

| Operação | Entrada | Resultado / repetição / falha |
| --- | --- | --- |
| `PlanStart` / `Start` | ids de perfil/sessão, revisão, opções | plano ordenado com motivos; `Start` devolve id de sessão/tentativa; **intenção repetida é deduplicada** e reporta configuração alterada |
| `Stop` / `Restart` | id de execução/sessão, impacto, identidade vigente | `Stop` de alvo já encerrado é seguro (idempotente); `Restart` cria nova tentativa e liga o histórico; dependentes surgidos entre resumo e confirmação atualizam o impacto |
| `RetryStep` | tentativa, etapa, revisão ativa | reavalia arquivos/condições; mudança na definição exige novo plano; falha anterior permanece consultável |
| `AttachTerminal` / `SendInput` | run id, cursor, tamanho, capacidade local | replay até o cursor vivo ou indicação de trecho expirado; entrada só ao processo local selecionado |
| `SubscribeEvents` | escopo + último cursor | eventos ordenados e identificáveis; reconexão não duplica linha visível; timestamps de parede podem coincidir/regredir, cursor não |
| `Publish` / `Grant` / `Revoke` | alvo aprovado, rotas, recurso, identidade, duração | endereço privado + status; revogação idempotente; perda de validade interrompe conexões vivas |
| `OpenRemote` / `EndViewing` | identidade, janela/dispositivo, capacidades, consentimento | abre visualização autorizada + entrada opcional; encerrar libera captura; o app no host segue seu ciclo |

### 4.2 Concorrência e propriedade (T04 — revisão de alto impacto)

- **Chave de compatibilidade de execução:** derivada de (projeto, perfil, revisão
  efetiva, cwd, comando, args, env redigido, porta). Duas intenções com a **mesma
  chave** compartilham uma `Run`; chaves divergentes **não** reaproveitam
  silenciosamente — a UI apresenta a diferença e exige escolha local.
- **Aquisição atômica de `RunLease`:** cada sessão adquire uma referência
  (ref-count) à `Run`. A criação da `Run` e o registro da `StepAttempt` acontecem
  **antes** de anunciar `Running`.
- **Serialização por alvo:** `start`/`stop`/`restart` de uma mesma `Run` são
  serializados (fila por alvo) para evitar corrida.
- **Verificação de identidade nativa antes de encerrar:** o supervisor confere a
  evidência de posse (handle/Job Object no Windows, grupo de processo + token de
  início em Unix) **antes** de enviar sinal. **Nunca** assume posse a partir de PID
  ou porta isolados (risco: matar processo alheio — A08/A20).
- **Parada seletiva:** ao parar uma sessão, libera suas referências e encerra, em
  ordem inversa, **apenas** processos gerenciados sem consumidores e cuja política
  permite parar. Serviço externo observado nunca recebe sinal.

### 4.3 Exemplo integrado (timeline fictícia — 04-dominio §Exemplo)

| Instante | Intenção / evidência | Estado reconstruível |
| --- | --- | --- |
| 10:42:00 | `Start` de `Checkout mobile` (I-41); `storefront/develop` rev.3, `orders-api/develop` rev.7 | Plano S-12: CMD do front, dependência da API, porta 5173, health 8000 |
| 10:42:01 | `Run` R-80 abre p/ `orders-api`; health aguarda | R-80 `Running`; Storefront `Waiting for Orders API`; S-12 referencia R-80 |
| 10:42:02 | `Admin tools` inicia S-13 com o mesmo perfil; I-41 chega de novo | S-13 reusa R-80; I-41 devolve S-12; **uma** API |
| 10:42:03 | health da API responde p/ R-80; sobe R-81 (storefront) | API `Ready`; front `Starting`; salva evidência de prontidão e revisões |
| 10:42:04 | front responde; publica rota da loja+API; concede ao telefone T até 11h | Prévia W-9 → R-81, `/api` → R-80, concessão G-5 → (T, W-9) |
| 10:48:12 | revoga G-5 durante consulta; `Stop session` em S-12 | T perde acesso **na conexão viva**; R-81 para; R-80 segue `Ready` por S-13; a UI explica o serviço mantido |
| 10:49:00 | última referência de R-80 (S-13) é liberada | R-80 pode ser encerrada; resultado vai ao histórico |

**Contrato de saída:** evento `{host_cursor:1042, run:R-80, attempt:1, channel:combined,
text:"GET /orders 200"}`. Uma vista em 1041 pede a partir de 1042; o supervisor
entrega 1042+ ou sinaliza expiração por retenção. Reinscrição não duplica. Um
evento do front com timestamp idêntico tem cursor e origem distintos.

---

## 5. Sequências e estados

### 5.1 Máquina de estados de uma execução

```mermaid
stateDiagram-v2
  [*] --> Stopped
  Stopped --> Waiting: intenção, dependência pendente
  Waiting --> Starting: dependência satisfeita
  Stopped --> Starting: sem dependência
  Starting --> Running: processo próprio observado
  Running --> Ready: checagem satisfeita pela execução corrente
  Ready --> Running: checagem deixa de responder (processo vivo) → perda de prontidão
  Starting --> Failed: dependência falhou / timeout
  Waiting --> Stopped: usuário cancela (tentativa preservada)
  Running --> Completed: tarefa finita sai com sucesso
  Running --> Failed: processo falha
  Running --> Stopped: usuário para
  Running --> Unknown: supervisor perde contato
  Ready --> Unknown: supervisor perde contato
  Unknown --> Running: reconciliação confirma processo
  Unknown --> Stopped: reconciliação não encontra processo
```

`Launch requested` é um estado paralelo para app entregue ao SO sem processo
controlável (associação de sistema): declara capacidades ao operador, sem alegar
posse (04-dominio §Estados).

### 5.2 Fluxos (cada um com um caminho de falha/revogação e a ação que chega à UI)

- **Start com dependências:** plano → revalida disponibilidade → adquire/cria
  `Run` da API → health → sobe front. **Falha:** health estoura timeout → front
  `Waiting`→`Failed` com motivo “Orders API not ready”, botão `Open Orders API
  output`; tentativa preservada; sucessoras bloqueadas (A05, A07, A08).
- **Retry/Restart:** `RetryStep` reavalia entradas; `Restart` cria `Run` nova
  ligada ao histórico. **Falha:** build obrigatório falha → impede servir artefato
  antigo; `Retry step` reavalia; novo build saudável libera `Start` (A05).
- **Parada compartilhada:** `Stop session` lista impacto; encerra alvo; preserva
  serviço usado por outra sessão/externo. **Revogação concorrente:** dependente
  surge entre resumo e confirmação → impacto atualizado antes de agir (A09).
- **Reconciliação pós-queda:** ao reabrir, execuções ativas entram em `Unknown`
  até reconciliar por evidência de posse; PID reaproveitado **não** recebe sinal;
  histórico preservado (A20).
- **Prévia:** `Publish` → endereço + QR; `/api` resolvida para a `Run` da API.
  **Revogação:** `Revoke`/expiração encerra a conexão viva e impede reabertura,
  inclusive para URL copiada (A15, A16).
- **Desktop remoto:** `OpenRemote` pede consentimento de captura/entrada de janela
  específica. **Negação:** janela permanece privada; conceder depois ativa captura;
  `End viewing` libera e mantém o app no host (A17).

---

## 6. Desenho por SO e provedor

### 6.1 Matriz de capacidades (classe: Comprovado / Inferido / Pendente)

| Superfície | Linux (Wayland/X11) | Windows | macOS |
| --- | --- | --- | --- |
| PTY interativo + resize/input | `openpty` via portable-pty — **Inferido**, a comprovar P1 | ConPTY via portable-pty — **Inferido** | `openpty` — **Inferido** |
| Árvore de processos / kill seguro | grupo de processo + `kill(-pgid)` — **Inferido** | **Job Objects** p/ matar árvore — **Inferido** (doc MS) | grupo de processo — **Inferido** |
| Preservar processo alheio | checar posse antes de sinal — **Comprovado por teste de núcleo** (§10) | idem — **Pendente** (sem runner Windows) | idem — **Pendente** |
| Bandeja/menu | pode faltar em alguns compositors Wayland — **Pendente**, exige fallback | tray nativa — **Inferido** | menu bar item — **Inferido** |
| Abrir app nativo | `xdg-open`/exec — **Inferido** | `start`/ShellExecute — **Inferido** | `open -a` — **Inferido** |
| Métricas por processo | `sysinfo` /proc — **Inferido** | `sysinfo` — **Inferido** | `sysinfo` — **Inferido** |
| Captura de janela + entrada | **portal xdg RemoteDesktop** (Wayland) / X11 — **Pendente** (D05) | API Windows — **Pendente** | **ScreenCaptureKit** + consentimento — **Pendente** |
| Empacotamento | `.deb`/`.rpm`/`.AppImage` — **Inferido**, build P4 | `.msi`/NSIS — **Pendente** (sem runner) | `.app`/`.dmg` + assinatura — **Pendente** |

> O ambiente de desenvolvimento atual é **Linux/Wayland**; `zerotier-cli` presente,
> NetBird/Headscale/Tailscale ausentes. Logo, toda célula Windows/macOS e de captura
> é **Pendente** até rodar nos runners respectivos (§10, matriz de 06-aceite).

### 6.2 Matriz de provedores de VPN (P14/T09)

| Provedor | Detecção | Capacidades | Classe |
| --- | --- | --- | --- |
| ZeroTier | `zerotier-cli info/listnetworks/peers` | entrar/sair de rede, interpretar membership e peers | **Parcial comprovável** (cliente presente) |
| NetBird | `netbird status --json` | cliente ausente/conectado/offline, pares visíveis, permissão | **Pendente** (cliente ausente) |
| Headscale | cliente Tailscale compatível + servidor de coordenação próprio | login, seleção de servidor, reconexão sem vazar credencial em log | **Pendente** |

Cada adaptador implementa o trait `VpnAdapter { detect, status, connect, disconnect,
peers }` e **traduz capacidades reais**; o que o provedor não informa aparece como
**desconhecido** (nunca inventado). Desconectar informa impacto e **não** interrompe
processo local (A14).

### 6.3 Identificação de peer e destino privado (D04)

Id de aparelho tem escopo (provedor, rede). A concessão (`Grant`) vincula
`(identidade, recurso, capacidade, validade)`. Copiar a URL **não** amplia acesso:
a decisão é revalidada no host a cada requisição/stream/reabertura, inclusive em
subrotas (`/api`) e conexões persistentes (WebSocket/SSE). Falha fechada quando
identidade, rede ou validade não puder ser confirmada (T10).

---

## 7. Segurança e privacidade

### 7.1 Fronteiras de confiança (08-decisoes §Fronteiras)

| Recurso | Quem concede | Limite verificável |
| --- | --- | --- |
| Comando e terminal do host | operador local | receita/manifesto/saída são **dados** ao exibir; entrada de terminal fica ligada a processo+sessão autorizados no host |
| Prévia de um projeto | operador seleciona projeto/rotas/rede | checar recurso **e** destinatário no host, inclusive subrotas/streams/reaberturas; nunca generalizar rota para qualquer porta |
| Acesso temporário | operador define aparelho+prazo | autoridade do host decide; relógio do telefone não prolonga; encerrar acesso não para a aplicação |
| Janela e entrada (desktop remoto) | operador autoriza alvo | indicar no host quando há sessão remota; conter captura/entrada ao escopo; interromper na revogação; **não gravar a tela como log** |
| Histórico e diagnóstico | usuário local | redigir segredos fornecidos ao launcher; restringir leitura da saída; prever retenção e limites da redação |

### 7.2 Por que uma prévia não expõe controle da máquina

A prévia encaminha **apenas** o conteúdo do alvo publicado (front + rotas
declaradas como `/api`). O **plano de controle** (comandos, entrada de terminal,
VPN, abrir app) nunca é alcançável por um aparelho remoto — ele vive no canal
local núcleo↔UI. Desktop remoto é um canal **separado**, com consentimento
explícito por janela e indicação no host; a captura não vira log.

### 7.3 Revogar uma sessão já aberta

`Revoke`/expiração marca a concessão inválida e o encaminhador fecha o fluxo vivo
(derruba a conexão HTTP/WS corrente) e recusa reabertura, mesmo com URL/token
copiado. Segredos de VPN ficam no provedor ou no cofre do SO; decisões de acesso
são registradas **sem** tokens (A16). Redação: valores de env marcados como
segredo e padrões conhecidos são mascarados em snapshots, comparações e export de
receita (A13, A18).

---

## 8. Front-end desktop e móvel

### 8.1 Estado de navegação e dados reais

O objeto de navegação é o **projeto**. A UI apresenta **processos reais**: front e
API refletem `Run` vivas; números do protótipo são ilustrativos — quando uma
métrica real está indisponível, a UI mostra esse estado (distinguir **zero** de
**amostra ausente**). `Running` depende de processo observado; `Ready` exige
prontidão confirmada da execução corrente.

### 8.2 As 35 vistas (cobertura de [05-ux.md](05-ux.md))

Todas as 35 vistas (páginas 2–36 do atlas) entram na v1. Agrupamento de
implementação:

- **Workspace/terminal (3–6, 11):** Front em foco, API em foco, `Split`, saída
  combinada, projeto parado. Em `Split`, **cada painel conserva alvo de
  `Stop`/`Restart`, filtro e posição de leitura**; versões/caminhos recolhem para
  `Details`; investigar um erro à esquerda não interrompe o acompanhamento à
  direita. Janela estreita volta a abas preservando o par (P11, P12, T13).
- **Execução/planejamento (7, 24, 25, 26):** resumo antes de iniciar (separa
  executar/pular/reusar), etapas/build/portas, edição de etapa, vínculos e
  prontidão (P05, P07, P08).
- **Sessões/parada (8, 9, 10):** sessões salvas, parada de sessão com impacto,
  parar processo nomeado (`Stop Orders API`) (P09).
- **Histórico/diagnóstico (12, 13, 14, 15, 27):** histórico, comparação com última
  saudável, falha de etapa + porta ocupada, recuperação/estados vazios, versões e
  ferramentas (P06, P13).
- **Biblioteca/organização (16–23):** primeiro acesso, biblioteca, grupo em grade,
  personalização/subgrupos, vistas salvas, importação, cadastro de projeto/perfil,
  app instalado/portátil (P01–P04, P10).
- **Rede/compartilhamento (28–31):** VPN e dispositivos, provedores, prévia+QR,
  handoff temporário (P14–P16).
- **Móvel (32):** biblioteca remota, prévia em tela cheia, sessão nativa autorizada
  (P15, P17).
- **Receitas (33, 34):** catálogo, revisão de receita (P18).
- **Preferências/aparência (35, 36) e intro (2):** preferências+bandeja, tema/cores/
  movimento, abertura ASCII (P10, P19, P20).

### 8.3 Identidade visual, acessibilidade e movimento (design-system)

Temas **Paper** (superfície `#F8F1E2`, texto `#302925`, destaque `#903D24`) e
**Carbon** (superfície `#222128`, texto `#F1E7D5`, destaque `#FFAC73`) + tema do
sistema, via tokens em CSS variables trocados em conjunto. Destaque ferrugem/
cobalto/amora/personalizado, com variante legível derivada por tema. Alvo de
contraste 4,5:1; estados têm **texto e forma** além de cor. Fontes locais
(Liberation Serif, Noto Sans Condensed, Inter, Adwaita Mono). Teclado completo,
foco restaurado, busca rápida. **Abertura ASCII** de 5 s na primeira visita,
`Enter`/`Esc` desde o primeiro quadro, replay em `Appearance`, movimento reduzido
→ quadro final estático; o gabinete+teclado são uma única ilustração assistiva (a
malha decorativa não gera centenas de anúncios). Ícones **Lucide** renderizados
localmente (§9). Pintura/rolagem da UI independem da captura do terminal; uma vista
fechada deixa de consumir trabalho de apresentação enquanto o processo segue
gerenciado (T13).

---

## 9. Operação open source

- **Construção a partir da fonte:** pré-requisitos (Rust estável, Node LTS + pnpm,
  libs de WebView por SO), `pnpm install`, `pnpm tauri dev` (execução) e
  `pnpm tauri build` (pacotes). Documentado no README (porta de entrada).
- **Distribuição:** `.deb`/`.rpm`/`.AppImage` (Linux), `.msi`/NSIS (Windows),
  `.app`/`.dmg` (macOS). **Verificação:** checksums por artefato; assinatura e
  notarização são **Pendentes** (D08) e declaradas como tal até haver chaves.
- **Atualização e retorno após falha:** antes de migrar, cópia da base; se a
  atualização falhar, procedimento de restauração da cópia com diagnóstico local
  (T14, A20). Preferências e dados do usuário são exportáveis.
- **Licença MIT** (D08) com `LICENSE` na raiz. **Inventário de redistribuição:**
  ícones Lucide (ISC), fontes (licenças respectivas: Liberation, Noto, Inter,
  Adwaita Mono), crates Rust e pacotes npm — a listar em `NOTICE`/README antes do
  release. Receitas são **portáveis**, sem caminho pessoal nem segredo (A18).

---

## 10. Verificação e execução

### 10.1 Estratégia de testes

| Camada | O que cobre | Executável onde |
| --- | --- | --- |
| Unit (Rust, `benchport-core`) | posse/lease, chave de compatibilidade, DAG/ciclo, condições de etapa, ordenação de eventos, redação, migração | headless, CI 3 SOs + local |
| Integração (Rust) | spawn real de processo curto, PTY echo, readiness HTTP/port, reconciliação, retenção/spool | Linux agora; Windows/macOS nos runners |
| Contrato de adaptador | `VpnAdapter`, adaptador de processo por SO, captura/entrada (mock + real quando houver cliente/SO) | ZeroTier local; resto pendente |
| Nativo/UI | foco/teclado, alto volume de log, troca de tema, `Split` independente, intro ASCII | Linux/Wayland agora; demais SOs pendente |
| Jornada entre aparelhos | prévia em rede móvel, handoff, desktop remoto | **Pendente** (telefone + provedor real) |

**Estados distintos:** teste *planejado* ≠ teste *executado*. A matriz de
06-aceite recebe, por célula, evidência datada ou limitação com impacto.

### 10.2 Ordem de construção (TRD §Ciclo)

P1 fatia vertical local (Linux) → repetir cedo nos adaptadores nativos → em
paralelo, provas de captura/entrada e identidade privada (podem mudar a
arquitetura) → integrar perfis/observabilidade/recuperação → fechar release com 3
provedores, 2 ambientes móveis, distribuição e matriz. Nenhuma onda altera o escopo
da v1.

### 10.3 Orçamentos (D07 — propostas, sujeitas a benchmark)

Resposta a `Start` ≤200 ms p95 (UI local); terminal 2 serviços × 1000 linhas/s por
60 s, ≤500 ms p95 até apresentação; filtrar 500 projetos ≤150 ms p95; amostragem
~1 leitura/s por árvore; filas/histórico com orçamento finito (memória estabiliza,
retenção não derruba o processo). **Pendente** de medição instrumentada por host.

### 10.4 Matriz de cobertura P/T → componente, decisão, teste

| P | Componente | Decisão | T | Caso |
| --- | --- | --- | --- | --- |
| P01 | catalog, persistence | D03 | T01,T08 | A01 |
| P02 | catalog (discovery) | D03,D06 | T01,T12 | A02 |
| P03 | catalog (groups/views) | D03 | T01,T08,T13 | A03 |
| P04 | catalog (profiles) | D02 | T02,T03 | A04 |
| P05 | planner (steps) | D09 | T02,T03 | A05 |
| P06 | metrics (runtime) | D07 | T02,T07 | A06 |
| P07 | supervisor (ports/readiness) | D09 | T04,T05 | A07 |
| P08 | planner (deps DAG) | D09 | T03,T04,T05 | A08 |
| P09 | supervisor (sessions/controls) | D02,D09 | T04,T05 | A09 |
| P10 | os adapter, tray | D01,D02 | T04,T05,T14 | A10 |
| P11 | pty, terminal | D10 | T06,T12 | A11 |
| P12 | workspace, metrics | D01,D07 | T06,T07,T13 | A12 |
| P13 | persistence (history) | D03 | T03,T07,T08,T12 | A13 |
| P14 | network (VpnAdapter) | D04 | T09,T12 | A14 |
| P15 | network (preview) | D04 | T09,T10 | A15 |
| P16 | network (grant/handoff) | D04 | T10,T12 | A16 |
| P17 | remote (capture/input) | D05 | T10,T11 | A17 |
| P18 | catalog (recipes) | D06 | T02,T12,T14 | A18 |
| P19 | UI (theme/a11y/ASCII) | D10 | T13 | A19 |
| P20 | persistence, release | D02,D08 | T04,T08,T14 | A20 |

---

## 11. Decisões pendentes (ADRs D01–D10)

| ID | Pergunta | Candidata recomendada | Reversível? | Evidência que falta | Responsável |
| --- | --- | --- | --- | --- | --- |
| D01 | Shell desktop + linguagem | **Tauri 2 + Rust + React** (§2) | Parcial (troca de UI mais barata que de núcleo) | custo ocioso e distribuição medidos nos 3 SOs | Arquitetura desktop |
| D02 | Fronteira janela/bandeja/supervisor + política pós-fechar/sair/cair | Supervisor no núcleo Tauri; bandeja mantém execuções; `Unknown`+reconciliação | Sim | queda real + PID reutilizado + logoff por SO | Engenharia de runtime |
| D03 | Persistência de config + saída + segredos | **SQLite transacional + spool append-only separado + cofre do SO** | Sim | migração interrompida, disco cheio, busca/retenção medidas | Engenharia de dados |
| D04 | Reconhecer aparelho + autorização por recurso + endereço/TLS/rotas | Grant `(id,recurso,cap,validade)`, revalidação no host, fail-closed | Não (bloqueia prévia/handoff) | 2 clientes com concessões distintas; expiração em canal longo; troca de IP/DNS; queda de VPN | Engenharia de rede |
| D05 | Captura/entrada de desktop remoto por SO | Adaptador por SO (ScreenCaptureKit / portal xdg / Windows) atrás de trait; escopo explícito | Não | prova real por SO+telefone: toque, teclado, escala, negação, encerramento, isolamento do alvo | Engenharia nativa + UX |
| D06 | Descobrir/versionar/distribuir receitas | Índice estático versionado + import por arquivo; catálogo hospedado depois | Sim | receita em outra máquina, offline, versão incompatível | Mantenedor da comunidade |
| D07 | Orçamentos de latência/memória/retenção/carga | Propostas §10.3 | Sim | experimentos do TRD por host | Perf + produto |
| D08 | Versões mínimas de SO, arquiteturas, formatos, licença, assinatura | **MIT**; formatos §9; assinatura/notarização depois | Licença: não; assinatura: sim | build limpo + instalação/atualização por SO; inventário por binário | Mantenedor de release |
| D09 | Política de instâncias/dependências externas/falha parcial | Chave de compatibilidade + lease + manter saudáveis em falha parcial + `Stop session` | Sim | mesma API em 2 sessões, perfis incompatíveis, porta ocupada, Stop durante Start, retry pós-alteração | Supervisor + produto |
| D10 | Abstração de terminal + acessibilidade sob carga | portable-pty (PTY) vs pipes; marcação de canal combinado; cópia filtrada; teclado/leitor sob carga | Sim | PTY+pipes, reescrita de linha, unicode, resize, leitor de tela sob carga | Desktop + UX |

**Regra de revisão:** cada decisão concluída registra data, autor, alternativas,
evidência observada, consequência e gatilho de revisão. Um experimento não
executado permanece marcado como tal. Qualquer escolha que mude a experiência
acordada, amplie permissão ou reduza compatibilidade volta ao dono do produto com
alternativas e impacto.
