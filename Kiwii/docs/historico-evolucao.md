# Kiwii — Histórico de Evolução do Projeto (TCC)

> **Registro histórico:** este arquivo unifica os antigos `documentacao.md` (changelog das Prioridades Altas/Médias entre `6ec89fb` e `9612796`) e `prioridades.md` (lista de correções concluídas após essa etapa).  
> Para a arquitetura e regras **atuais** do sistema, consulte [README.md](../README.md), [regras-projeto.md](../.agents/rules/regras-projeto.md) e [verificacao-e-regressao.md](../.agents/rules/verificacao-e-regressao.md).

---

## Parte 1 — Changelog: Prioridades Altas (A1–A8) e Médias (M1–M9)

Base de comparação: commit `6ec89fb` (24/set/2026) → commit `9612796` (13/nov/2026), branch `main`.

### Resumo numérico da fase
- **Arquivos alterados:** 39 (`~7.166` linhas adicionadas, `~1.971` removidas)
- **Arquivos novos:** 9 · **Telas reescritas:** 10 · **Novos endpoints REST:** 4 · **Novos eventos Socket.io:** 3 · **Migrations novas:** 2

### O que existia antes
- **Frontend:** uso extensivo de emojis na UI; estilos inconsistentes entre telas; login com magic link; host digitava nome e cargo manualmente; `LiveTicketScreen` exigia F5 para atualizar status e não mostrava recall; sem Dashboard/Histórico, sem tela de convites e sem modelos persistentes de fila.
- **Backend:** fila ordenada estritamente por `priority DESC → joinedAt ASC` sem intercalação; dia podia ser encerrado com pessoas na fila; sem trancamento da fila (`room.locked`); `confirm_served`/`remove` não notificavam o ticket individualmente; histórico 100% em memória; sem template persistente de fila nem auto-prioridade por campos; `inviteMember` engolia erros.

### Prioridades Altas (A1–A8)
- **A1 — Fila justa entre prioridades:** intercalação configurável na criação da sala (`HostSetupScreen` → `roomService.recalcPositions`), evitando inanição de prioridades menores.
- **A2 — Confirmação antes de encerrar o dia:** `ConfirmModal` + validação no servidor (`closeDay`) impedindo encerrar enquanto houver tickets `waiting` ou `called`.
- **A3 — E-mails de convite:** propagação real de erros em `orgService.inviteMember`, criação da `InviteScreen.jsx` e seção de convites pendentes na `LandingScreen.jsx`.
- **A4 — Níveis de acesso (cargos):** `ROLE_LEVEL` (`operator: 1`, `admin: 2`, `owner: 3`) em `server/utils/roleLevel.js`, derivação de `org_members.role` no servidor (REST e Socket.IO), removendo campos manuais de nome/cargo.
- **A5 (+ M7) — Funcionários como guichês na mesma fila:** reivindicação de guichê por socket (`counterClaims`) permitindo múltiplos operadores simultâneos sem colisão.
- **A6 — Remoção do magic link:** remoção do modo `magic` em `AuthScreen.jsx` e `signInWithMagicLink`, mantendo o tratamento de `code`/`access_token` para confirmação e convites.
- **A7 — Novo menu principal pós-login:** `LandingScreen.jsx` e `OrgSetupScreen.jsx` guiando usuários sem organização, troca de instituição no topo e convites pendentes no menu.
- **A8 — Trancar a fila:** flag `room.locked`, evento `host:toggle_lock` / `PATCH /api/rooms/:code/lock`, bloqueando check-in web enquanto mantém adição manual pelo balcão.

### Prioridades Médias (M1–M9)
- **M1 + M3 + M8 — Status em tempo real e Recall visível:** emissão de `ticket_status` em todas as mutações, reescrita da `LiveTicketScreen.jsx` (chamada, rechamada, conclusão, vibração e Web Audio) e banner persistente de senha ativa na `LandingScreen.jsx`.
- **M2 — Modelo de fila persistente por instituição:** migration `003_queue_templates.sql` (`org_queue_templates`) e endpoints `GET/PUT /api/orgs/:orgId/queue-template`.
- **M4 + M6 — Histórico de sessões passadas + Dashboard:** endpoints de histórico e criação da `HostDashboardScreen.jsx` com KPIs, busca e reexportação.
- **M5 — Prioridade automática por campos personalizados:** motor `evaluateAutoPriority` no `queueService.js` (comparações numéricas, texto, checkbox e cálculo de idade).
- **M9 — Conta e cargo guardados automaticamente:** `actor` derivado exclusivamente do token autenticado e `activeOrg.role`.

---

## Parte 2 — Correções e Melhorias Pós-Prioridades (concluídas)

- [x] **Runner automático de migrations (`autoMigrate.js`):** executado na inicialização de `server/index.js` para evitar erros de tabela ausente (`saved_rooms`, `room_sessions`, `org_queue_templates`) em novos deploys.
- [x] **Campo de data compatível com mobile (`CustomFieldInput.jsx`):** máscara brasileira `DD/MM/AAAA` (`inputMode="numeric"`), ano limitado a 4 dígitos e validação estrita de calendário.
- [x] **Alerta de erro dentro do modal manual (`QueueManagementScreen.jsx`):** exibição de `manualError` dentro do modal sem fechar o formulário.
- [x] **Regras customizáveis por campo na `HostSetupScreen.jsx`:** configuração visual de regras automáticas (`age_gte`, `age_lte`, `gte`, `lte`, `eq`, checkbox e texto/select).
- [x] **Modal de Auditoria no `HostDashboardScreen.jsx`:** abertura imediata com estado de carregamento e parsing seguro de `tickets_data` / `logs_data`.
- [x] **Formatação de logs e exportação (`export.js` / `HostDashboardScreen.jsx`):** leitura segura de `at || timestamp || created_at`, nome do autor e tradução das ações para português, com escape HTML em PDF/Excel.
- [x] **Cálculo dinâmico de espera por categoria (`queueService.js`):** atualização dinâmica de média de tempo por categoria ao confirmar atendimento (`confirmServed`), dividida pela quantidade de guichês ativos.

*(Atualizações posteriores — incluindo endurecimento de segurança `:staff`/`:public`, JWT em `client:leave`, `joinQueueLimiter`, tema claro/escuro, melhorias de UI mobile sem jargão de TMA na interface e suítes Playwright + teste de estresse Socket.IO — já estão documentadas nos arquivos atuais do projeto e no histórico do Git.)*
