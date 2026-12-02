# ⚡ Kiwii — Real-Time Queue Management SaaS

Plataforma de gestão de filas em tempo real com **Socket.io**, **React**, **Node.js (Express)**, **PostgreSQL** e **Supabase Auth**.

---

## Estrutura do Projeto

```
Kiwii/
├── package.json                        ← root (npm workspaces + concurrently)
├── README.md
├── AGENTS.MD
│
├── server/                             ── Backend Node.js ──────────────────
│   ├── package.json
│   ├── .env.example
│   ├── config.js                       ← leitura e validação de variáveis de ambiente
│   ├── index.js                        ← Entry point: Express + Socket.io + autoMigrate
│   ├── config/
│   │   ├── db.js                       ← Pool PostgreSQL (pg) + cliente Supabase Admin
│   │   └── redis.js                    ← Redis (ioredis) com fallback em memória
│   ├── migrations/
│   │   ├── 001_initial_schema.sql      ← organizations, user_profiles, org_members, org_invites, rooms, tickets, session_reports, sync_log
│   │   ├── 002_audit_log.sql           ← audit_log com RLS
│   │   ├── 003_queue_templates.sql     ← org_queue_templates com RLS
│   │   ├── 004_sessions_and_roles.sql  ← saved_rooms, room_sessions, org_temporary_links, org_join_requests + normalização admin/operator
│   │   ├── autoMigrate.js              ← executa migrations SQL pendentes no startup
│   │   └── run.js                      ← executor manual de migrations
│   ├── middleware/
│   │   ├── auth.js                     ← requireAuth, requireRole, verifyToken, issueLocalSession, getMemberRole
│   │   ├── rateLimiter.js              ← rate limiting global e de criação
│   │   ├── validateToken.js            ← JWT para sessão de ticket do cliente
│   │   └── requireStaffRole.js         ← validação de staff/admin na sala
│   ├── routes/
│   │   ├── auth.js                     ← /api/auth (profile, me, accept-invite, my-invites, account)
│   │   ├── orgs.js                     ← /api/orgs (CRUD org, membros, convites temp, join-requests, saved-rooms, queue-template)
│   │   ├── rooms.js                    ← /api/rooms (criar sala, open-day, ativas, histórico, lock, close)
│   │   └── queue.js                    ← /api/queue (join, get queue)
│   ├── services/
│   │   ├── roomService.js              ← salas em memória, guichês, intercalação de prioridade, closeDay → room_sessions
│   │   ├── queueService.js             ← ciclo de vida do ticket, senhas numéricas, prioridade automática, TMA dinâmico, recall
│   │   ├── orgService.js               ← organizações, membros, convites, solicitações de entrada, salas salvas, templates
│   │   ├── userService.js              ← atualização de perfil e exclusão de conta com integridade referencial
│   │   ├── logService.js               ← auditoria de ações da sala e persistência em audit_log
│   │   └── syncService.js              ← heartbeat e log de eventos para modo híbrido
│   ├── socket/
│   │   └── handlers.js                 ← eventos Socket.io + recuperação automática de sessão (ensureStaffActor)
│   ├── utils/
│   │   └── roleLevel.js                ← hierarquia de cargos (admin, operator)
│   └── __tests__/
│       ├── auth.test.js
│       ├── queueService.test.js
│       └── userService.test.js
│
└── client/                             ── Frontend React ───────────────────
    ├── package.json
    ├── index.html
    ├── vite.config.js
    └── src/
        ├── main.jsx
        ├── App.jsx                     ← roteador, ThemeProvider, AuthProvider, deep links (/monitor/:code, /invite/:token, /join/:code)
        ├── styles/globals.css
        ├── hooks/
        │   ├── useAuth.jsx             ← sessão Supabase + fallback JWT local offline + perfil/senha/exclusão de conta
        │   └── useTheme.jsx            ← tema claro/escuro
        ├── lib/
        │   ├── api.js                  ← wrapper fetch com Authorization e X-Org-Id
        │   ├── socket.js               ← cliente Socket.io autenticado/anônimo
        │   ├── supabase.js             ← cliente Supabase Auth
        │   └── export.js               ← exportação em CSV, Excel (.xls), PDF (impressão) e JSON
        ├── components/
        │   ├── ConfirmModal.jsx
        │   ├── CustomFieldInput.jsx    ← texto, número, data (DD/MM/AAAA), seleção e sim/não
        │   ├── HistoryModal.jsx        ← sessões passadas + exportação
        │   ├── LogsModal.jsx           ← auditoria da sala
        │   ├── Modal.jsx
        │   ├── OfflineBanner.jsx       ← indicador de operação offline
        │   ├── ProfileModal.jsx        ← edição de nome, troca de senha e exclusão de conta
        │   ├── QRDisplay.jsx
        │   └── RecallModal.jsx         ← chamar de volta (guichê ou início da fila)
        └── screens/
            ├── LandingScreen.jsx       ← tela inicial, login/cadastro, troca de org, salas ativas/salvas, menu de perfil, senha ativa
            ├── AuthScreen.jsx          ← login e criação de conta (e-mail e senha)
            ├── OrgSetupScreen.jsx      ← criação de organização
            ├── MembersScreen.jsx       ← gestão de equipe, links temporários e aprovação de solicitações
            ├── InviteScreen.jsx        ← visualização de convite e solicitação de entrada na equipe
            ├── HostSetupScreen.jsx     ← configuração de sala, guichês, campos customizados e salvar sala permanente
            ├── QueueManagementScreen.jsx ← painel do operador/admin, guichês sem colisão, trancamento, registro do dia, recall
            ├── HostDashboardScreen.jsx ← dashboard analítico, histórico persistido e exportação
            ├── ClientCheckinScreen.jsx ← entrada do cliente na fila com campos dinâmicos
            ├── LiveTicketScreen.jsx    ← acompanhamento da senha numérica, guichê e sair da fila
            └── MonitorScreen.jsx       ← painel em tela cheia para TV externa
```

