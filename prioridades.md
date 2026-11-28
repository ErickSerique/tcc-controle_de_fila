# Lista de Prioridades

- [x] **Botão de salvar modelo permanentemente dava erro "relation 'saved_rooms' does not exist":**
  - **Causa:** No Render e em novos deploys, as migrações SQL não eram executadas automaticamente ao iniciar a aplicação.
  - **Solução:** Implementado runner automático de migrações (`autoMigrate.js`) executado na inicialização do servidor (`index.js`). Além disso, adicionado tratamento defensivo com retry automático na criação de templates no `orgService.js` em caso de erro `42P01`.

- [x] **Campo personalizado de data criado ("Data de Nascimento") não aparecia preenchível pelo celular:**
  - **Causa:** O `<input type="date">` nativo dependia de comportamentos divergentes entre navegadores móveis e webviews.
  - **Solução:** Criado input com máscara brasileira `DD/MM/AAAA` com `inputMode="numeric"`, botão com ícone de calendário integrado e sincronizado com o seletor nativo, e formatação em tempo real compatível com qualquer dispositivo móvel e desktop.

- [x] **Preencher cadastro manualmente com campo obrigatório faltante mostrava popup de erro atrás do modal:**
  - **Solução:** Adicionado estado local `manualError` em `QueueManagementScreen.jsx`. Quando a validação ou a API retorna erro de campo faltante, uma barra de alerta estilizada em vermelho é exibida diretamente dentro do modal de cadastro manual, acima dos botões de ação, sem fechar nem sobrepor o formulário.

- [x] **Regras customizáveis para os campos customizáveis (ex: data de nascimento >= 18 ou >= 60 anos ganha prioridade específica):**
  - **Solução:**
    - No `HostSetupScreen.jsx`: Adicionada seção de configuração "Definir Regra de Prioridade Automática" ao criar campos personalizados. Permite selecionar condição (`age_gte`, `age_lte` para datas calculando a idade atual; `gte`, `lte`, `eq` para números; `checked` para checkbox; `eq` para select/texto) e definir a prioridade resultante (Alta, Média, Baixa).
    - No `queueService.js`: A função `evaluateAutoPriority` calcula a idade em anos a partir da data informada (`DD/MM/AAAA` ou ISO) e avalia regras customizadas tanto no check-in do cliente quanto na adição manual pelo operador.

- [x] **Campo de data vazando do limite (permitia 6 dígitos para o ano):**
  - **Solução:** No `CustomFieldInput.jsx`, a máscara limita estritamente o ano a 4 dígitos (`DD/MM/AAAA`, máximo de 10 caracteres / 8 dígitos numéricos). Adicionada validação de intervalo para dia (1 a 31), mês (1 a 12) e ano (1900 a 2100).

- [x] **Botão de auditoria no dashboard não carregava nada (tela vazia):**
  - **Causa:** O modal aguardava a requisição assíncrona terminar sem abrir a interface preliminar, e as propriedades `tickets_data` e `logs_data` salvas no PostgreSQL podiam chegar como string JSON ou vazias.
  - **Solução:** O estado `selectedSession` agora é aberto imediatamente ao clicar em "Auditoria", com feedback de carregamento. As listas de tickets e logs são convertidas de forma segura com `useMemo` com suporte a JSON string e objetos, exibindo a tabela completa de auditoria com horários de entrada, chamada e conclusão.

- [x] **Exportar arquivo do dia como .pdf mostrava logs não formatados (`[Invalid Date] [object Object]: ticket.served`):**
  - **Causa:** O logger persistia o tempo na propriedade `at` (não `timestamp`) e o autor como objeto `{ name, role }`, gerando `[Invalid Date]` e `[object Object]` na interpolação direta de texto.
  - **Solução:** Em `export.js` (e sincronizado no `HostDashboardScreen.jsx`), os logs são formatados com fallback seguro para `at || timestamp || created_at`, extração do nome do autor (`log.actor?.name || log.actorName || "Sistema"`), tradução de todos os eventos para português legível (ex: `"Atendimento concluído"`, `"Chamou senha"`) e inclusão do nome/senha atendidos.

- [x] **Tempo de cada prioridade mudar conforme as pessoas atendidas no dia (TMA dinâmico) e remoção do tempo fixo na criação da sala:**
  - **Solução:**
    - Removido o campo fixo de minutos de TMA na criação de categorias no `HostSetupScreen.jsx`, substituindo-o pela indicação "⚡ TMA Dinâmico (100% automático)".
    - Validação de TMA na rota `POST /api/rooms` alterada para opcional.
    - No `queueService.js`, ao confirmar o atendimento (`confirmServed`), o tempo real decorrido em minutos é calculado e a média acumulada do dia por categoria (`room.categoryStats[category].avgTma`) é atualizada dinamicamente.
    - O tempo de espera estimado de todos os tickets da fila é recalculado dinamicamente em tempo real, dividindo a carga pelo número de guichês ativos da sala.
