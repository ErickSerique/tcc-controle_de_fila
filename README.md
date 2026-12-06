# Kiwii — Real-Time Queue Management SaaS

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0-339933?style=flat-square&logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-18.2-61DAFB?style=flat-square&logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-4.18-000000?style=flat-square&logo=express&logoColor=white)
![Socket.io](https://img.shields.io/badge/Socket.io-4.6-010101?style=flat-square&logo=socket.io&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Vite%208-646CFF?style=flat-square&logo=vite&logoColor=white)

Plataforma SaaS multi-tenant para gestão de filas de atendimento em tempo real. Projetada para operação simultânea em múltiplos guichês sem colisão, check-in móvel sem necessidade de cadastro pelo cliente final, painéis públicos para TV (Monitor), trilha de auditoria e persistência histórica por organização.

---

## Sumário

- [Arquitetura do Sistema](#arquitetura-do-sistema)
- [Modelo de Dados e Persistência Híbrida](#modelo-de-dados-e-persistência-híbrida)
- [Concorrência, Fila Justa e Ciclo de Vida do Ticket](#concorrência-fila-justa-e-ciclo-de-vida-do-ticket)
- [Segurança, Isolamento e Rate Limiting](#segurança-isolamento-e-rate-limiting)
- [API REST e Protocolo Socket.io](#api-rest-e-protocolo-socketio)
- [Instalação e Execução Local](#instalação-e-execução-local)
- [Testes e Verificação de Qualidade](#testes-e-verificação-de-qualidade)
- [Deploy em Produção](#deploy-em-produção)

---

## Arquitetura do Sistema

O projeto é organizado como um monorepo npm workspaces em `Kiwii/` (`server` em CommonJS + `client` em React/Vite ESM) com comunicação híbrida: requisições **REST** para autenticação, gestão organizacional, relatórios e entrada na fila, combinadas com canais **WebSocket (Socket.io)** bidirecionais para sincronização em tempo real.

```mermaid
flowchart LR
    subgraph Clients["Clientes e Dispositivos"]
        OP["Operadores / Admins (PWA Web)"]
        CLI["Cliente na Fila (Mobile Browser)"]
        TV["Monitor / TV Externa (/monitor/:code)"]
    end

    subgraph Backend["Kiwii Backend (Node.js + Express + Socket.io)"]
        AUTH["Auth & RBAC Middleware (Supabase JWT / JWT Local)"]
        RL["Rate Limiters (Global, Create, JoinQueue)"]
        REST["REST Controllers (/api/*)"]
        WS["Socket.io Server (:staff / :public / :token)"]
        SVC["Services (roomService, queueService, orgService, logService)"]
    end

    subgraph Data["Armazenamento"]
        PG[("PostgreSQL (Supabase + RLS)")]
        MEM["Memória do Processo (Salas e Filas Ativas)"]
        REDIS["Redis / Fallback Map (config/redis.js)"]
    end

    OP -->|"Bearer Token + X-Org-Id"| RL --> REST --> AUTH --> SVC
    OP -->|"WS Handshake + Auth Token"| WS --> SVC
    CLI -->|"POST /api/queue/join"| RL
    CLI -->|"WS Anônimo + sessionToken"| WS
    TV -->|"WS monitor:join (Somente Leitura)"| WS

    SVC --> PG
    SVC --> MEM
    SVC -.-> REDIS
```

### Princípios de Design
- **Cliente final sem fricção:** entrada via QR Code (`html5-qrcode`) ou código alfanumérico de 6 caracteres, recebendo notificações em tempo real (Web Audio API + vibração háptica) e acompanhamento persistente na tela inicial via `localStorage`.
- **Resiliência de sessão e rede:** fallback automático para JWT local de 30 dias (`issueLocalSession`), recuperação transparente de ator/guichê em reconexões de WebSocket (`ensureStaffActor`) e suporte a PWA com tema claro/escuro persistido.
- **Interface responsiva (Desktop e Mobile):** layout fluido sem sobreposição de menus em telas estreitas (`375px`) e grade adaptativa para operação tanto no computador do balcão quanto em smartphones.

---

## Modelo de Dados e Persistência Híbrida

Para equilibrar **baixa latência em tempo real** e **durabilidade institucional**, os dados são divididos em dois planos:

| Domínio | Armazenamento | Ciclo de Vida |
|---|---|---|
| Organizações, membros, cargos (`admin`, `operator`, `owner`) e perfis | PostgreSQL (`organizations`, `org_members`, `user_profiles`) | Permanente |
| Links temporários de convite e solicitações de ingresso | PostgreSQL (`org_temporary_links`, `org_join_requests`) | Permanente / Expirável |
| Modelos de salas permanentes e templates de categorias | PostgreSQL (`saved_rooms`, `org_queue_templates`) | Permanente |
| Histórico consolidado de sessões encerradas | PostgreSQL (`room_sessions`) + fallback em memória | Permanente |
| Trilha de auditoria de operações do staff | PostgreSQL (`audit_log`, gravação assíncrona) + últimos 1.000 eventos em `room.logs` | Permanente + Cache |
| Salas ativas, fila de espera e arquivo da sessão atual | Memória do processo (`roomService.js`) | Duração da sessão do dia |

Na inicialização da API, `runAutoMigrations()` (`Kiwii/server/migrations/autoMigrate.js`) verifica e aplica automaticamente as migrations SQL idempotentes (`001` a `004`).

---

## Concorrência, Fila Justa e Ciclo de Vida do Ticket

### 1. Reivindicação Atômica de Guichês (`counterClaims`)
- Cada sala ativa mantém o mapa `room.counterClaims[counterId] = { socketId, name }`.
- Ao emitir `host:claim_counter`, o servidor valida atomicamente se o guichê está livre; caso contrário, rejeita a tentativa evitando colisões entre operadores.
- Salas com apenas 1 guichê fazem auto-reivindicação no `host:join` (e colocam segundos operadores em modo somente visualização).
- No evento `disconnect`, `releaseCounterBySocket` libera o guichê automaticamente e notifica a sala via `counters_update`.
- Nas chamadas (`host:call_next`, `host:call_specific`, `host:recall`), o guichê é sempre resolvido no servidor a partir de `socket.data.claimedCounterName`, impedindo adulteração pelo cliente.

### 2. Algoritmo de Fila Justa em Cascata (`recalcPositions`)
Para impedir inanição (*starvation*) de atendimentos de menor prioridade quando há fluxo contínuo de prioridades altas, a fila utiliza intercalação em 3 níveis configurável por `priorityRules` (`highBatchSize` padrão `3`, `medBatchSize` padrão `2`):
- Dentro de cada prioridade (`3` = Alta, `2` = Média, `1` = Baixa), mantém ordenação FIFO por `joinedAt`.
- Consome blocos de até `highBatchSize` senhas de prioridade Alta, intercala 1 de prioridade Média e, a cada `medBatchSize` senhas Médias, intercala 1 de prioridade Baixa.
- Se `highBatchSize === 0 && medBatchSize === 0`, aplica ordenação estrita (`priority DESC, joinedAt ASC`).
- O tempo estimado de espera (`estimatedWait`) considera a média dinâmica da categoria dividida pelo número de guichês ativos na sala (`countersCount`), sendo atualizado automaticamente ao concluir atendimentos (`confirmServed`).

### 3. Máquina de Estados e Regras Automáticas
```text
waiting ──(host:call_next / host:call_specific)──> called ──(host:confirm_served)──> served
   │                                                 │
   ├──(host:remove)──────────────────────────────────┴──> removed_by_host
   └──(client:leave + sessionToken válido)──────────────> left_voluntarily

Estados finais (served / removed_by_host / left_voluntarily)
   ├──(host:recall mode='counter')──────> called
   └──(host:recall mode='queue_front')──> waiting (início da sua faixa de prioridade)
```
- **Prioridade automática (`evaluateAutoPriority`):** regras configuráveis em campos personalizados (cálculo de idade em datas `DD/MM/AAAA`, comparações numéricas `>=`/`<=`/`==`, texto/seleção e checkbox) elevam a prioridade no check-in e na adição manual.
- **Trancamento e encerramento seguro:** `room.locked` bloqueia novas entradas pelo app/QR mantendo adição manual pelo balcão; `closeDay` impede encerrar a sessão enquanto houver tickets `waiting` ou `called`.

---

## Segurança, Isolamento e Rate Limiting

| Camada | Mecanismo Implementado |
|---|---|
| **Autenticação** | Bearer JWT validado via Supabase Auth Admin com fallback para JWT local (`HS256`, 30 dias). |
| **RBAC e Multi-Tenancy** | `requireRole("admin" \| "operator")`, `requireRoomStaff` e `getMemberRole` validam vínculo ativo (`accepted_at IS NOT NULL`) em `org_members` a cada requisição REST e ação Socket.io. |
| **Segregação de Canais WS** | Salas separadas entre `${code}:staff` (dados completos) e `${code}:public` (clientes e TV recebem apenas `sanitizePublicList`, sem `customData`). |
| **Proteção de Sessão do Cliente** | `POST /api/queue/join` emite `sessionToken` JWT (8 h) exigido e verificado em `client:leave` (impedindo cancelamento de senha alheia). |
| **Rate Limiting** | `app.set("trust proxy", 1)`; `rateLimiter` global para escritas, `createLimiter` (10 req/hora para orgs/salas) e `joinQueueLimiter` (5 req/min por IP para entrada na fila). |
| **Validação e XSS** | `express-validator` com `.escape()`, payload JSON limitado a `10kb`, `helmet()`, CORS restrito e escape HTML (`escapeHtml`) nas exportações PDF/Excel. |
| **Banco de Dados** | Row-Level Security (RLS) habilitado nas tabelas públicas do PostgreSQL com políticas explícitas. |

---

## API REST e Protocolo Socket.io

### Principais Endpoints REST (`/api`)
- **Auth:** `GET /api/auth/me`, `POST /api/auth/profile`, `POST /api/auth/accept-invite`, `GET /api/auth/my-invites`, `DELETE /api/auth/account`
- **Organizações e Equipe:** `/api/orgs` (CRUD), `/api/orgs/:id/members`, `/api/orgs/:id/temp-invite`, `/api/orgs/invites/:token` (público), `/api/orgs/invites/:token/request`, `/api/orgs/:id/join-requests`, `/api/orgs/:id/saved-rooms`, `/api/orgs/:id/queue-template`
- **Salas e Histórico:** `POST /api/rooms` (`admin`), `POST /api/rooms/open-day` (`operator` via sala salva / `admin`), `GET /api/rooms/active`, `GET /api/rooms/:code` (público), `GET /api/rooms/:code/logs` (`admin`), `PATCH /api/rooms/:code/lock`, `POST /api/rooms/:code/close`, `GET /api/rooms/meta/history` e `GET /api/rooms/history/:id`
- **Fila Pública:** `POST /api/queue/join`, `GET /api/queue/:code`
- **Saúde:** `GET /health`

### Eventos Socket.io
- **Host → Server:** `host:join`, `host:claim_counter`, `host:call_next`, `host:call_specific`, `host:confirm_served`, `host:remove`, `host:recall` (`counter` | `queue_front`), `host:toggle_lock`, `host:add_manual`
- **Cliente / Monitor → Server:** `client:join` (`{ roomCode, token }`), `client:leave` (`{ roomCode, token, sessionToken }`), `monitor:join` (`{ roomCode }`)
- **Server → Clientes/Sala:** `you_are`, `counters_update`, `counter_claimed`, `counter_occupied`, `room_status`, `room_closed`, `queue_update`, `archive_update`, `ticket_status`, `ticket_called`, `ticket_recalled`, `ticket_served`, `ticket_removed`, `ticket_left`, `queue_empty`, `manual_added`, `error`

---

## Instalação e Execução Local

### Pré-requisitos
- Node.js `>= 20.0.0` e npm
- Banco PostgreSQL (ou projeto Supabase)
- *(Opcional)* Redis; na ausência de `REDIS_URL`, o backend utiliza fallback em memória automaticamente

### 1. Instalar dependências
```bash
cd Kiwii
npm install
```
> O arquivo `Kiwii/.npmrc` configura `legacy-peer-deps=true` para compatibilidade entre `@vitejs/plugin-react` e Vite 8.

### 2. Configurar variáveis de ambiente
Crie `Kiwii/server/.env` e `Kiwii/client/.env` a partir dos arquivos `.env.example` (nunca versione arquivos `.env`):

```env
# Kiwii/server/.env
PORT=3001
NODE_ENV=development
CLIENT_URL=http://localhost:5173
DATABASE_URL=postgresql://usuario:senha@host:5432/kiwii
# REDIS_URL=redis://localhost:6379
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua-chave-service-role
JWT_SECRET=troque-esta-chave-em-producao
JWT_EXPIRES_IN=8h
```

```env
# Kiwii/client/.env
VITE_SUPABASE_URL=https://seu-projeto.supabase.co
VITE_SUPABASE_ANON_KEY=sua-chave-anon
# VITE_SERVER_URL=http://localhost:3001
```

### 3. Iniciar ambiente de desenvolvimento e build
```bash
cd Kiwii
npm run dev       # Backend (:3001) + Frontend (:5173) via concurrently
npm run build     # Gera build de produção do frontend em client/dist
npm run db:migrate
```

---

## Testes e Verificação de Qualidade

Todas as suítes rodam localmente dentro de `Kiwii/` sem disparar e-mails transacionais pelo Supabase (usuários descartáveis são provisionados via Admin API com `email_confirm: true` e removidos no teardown):

| Tipo de Teste | Comando (`cd Kiwii`) | Escopo Coberto |
|---|---|---|
| **Unitários (Jest)** | `npm test --workspace=server` | Regras de fila, intercalação em cascata, auto-prioridade, `closeDay`, JWT/Supabase auth e exclusão de conta (`userService`). |
| **E2E (Playwright)** | `npm run test:e2e` | Fluxos padrão, usuário leigo, tentativas maliciosas anônimas/autenticadas, cobertura de todas as telas, responsividade mobile (`375px`) e download/exportação de relatórios. |
| **Estresse Local** | `npm run test:stress` | Rate limiters reais ativos (`429` sob rajada), `113` conexões Socket.IO simultâneas, broadcasts sem vazamento de `customData`, concorrência entre 3 guichês, `150` GETs concorrentes e *thundering herd* de reconexão. |

---

## Deploy em Produção

- A configuração base para o Render está em `render.yaml` (`Kiwii-server` e `Kiwii-client`).
- **PostgreSQL (Supabase + Render):** utilize a connection string do **Session/Transaction Pooler (IPv4)** do Supabase em `DATABASE_URL`, evitando falhas de conectividade IPv6 (`ENETUNREACH`).
- **Build do frontend:** em chamadas de produção, o cliente utiliza `VITE_SERVER_URL` via `apiFetch` (`Kiwii/client/src/lib/api.js`), sem depender do proxy de desenvolvimento do Vite.