---

## Quick Start

```bash
npm run install:all
cp server/.env.example server/.env
npm run dev
# SERVER → http://localhost:3001
# CLIENT → http://localhost:5173
```

Na inicialização do servidor, `runAutoMigrations()` (`server/migrations/autoMigrate.js`) verifica e aplica automaticamente os arquivos `.sql` em `server/migrations/`. Também é possível executar manualmente com `npm run db:migrate`.

---

## Funcionalidades Atuais

### 1. Autenticação, Menu de Perfil e Modo Offline
- **Login e Cadastro (`AuthScreen.jsx`):** autenticação via **e-mail e senha** pelo Supabase Auth, acessível diretamente pelo botão **"Entrar / Cadastrar"** na `LandingScreen` (sem precisar tentar criar uma sala antes).
- **Sessão Local Offline (`useAuth.jsx` + `GET /api/auth/me`):** ao autenticar, o backend emite um JWT local (`kiwii_local_session`, sliding expiration de 30 dias) usado como fallback caso o usuário fique sem internet.
- **Menu de Perfil (`ProfileModal.jsx` + `userService.js`):** acessível no menu do usuário na `LandingScreen`, permitindo:
  - Editar nome do perfil (`POST /api/auth/profile`);
  - Alterar senha (validando a senha atual via Supabase Auth);
  - Excluir a conta definitivamente (`DELETE /api/auth/account`), removendo vínculos e organizações onde o usuário é o único membro, e bloqueando a exclusão caso ele seja o único administrador de uma organização com outros membros.

### 2. Organizações, Cargos e Convites Temporários
- Suporte a múltiplas organizações por usuário (`organizations` e `org_members`), com cargos normalizados em **`admin`** (Administrador) e **`operator`** (Operador).
- **Convites via link temporário (`org_temporary_links`) e fila de aprovação (`org_join_requests`):** administradores geram links temporários; novos usuários acessam `/invite/:token` (`InviteScreen.jsx`) e solicitam entrada; administradores aprovam (definindo o cargo) ou recusam em `MembersScreen.jsx`.

### 3. Salas Permanentes (Modelos) e Histórico Persistente
- **Salas Salvas (`saved_rooms`):** administradores podem salvar ou atualizar configurações completas da sala (nome, categorias, guichês, campos personalizados e regras de prioridade) diretamente em `HostSetupScreen.jsx`. Na `LandingScreen`, operadores e administradores podem abrir o dia rapidamente via `POST /api/rooms/open-day` sem reconfigurar tudo.
- **Histórico em PostgreSQL (`room_sessions`):** ao encerrar o dia (`closeDay`), o relatório completo (métricas, tickets e logs) é salvo permanentemente na tabela `room_sessions` (com fallback em memória caso o banco esteja indisponível) e exibido em `HostDashboardScreen.jsx` e `HistoryModal.jsx`.
- **Exportação (`client/src/lib/export.js`):** exportação de relatórios em **CSV**, **Excel (`.xls`)**, **PDF** (janela de impressão formatada) e **JSON**, compatível tanto com dados em memória quanto com registros persistidos no PostgreSQL.

### 4. Senhas Numéricas Curtas e Ciclo de Vida do Ticket
- **Senhas sequenciais curtas:** ao entrar na fila (`queueService.joinQueue`), cada cliente recebe uma senha numérica sequencial da sala (`"001"`, `"002"`, `"003"`...) em `code` / `ticketNumber`, exibida na tela do cliente (`LiveTicketScreen`), no painel do operador (`QueueManagementScreen`), no `MonitorScreen` e nos relatórios — mantendo `token` interno para identificação única da sessão.
- **Ciclo de vida:**
```
waiting → called → served
        ↘ removed_by_host    (host removeu)
        ↘ left_voluntarily   (cliente saiu pelo próprio dispositivo)
```
- **TMA dinâmico e Prioridade Automática:** ao concluir um atendimento (`confirmServed`), o TMA da categoria é recalculado dinamicamente pela média real do dia. Regras em campos personalizados (`evaluateAutoPriority`) podem elevar a prioridade automaticamente (ex.: cálculo de idade em campos de data, checkbox, seleção ou comparação numérica).
- **Chamar de Volta (Recall):** tickets em `room.archive` podem ser chamados direto para o guichê (`mode: 'counter'`) ou readmitidos no início da sua faixa de prioridade (`mode: 'queue_front'`).

### 5. Múltiplos Guichês sem Colisão e Reconexão
- Cada operador reivindica seu guichê (`host:claim_counter`), evitando que dois atendentes operem o mesmo guichê simultaneamente.
- A seleção do guichê é persistida e enviada em `preferredCounterId` no `host:join`, junto com a recuperação automática de sessão no socket (`ensureStaffActor`), evitando popups repetidos de escolha de guichê durante reconexões ou uso de abas secundárias.
- Salas podem ser trancadas/destrancadas em tempo real (`host:toggle_lock` / `PATCH /api/rooms/:code/lock`), impedindo novos check-ins de clientes enquanto permite adições manuais pelo staff.

### 6. Campos Personalizados e Monitor Externo
- `CustomFieldInput.jsx` suporta texto, número, **data** (com máscara `DD/MM/AAAA`, limite de 8 dígitos e integração com seletor nativo), seleção e sim/não.
- **Monitor Externo (`/monitor/:roomCode`):** tela somente leitura para TV/monitor exibindo senha atual, nome, guichê e próximos chamados em tempo real.
- **Acompanhamento na Tela Inicial:** clientes com senha ativa veem um banner em tempo real na `LandingScreen`, incluindo alertas visuais e vibração em caso de chamada ou recall.

---

## Fluxo de Telas

```
LandingScreen
├── [Entrar / Cadastrar]              → AuthScreen
├── [Menu do Usuário → Meu Perfil]    → ProfileModal
├── [Organização / Equipe]            → OrgSetupScreen / MembersScreen
├── [Criar / Configurar Sala]         → HostSetupScreen → QueueManagementScreen
├── [Abrir Sala Salva / Entrar]       → QueueManagementScreen
├── [Dashboard & Histórico]           → HostDashboardScreen
└── [Entrar em uma Fila]              → ClientCheckinScreen → LiveTicketScreen

Deep Links:
├── /monitor/:roomCode                → MonitorScreen (TV externa, somente leitura)
├── /invite/:token                    → InviteScreen (solicitar entrada na equipe)
└── /join/:roomCode                   → ClientCheckinScreen (pré-preenchido)
```

---

## Eventos Socket.io

### Host → Server
| Evento | Payload |
|---|---|
| `host:join` | `{ roomCode, preferredCounterId }` |
| `host:claim_counter` | `{ roomCode, counterId }` |
| `host:call_next` | `{ roomCode }` |
| `host:call_specific` | `{ roomCode, token }` |
| `host:confirm_served` | `{ roomCode, token }` |
| `host:remove` | `{ roomCode, token }` |
| `host:recall` | `{ roomCode, token, mode: 'counter' \| 'queue_front', category }` |
| `host:toggle_lock` | `{ roomCode, locked }` |
| `host:add_manual` | `{ roomCode, name, category, customData }` |

### Cliente → Server
| Evento | Payload |
|---|---|
| `client:join` | `{ roomCode, token }` |
| `client:leave` | `{ roomCode, token }` |

### Monitor → Server (somente leitura)
| Evento | Payload |
|---|---|
| `monitor:join` | `{ roomCode }` |

### Server → Room / Client
| Evento | Payload |
|---|---|
| `you_are` | `{ actor, counters, claimedCounterId, claimedCounterName }` |
| `counters_update` | `{ roomCode, counterClaims }` |
| `counter_claimed` | `{ counterId, counterName }` |
| `counter_occupied` | `{ roomCode, counterName, occupiedBy, message }` |
| `room_status` | `{ roomCode, locked }` |
| `room_closed` | `{ roomCode }` |
| `queue_update` | `{ roomCode, queue }` |
| `archive_update` | `{ roomCode, archive }` |
| `ticket_status` | `{ roomCode?, token?, ticket }` |
| `ticket_called` | `{ roomCode, token, ticket, counter }` |
| `ticket_recalled` | `{ roomCode, token, ticket, counterName, category }` |
| `ticket_served` | `{ roomCode, token, ticket }` |
| `ticket_removed` | `{ roomCode, token }` |
| `ticket_left` | `{ roomCode, token }` |
| `queue_empty` | `{ roomCode }` |
| `manual_added` | `{ ticket }` |
| `error` | `{ message }` |

---

## Algoritmo de Fila Priorizada

O sistema utiliza **intercalação em cascata** entre prioridades (`3` = Alta, `2` = Média, `1` = Baixa) controlada por `priorityRules` (`highBatchSize` e `medBatchSize`, padrão `3` e `2`), mantendo ordenação FIFO (`joinedAt ASC`) dentro de cada prioridade:

- Puxa um bloco de até `highBatchSize` tickets de prioridade Alta;
- Intercala 1 ticket de prioridade Média;
- A cada `medBatchSize` tickets de prioridade Média atendidos, intercala 1 ticket de prioridade Baixa;
- Se `highBatchSize === 0 && medBatchSize === 0`, aplica ordenação estrita (`priority DESC, joinedAt ASC`).
- O tempo estimado de espera (`estimatedWait`) considera o TMA de cada categoria dividido pelo número de guichês ativos na sala (`countersCount`).

---

## Segurança

| Mecanismo | Implementação |
|---|---|
| Autenticação de Staff | Supabase Auth (JWT) + fallback offline com JWT local (`issueLocalSession`) |
| Controle de Acesso (RBAC) | `requireRole("admin" \| "operator")`, `requireRoomStaff`, `org_members` |
| Isolamento de Dados (DB) | Row-Level Security (RLS) habilitado nas tabelas públicas com política `service_role` |
| Rate Limiting | `express-rate-limit` global (100 req / 15 min por padrão) e `createLimiter` para criação |
| Validação e Sanitização | `express-validator` com `.escape()` nos inputs |
| Token de Atendimento | JWT assinado com `roomCode` (`validateTicketToken`) |
| Payload & Headers | `express.json({ limit: "10kb" })` + `helmet()` + CORS restrito |

---

## Variáveis de Ambiente (`server/.env`)

```env
PORT=3001
NODE_ENV=development
CLIENT_URL=http://localhost:5173
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/kiwii
# REDIS_URL=redis://localhost:6379
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua-chave-service-role-secreta
JWT_SECRET=dev_secret_trocar_em_producao
JWT_EXPIRES_IN=8h
```

---

## Stack Tecnológica

| Camada | Tecnologia |
|---|---|
| Frontend | React 18 + Vite 8 + `vite-plugin-pwa` + CSS Variables + Lucide Icons |
| Real-time | Socket.io 4 (client + server) |
| Backend | Node.js (>=20) + Express 4 |
| Autenticação | Supabase Auth + JWT local (`jsonwebtoken`) |
| Banco de Dados | PostgreSQL (`pg`) + Redis (`ioredis`, opcional com fallback em memória) |
| Segurança | `helmet` + `express-rate-limit` + `express-validator` + RLS (PostgreSQL) |
| QR Code | `html5-qrcode` (câmera) + `qrcode.react` |
| Exportação | CSV + Excel (`.xls`) + PDF (impressão) + JSON |
| Testes | Jest (backend) |
