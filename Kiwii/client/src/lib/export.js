/**
 * export.js — utilitários de exportação de relatórios de sessão.
 *
 * Formatos suportados: CSV (compatível com Excel pt-BR) e JSON.
 * Inclui automaticamente colunas para status detalhado (atendido /
 * removido / saiu voluntariamente) e para campos personalizados
 * configurados pelo host, se houver.
 */

const escapeHtml = (str) =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const STATUS_LABELS = {
  served: "Atendido",
  removed_by_host: "Removido pelo Host",
  left_voluntarily: "Saiu Voluntariamente",
  abandoned: "Abandonado",
  abandoned_queue_closed: "Fila Encerrada (aguardando)",
  called: "Chamando",
  waiting: "Aguardando",
};

const getTicketCustomEntries = (t) => {
  if (!t) return [];
  if (Array.isArray(t.customDataEntries) && t.customDataEntries.length > 0) {
    return t.customDataEntries
      .filter((e) => e.value !== null && e.value !== undefined && String(e.value).trim() !== "")
      .map((e) => ({
        label: e.label || e.id,
        value: typeof e.value === "boolean" ? (e.value ? "Sim" : "Não") : String(e.value),
      }));
  }
  if (t.customData && typeof t.customData === "object") {
    return Object.entries(t.customData)
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
      .map(([k, v]) => ({
        label: k,
        value: typeof v === "boolean" ? (v ? "Sim" : "Não") : String(v),
      }));
  }
  return [];
};

const collectCustomLabels = (tickets = []) => {
  const labels = [];
  const seen = new Set();
  tickets.forEach((t) => {
    getTicketCustomEntries(t).forEach((e) => {
      if (!seen.has(e.label)) {
        seen.add(e.label);
        labels.push(e.label);
      }
    });
  });
  return labels;
};

// ── CSV ───────────────────────────────────────────────────────

/**
 * Exporta o relatório de sessão como arquivo .csv.
 * Usa ponto-e-vírgula como separador e BOM UTF-8 para compatibilidade com Excel.
 */
export const exportToCSV = (report) => {
  if (!report || !report.tickets) return;

  const customLabels = collectCustomLabels(report.tickets);

  const headers = [
    "Senha", "Nome", "Categoria", "Prioridade", "TMA (min)",
    "Status", "Guichê", "Entrou", "Chamado", "Espera Real (min)",
    ...customLabels,
  ];

  const rows = report.tickets.map((t) => {
    const calledTime = t.calledAt || (t.called_at ? new Date(t.called_at).getTime() : null);
    const joinedTime = t.joinedAt || (t.joined_at ? new Date(t.joined_at).getTime() : null);

    const waitReal =
      calledTime && joinedTime ? ((calledTime - joinedTime) / 60_000).toFixed(1) : "-";

    const priorityLabel = t.priority === 3 ? "Alta" : t.priority === 2 ? "Média" : "Baixa";
    const statusLabel = STATUS_LABELS[t.status] || t.status;
    const entries = getTicketCustomEntries(t);
    const customValues = customLabels.map((lbl) => entries.find((e) => e.label === lbl)?.value ?? "-");

    return [
      t.code || t.ticketNumber || t.token,
      t.name,
      t.category,
      priorityLabel,
      t.tma,
      statusLabel,
      t.counter || "-",
      joinedTime ? new Date(joinedTime).toLocaleTimeString("pt-BR") : "-",
      calledTime ? new Date(calledTime).toLocaleTimeString("pt-BR") : "-",
      waitReal,
      ...customValues,
    ];
  });

  const csvContent = [headers, ...rows]
    .map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(";"))
    .join("\n");

  const roomCode = report.roomCode || report.room_code || "sessao";
  triggerDownload(
    new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" }),
    `relatorio_${roomCode}_${formatFileDatetime()}.csv`
  );
};

// ── Excel (.xls) ───────────────────────────────────────────────

/**
 * Exporta como arquivo compatível com Excel (.xls) usando tabela HTML formatada.
 */
export const exportToExcel = (report) => {
  if (!report || !report.tickets) return;

  const customLabels = collectCustomLabels(report.tickets);

  const headers = [
    "Senha", "Nome", "Categoria", "Prioridade", "TMA (min)",
    "Status", "Guichê", "Entrada", "Chamado", "Concluído", "Espera Real (min)",
    ...customLabels,
  ];

  const rows = report.tickets.map((t) => {
    const calledTime = t.calledAt || (t.called_at ? new Date(t.called_at).getTime() : null);
    const joinedTime = t.joinedAt || (t.joined_at ? new Date(t.joined_at).getTime() : null);
    const servedTime = t.servedAt || (t.served_at ? new Date(t.served_at).getTime() : null);

    const waitReal =
      calledTime && joinedTime ? ((calledTime - joinedTime) / 60_000).toFixed(1) : "-";

    const priorityLabel = t.priority === 3 ? "Alta" : t.priority === 2 ? "Média" : "Baixa";
    const statusLabel = STATUS_LABELS[t.status] || t.status;
    const entries = getTicketCustomEntries(t);
    const customValues = customLabels.map((lbl) => entries.find((e) => e.label === lbl)?.value ?? "-");

    return [
      t.code || t.ticketNumber || t.token,
      t.name,
      t.category,
      priorityLabel,
      t.tma,
      statusLabel,
      t.counter || "-",
      joinedTime ? new Date(joinedTime).toLocaleTimeString("pt-BR") : "-",
      calledTime ? new Date(calledTime).toLocaleTimeString("pt-BR") : "-",
      servedTime ? new Date(servedTime).toLocaleTimeString("pt-BR") : "-",
      waitReal,
      ...customValues,
    ];
  });

  const tableHtml = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8">
      <!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Relatório</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
      <style>
        th { background-color: #059669; color: #ffffff; font-weight: bold; border: 1px solid #d1d5db; padding: 6px; }
        td { border: 1px solid #e5e7eb; padding: 6px; }
      </style>
    </head>
    <body>
      <h2>Relatório de Atendimentos — Sala ${escapeHtml(report.roomCode || report.room_code || "")}</h2>
      <p>Data: ${new Date().toLocaleDateString("pt-BR")} | Total Atendidos: ${Number(report.total_served ?? report.stats?.served ?? report.tickets.filter(t => t.status === "served").length) || 0}</p>
      <table>
        <thead>
          <tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${rows.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c ?? "")}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
    </body>
    </html>
  `;

  const roomCode = report.roomCode || report.room_code || "sessao";
  triggerDownload(
    new Blob(["\uFEFF" + tableHtml], { type: "application/vnd.ms-excel;charset=utf-8;" }),
    `relatorio_${roomCode}_${formatFileDatetime()}.xls`
  );
};

// ── PDF (Impressão Direta) ────────────────────────────────────

/**
 * Abre janela de impressão formatada em PDF para o relatório da sessão.
 */
export const exportToPDF = (report) => {
  if (!report || !report.tickets) return;

  const roomCode = report.roomCode || report.room_code || "sessao";
  const dateStr = new Date().toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const totalServed =
    report.total_served ?? report.stats?.served ?? report.tickets.filter((t) => t.status === "served").length;
  const tmaAvg = report.tma_avg ?? report.stats?.avgWaitMin ?? "-";

  const rowsHtml = report.tickets
    .map((t) => {
      const calledTime = t.calledAt || (t.called_at ? new Date(t.called_at).getTime() : null);
      const joinedTime = t.joinedAt || (t.joined_at ? new Date(t.joined_at).getTime() : null);
      const servedTime = t.servedAt || (t.served_at ? new Date(t.served_at).getTime() : null);
      const waitReal =
        calledTime && joinedTime ? ((calledTime - joinedTime) / 60_000).toFixed(1) + " min" : "-";
      const priorityLabel = t.priority === 3 ? "Alta" : t.priority === 2 ? "Média" : "Baixa";
      const statusLabel = STATUS_LABELS[t.status] || t.status;
      const entries = getTicketCustomEntries(t);
      const customHtml =
        entries.length > 0
          ? entries.map((e) => `<div><strong>${escapeHtml(e.label)}:</strong> ${escapeHtml(e.value)}</div>`).join("")
          : "-";

      return `
      <tr>
        <td><strong>${escapeHtml(t.code || t.ticketNumber || t.token)}</strong></td>
        <td>${escapeHtml(t.name)}</td>
        <td>${escapeHtml(t.category)}</td>
        <td>${escapeHtml(priorityLabel)}</td>
        <td style="font-size:10px;">${customHtml}</td>
        <td>${escapeHtml(t.counter || "-")}</td>
        <td>${escapeHtml(statusLabel)}</td>
        <td>${joinedTime ? new Date(joinedTime).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "-"}</td>
        <td>${calledTime ? new Date(calledTime).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "-"}</td>
        <td>${servedTime ? new Date(servedTime).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "-"}</td>
        <td>${escapeHtml(waitReal)}</td>
      </tr>
    `;
    })
    .join("");

  const ACTION_LABELS = {
    "ticket.joined": "Entrou na fila",
    "ticket.called": "Chamou senha",
    "ticket.called_specific": "Chamou senha específica",
    "ticket.served": "Atendimento concluído",
    "ticket.removed": "Removeu ticket",
    "ticket.left": "Saiu voluntariamente",
    "ticket.left_voluntarily": "Saiu voluntariamente",
    "room.closed": "Sessão encerrada",
    "room.opened": "Sessão iniciada",
    "room.locked": "Fila trancada",
    "room.unlocked": "Fila destrancada",
    "counter.claimed": "Reivindicou guichê",
  };

  const rawLogs = report.logs || report.logs_data || [];
  const parsedLogs =
    typeof rawLogs === "string"
      ? (() => {
          try {
            return JSON.parse(rawLogs);
          } catch {
            return [];
          }
        })()
      : Array.isArray(rawLogs)
      ? rawLogs
      : [];

  const logsHtml = parsedLogs
    .map((log) => {
      const timeVal = log.at || log.timestamp || log.created_at;
      const timeStr =
        timeVal && !isNaN(new Date(timeVal).getTime())
          ? new Date(timeVal).toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })
          : "--:--:--";
      const actorName =
        typeof log.actor === "object"
          ? log.actor?.name || "Atendente"
          : log.actorName || log.actor || "Sistema";
      const actionName = ACTION_LABELS[log.action] || log.description || log.action || "Registro";
      const detailsText = log.details?.name
        ? ` (${log.details.name})`
        : log.details?.code
        ? ` (Senha #${log.details.code})`
        : "";

      return `
    <div style="font-size: 11px; padding: 4px 0; border-bottom: 1px solid #f3f4f6; color: #4b5563;">
      <span style="color: #9ca3af; font-family: monospace;">[${escapeHtml(timeStr)}]</span>
      <strong>${escapeHtml(actorName)}:</strong> ${escapeHtml(actionName)}${escapeHtml(detailsText)}
    </div>
  `;
    })
    .join("");

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    alert("Permita pop-ups para imprimir o relatório em PDF.");
    return;
  }

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="utf-8">
      <title>Relatório de Atendimento - ${escapeHtml(roomCode)}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 24px; line-height: 1.4; }
        .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #059669; padding-bottom: 12px; margin-bottom: 16px; }
        .header h1 { margin: 0; font-size: 20px; color: #065f46; }
        .header p { margin: 4px 0 0; font-size: 12px; color: #6b7280; }
        .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 20px; }
        .stat-card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px; }
        .stat-label { font-size: 11px; color: #6b7280; text-transform: uppercase; font-weight: 600; }
        .stat-value { font-size: 18px; font-weight: bold; color: #111827; margin-top: 2px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 24px; }
        th { background: #f3f4f6; color: #374151; font-weight: 600; text-align: left; padding: 8px 6px; border-bottom: 1px solid #d1d5db; }
        td { padding: 6px; border-bottom: 1px solid #e5e7eb; }
        tr:nth-child(even) td { background: #fafafa; }
        .logs-section { margin-top: 24px; page-break-inside: avoid; }
        .logs-title { font-size: 14px; font-weight: bold; margin-bottom: 8px; color: #374151; }
        @media print {
          body { margin: 0; }
          button { display: none !important; }
        }
      </style>
    </head>
    <body>
      <div style="margin-bottom: 12px;">
        <button onclick="window.print()" style="background: #059669; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-weight: bold;">Imprimir / Salvar PDF</button>
      </div>
      <div class="header">
        <div>
          <h1>Relatório de Sessão — Sala ${escapeHtml(roomCode)}</h1>
          <p>Emitido em ${dateStr}</p>
        </div>
        <div style="text-align: right;">
          <strong style="color: #059669; font-size: 14px;">Kiwii Fila Inteligente</strong>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Total Atendidos</div>
          <div class="stat-value">${totalServed}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Total Cadastrados</div>
          <div class="stat-value">${report.tickets.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Tempo Médio Estimado</div>
          <div class="stat-value">${tmaAvg} min</div>
        </div>
      </div>

      <h3 style="font-size: 14px; margin-bottom: 8px;">Auditoria de Atendimentos</h3>
      <table>
        <thead>
          <tr>
            <th>Senha</th>
            <th>Nome</th>
            <th>Categoria</th>
            <th>Prioridade</th>
            <th>Dados Extras</th>
            <th>Guichê</th>
            <th>Status</th>
            <th>Entrada</th>
            <th>Chamada</th>
            <th>Conclusão</th>
            <th>Espera Real</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      ${
        logsHtml
          ? `
        <div class="logs-section">
          <div class="logs-title">Registro de Ações da Sessão (Logs)</div>
          ${logsHtml}
        </div>
      `
          : ""
      }
    </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
};

// ── Exportação Consolidada (Múltiplas Sessões Filtradas) ────────

const parseJsonArray = (val) => {
  if (!val) return [];
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(val) ? val : [];
};

const toTs = (val) => {
  if (!val) return null;
  if (typeof val === "number") return val;
  const ms = new Date(val).getTime();
  return Number.isNaN(ms) ? null : ms;
};

const buildConsolidatedReportData = (sessions = []) => {
  const categoryMap = new Map();
  const sessionRows = [];
  const allTickets = [];

  let totalServed = 0;
  let totalAbandoned = 0;
  let totalWaitSum = 0;
  let totalWaitCount = 0;
  let totalServiceSum = 0;
  let totalServiceCount = 0;

  sessions.forEach((s) => {
    const rawDate = s.closedAt || s.closed_at || s.date || s.openedAt || s.started_at || s.created_at;
    const sessionDateStr = rawDate
      ? new Date(rawDate).toLocaleDateString("pt-BR", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "-";

    const roomName = s.roomName || s.room_name || "Sala de Atendimento";
    const roomCode = s.roomCode || s.room_code || "-";
    const attendant = s.closedBy || s.closed_by || s.generated_by_name || s.operator || s.closed_by_name || "-";
    const tickets = parseJsonArray(s.tickets || s.tickets_data);

    const sServed =
      s.totalServed ?? s.total_served ?? tickets.filter((t) => t.status === "served").length;
    const sAbandoned =
      s.total_abandoned ??
      s.totalAbandoned ??
      ((s.totalRemovedByHost || 0) + (s.totalLeftVoluntarily || 0) + (s.totalAbandonedInQueue || 0) ||
        tickets.filter((t) => t.status !== "served" && t.status !== "waiting" && t.status !== "called").length);
    const sAvgWait = parseFloat(s.avgWaitMinutes ?? s.avg_wait_minutes ?? 0) || 0;

    totalServed += Number(sServed) || 0;
    totalAbandoned += Number(sAbandoned) || 0;

    sessionRows.push({
      dateStr: sessionDateStr,
      roomName,
      roomCode,
      attendant,
      totalTickets: tickets.length,
      served: Number(sServed) || 0,
      abandoned: Number(sAbandoned) || 0,
      avgWaitMin: sAvgWait.toFixed(1),
    });

    tickets.forEach((t) => {
      const cat = t.category || "Sem Categoria";
      if (!categoryMap.has(cat)) {
        categoryMap.set(cat, {
          category: cat,
          total: 0,
          served: 0,
          abandoned: 0,
          waitSum: 0,
          waitCount: 0,
          serviceSum: 0,
          serviceCount: 0,
        });
      }
      const cStat = categoryMap.get(cat);
      cStat.total += 1;

      const joinedMs = toTs(t.joinedAt || t.joined_at);
      const calledMs = toTs(t.calledAt || t.called_at);
      const servedMs = toTs(t.servedAt || t.served_at);

      const waitMin =
        joinedMs && calledMs && calledMs >= joinedMs ? (calledMs - joinedMs) / 60_000 : null;
      if (waitMin !== null) {
        cStat.waitSum += waitMin;
        cStat.waitCount += 1;
        totalWaitSum += waitMin;
        totalWaitCount += 1;
      }

      let serviceMin = null;
      if (typeof t.actualServiceMinutes === "number" && t.actualServiceMinutes > 0) {
        serviceMin = t.actualServiceMinutes;
      } else if (calledMs && servedMs && servedMs >= calledMs) {
        serviceMin = Math.max(1, Math.round((servedMs - calledMs) / 60_000));
      } else if (t.status === "served" && typeof t.tma === "number" && t.tma > 0) {
        serviceMin = t.tma;
      }

      if (t.status === "served") {
        cStat.served += 1;
        if (serviceMin !== null) {
          cStat.serviceSum += serviceMin;
          cStat.serviceCount += 1;
          totalServiceSum += serviceMin;
          totalServiceCount += 1;
        }
      } else if (["removed_by_host", "left_voluntarily", "abandoned", "abandoned_queue_closed"].includes(t.status)) {
        cStat.abandoned += 1;
      }

      const entries = getTicketCustomEntries(t);
      const customSummary = entries.map((e) => `${e.label}: ${e.value}`).join(" | ");

      allTickets.push({
        sessionDateStr,
        roomLabel: `${roomName} (#${roomCode})`,
        code: t.code || t.ticketNumber || t.token || "-",
        name: t.name || "-",
        category: cat,
        priorityLabel: t.priority === 3 ? "Alta" : t.priority === 2 ? "Média" : "Baixa",
        counter: t.counter || "-",
        statusLabel: STATUS_LABELS[t.status] || t.status || "-",
        joinedStr: joinedMs ? new Date(joinedMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "-",
        calledStr: calledMs ? new Date(calledMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "-",
        servedStr: servedMs ? new Date(servedMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "-",
        waitStr: waitMin !== null ? waitMin.toFixed(1) : "-",
        serviceStr: serviceMin !== null ? String(serviceMin) : "-",
        customSummary: customSummary || "-",
        customEntries: entries,
      });
    });
  });

  const categoryBreakdown = Array.from(categoryMap.values())
    .sort((a, b) => b.total - a.total)
    .map((c) => ({
      category: c.category,
      total: c.total,
      served: c.served,
      abandoned: c.abandoned,
      avgWaitMin: c.waitCount > 0 ? (c.waitSum / c.waitCount).toFixed(1) : "-",
      avgServiceMin: c.serviceCount > 0 ? (c.serviceSum / c.serviceCount).toFixed(1) : "-",
    }));

  const overallAvgWait =
    totalWaitCount > 0
      ? (totalWaitSum / totalWaitCount).toFixed(1)
      : sessionRows.length > 0
      ? (sessionRows.reduce((a, r) => a + parseFloat(r.avgWaitMin || 0), 0) / sessionRows.length).toFixed(1)
      : "0.0";

  const overallAvgService =
    totalServiceCount > 0 ? (totalServiceSum / totalServiceCount).toFixed(1) : "-";

  return {
    totalSessions: sessions.length,
    totalRegistered: allTickets.length,
    totalServed,
    totalAbandoned,
    overallAvgWait,
    overallAvgService,
    categoryBreakdown,
    sessionRows,
    allTickets,
  };
};

/**
 * Exporta todas as sessões filtradas em um único arquivo Excel (.xls),
 * incluindo indicadores gerais, desempenho por categoria, sessões e todos os atendimentos.
 */
export const exportFilteredToExcel = (sessions, { orgName = "Kiwii", filterSummary = "Todos os registros" } = {}) => {
  if (!sessions || sessions.length === 0) return;
  const data = buildConsolidatedReportData(sessions);
  const emittedAt = new Date().toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8">
      <!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Relatório Consolidado</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
      <style>
        body { font-family: Arial, sans-serif; font-size: 12px; }
        h2 { color: #065f46; margin-bottom: 4px; }
        h3 { color: #111827; margin-top: 18px; margin-bottom: 6px; }
        table { border-collapse: collapse; width: 100%; margin-bottom: 14px; }
        th { background-color: #059669; color: #ffffff; font-weight: bold; border: 1px solid #d1d5db; padding: 6px; text-align: left; }
        td { border: 1px solid #e5e7eb; padding: 6px; text-align: left; }
      </style>
    </head>
    <body>
      <h2>Relatório Consolidado de Atendimentos — ${escapeHtml(orgName)}</h2>
      <p><strong>Emitido em:</strong> ${escapeHtml(emittedAt)} | <strong>Filtros:</strong> ${escapeHtml(filterSummary)}</p>

      <h3>Indicadores Gerais</h3>
      <table>
        <thead>
          <tr>
            <th>Sessões</th>
            <th>Total Cadastrados</th>
            <th>Total Atendidos</th>
            <th>Desistências</th>
            <th>Espera Média (min)</th>
            <th>Tempo Médio de Atendimento (min)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${data.totalSessions}</td>
            <td>${data.totalRegistered}</td>
            <td>${data.totalServed}</td>
            <td>${data.totalAbandoned}</td>
            <td>${escapeHtml(data.overallAvgWait)}</td>
            <td>${escapeHtml(data.overallAvgService)}</td>
          </tr>
        </tbody>
      </table>

      <h3>Resumo por Categoria</h3>
      <table>
        <thead>
          <tr>
            <th>Categoria</th>
            <th>Total Senhas</th>
            <th>Atendidos</th>
            <th>Desistências</th>
            <th>Espera Média (min)</th>
            <th>Tempo Médio Atendimento (min)</th>
          </tr>
        </thead>
        <tbody>
          ${data.categoryBreakdown
            .map(
              (c) => `
            <tr>
              <td>${escapeHtml(c.category)}</td>
              <td>${c.total}</td>
              <td>${c.served}</td>
              <td>${c.abandoned}</td>
              <td>${escapeHtml(c.avgWaitMin)}</td>
              <td>${escapeHtml(c.avgServiceMin)}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>

      <h3>Sessões do Período</h3>
      <table>
        <thead>
          <tr>
            <th>Data</th>
            <th>Sala</th>
            <th>Código</th>
            <th>Atendente / Responsável</th>
            <th>Cadastrados</th>
            <th>Atendidos</th>
            <th>Desistências</th>
            <th>Espera Média (min)</th>
          </tr>
        </thead>
        <tbody>
          ${data.sessionRows
            .map(
              (s) => `
            <tr>
              <td>${escapeHtml(s.dateStr)}</td>
              <td>${escapeHtml(s.roomName)}</td>
              <td>#${escapeHtml(s.roomCode)}</td>
              <td>${escapeHtml(s.attendant)}</td>
              <td>${s.totalTickets}</td>
              <td>${s.served}</td>
              <td>${s.abandoned}</td>
              <td>${escapeHtml(s.avgWaitMin)}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>

      <h3>Detalhamento de Todos os Atendimentos</h3>
      <table>
        <thead>
          <tr>
            <th>Data Sessão</th>
            <th>Sala</th>
            <th>Senha</th>
            <th>Nome</th>
            <th>Categoria</th>
            <th>Prioridade</th>
            <th>Guichê</th>
            <th>Status</th>
            <th>Entrada</th>
            <th>Chamado</th>
            <th>Conclusão</th>
            <th>Espera Real (min)</th>
            <th>Duração Atend. (min)</th>
            <th>Dados Personalizados</th>
          </tr>
        </thead>
        <tbody>
          ${data.allTickets
            .map(
              (t) => `
            <tr>
              <td>${escapeHtml(t.sessionDateStr)}</td>
              <td>${escapeHtml(t.roomLabel)}</td>
              <td>#${escapeHtml(t.code)}</td>
              <td>${escapeHtml(t.name)}</td>
              <td>${escapeHtml(t.category)}</td>
              <td>${escapeHtml(t.priorityLabel)}</td>
              <td>${escapeHtml(t.counter)}</td>
              <td>${escapeHtml(t.statusLabel)}</td>
              <td>${escapeHtml(t.joinedStr)}</td>
              <td>${escapeHtml(t.calledStr)}</td>
              <td>${escapeHtml(t.servedStr)}</td>
              <td>${escapeHtml(t.waitStr)}</td>
              <td>${escapeHtml(t.serviceStr)}</td>
              <td>${escapeHtml(t.customSummary)}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </body>
    </html>
  `;

  triggerDownload(
    new Blob(["\uFEFF" + html], { type: "application/vnd.ms-excel;charset=utf-8;" }),
    `relatorio_consolidado_${formatFileDatetime()}.xls`
  );
};

/**
 * Abre janela formatada para impressão/salvamento em PDF consolidado das sessões filtradas.
 */
export const exportFilteredToPDF = (sessions, { orgName = "Kiwii", filterSummary = "Todos os registros" } = {}) => {
  if (!sessions || sessions.length === 0) return;
  const data = buildConsolidatedReportData(sessions);
  const emittedAt = new Date().toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    alert("Permita pop-ups para imprimir o relatório em PDF.");
    return;
  }

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="utf-8">
      <title>Relatório Consolidado - ${escapeHtml(orgName)}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 24px; line-height: 1.4; }
        .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #059669; padding-bottom: 12px; margin-bottom: 16px; }
        .header h1 { margin: 0; font-size: 20px; color: #065f46; }
        .header p { margin: 4px 0 0; font-size: 12px; color: #4b5563; }
        .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 20px; }
        .stat-card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px; }
        .stat-label { font-size: 10px; color: #6b7280; text-transform: uppercase; font-weight: 600; }
        .stat-value { font-size: 18px; font-weight: bold; color: #111827; margin-top: 2px; }
        h3 { font-size: 14px; margin: 20px 0 8px; color: #1f2937; border-left: 3px solid #059669; padding-left: 8px; }
        table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 18px; }
        th { background: #f3f4f6; color: #374151; font-weight: 600; text-align: left; padding: 7px 6px; border-bottom: 1px solid #d1d5db; }
        td { padding: 6px; border-bottom: 1px solid #e5e7eb; }
        tr:nth-child(even) td { background: #fafafa; }
        @media print {
          body { margin: 10px; }
          .no-print { display: none !important; }
        }
      </style>
    </head>
    <body>
      <div class="no-print" style="margin-bottom: 12px;">
        <button onclick="window.print()" style="background: #059669; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-weight: bold;">Imprimir / Salvar PDF</button>
      </div>
      <div class="header">
        <div>
          <h1>Relatório Consolidado — ${escapeHtml(orgName)}</h1>
          <p><strong>Emitido em:</strong> ${escapeHtml(emittedAt)}</p>
          <p><strong>Filtros:</strong> ${escapeHtml(filterSummary)}</p>
        </div>
        <div style="text-align: right;">
          <strong style="color: #059669; font-size: 14px;">Kiwii Gestão de Filas</strong>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Sessões no Período</div>
          <div class="stat-value">${data.totalSessions}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Total Atendidos / Cadastrados</div>
          <div class="stat-value">${data.totalServed} / ${data.totalRegistered}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Desistências</div>
          <div class="stat-value">${data.totalAbandoned}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Espera Média Geral</div>
          <div class="stat-value">${escapeHtml(data.overallAvgWait)} min</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">TMA Médio Real</div>
          <div class="stat-value">${data.overallAvgService !== "-" ? `${escapeHtml(data.overallAvgService)} min` : "-"}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Categorias Registradas</div>
          <div class="stat-value">${data.categoryBreakdown.length}</div>
        </div>
      </div>

      <h3>Desempenho por Categoria</h3>
      <table>
        <thead>
          <tr>
            <th>Categoria</th>
            <th>Total Senhas</th>
            <th>Atendidos</th>
            <th>Desistências</th>
            <th>Espera Média</th>
            <th>Tempo Médio Atendimento</th>
          </tr>
        </thead>
        <tbody>
          ${
            data.categoryBreakdown.length > 0
              ? data.categoryBreakdown
                  .map(
                    (c) => `
                  <tr>
                    <td><strong>${escapeHtml(c.category)}</strong></td>
                    <td>${c.total}</td>
                    <td>${c.served}</td>
                    <td>${c.abandoned}</td>
                    <td>${c.avgWaitMin !== "-" ? `${escapeHtml(c.avgWaitMin)} min` : "-"}</td>
                    <td>${c.avgServiceMin !== "-" ? `${escapeHtml(c.avgServiceMin)} min` : "-"}</td>
                  </tr>`
                  )
                  .join("")
              : `<tr><td colspan="6">Nenhuma categoria registrada no período.</td></tr>`
          }
        </tbody>
      </table>

      <h3>Sessões Incluídas</h3>
      <table>
        <thead>
          <tr>
            <th>Data</th>
            <th>Sala</th>
            <th>Código</th>
            <th>Atendente</th>
            <th>Atendidos</th>
            <th>Desistências</th>
            <th>Espera Média</th>
          </tr>
        </thead>
        <tbody>
          ${data.sessionRows
            .map(
              (s) => `
            <tr>
              <td>${escapeHtml(s.dateStr)}</td>
              <td>${escapeHtml(s.roomName)}</td>
              <td>#${escapeHtml(s.roomCode)}</td>
              <td>${escapeHtml(s.attendant)}</td>
              <td>${s.served}</td>
              <td>${s.abandoned}</td>
              <td>${escapeHtml(s.avgWaitMin)} min</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>

      <h3>Pessoas Atendidas e Registros (${data.allTickets.length})</h3>
      <table>
        <thead>
          <tr>
            <th>Data</th>
            <th>Sala</th>
            <th>Senha</th>
            <th>Nome</th>
            <th>Categoria</th>
            <th>Dados Extras</th>
            <th>Prioridade</th>
            <th>Guichê</th>
            <th>Status</th>
            <th>Entrada</th>
            <th>Chamada</th>
            <th>Conclusão</th>
            <th>Espera</th>
            <th>Atend.</th>
          </tr>
        </thead>
        <tbody>
          ${
            data.allTickets.length > 0
              ? data.allTickets
                  .map(
                    (t) => `
                  <tr>
                    <td>${escapeHtml(t.sessionDateStr)}</td>
                    <td>${escapeHtml(t.roomLabel)}</td>
                    <td><strong>#${escapeHtml(t.code)}</strong></td>
                    <td>${escapeHtml(t.name)}</td>
                    <td>${escapeHtml(t.category)}</td>
                    <td style="font-size:10px;">${
                      t.customEntries?.length > 0
                        ? t.customEntries
                            .map((e) => `<div><strong>${escapeHtml(e.label)}:</strong> ${escapeHtml(e.value)}</div>`)
                            .join("")
                        : "-"
                    }</td>
                    <td>${escapeHtml(t.priorityLabel)}</td>
                    <td>${escapeHtml(t.counter)}</td>
                    <td>${escapeHtml(t.statusLabel)}</td>
                    <td>${escapeHtml(t.joinedStr)}</td>
                    <td>${escapeHtml(t.calledStr)}</td>
                    <td>${escapeHtml(t.servedStr)}</td>
                    <td>${t.waitStr !== "-" ? `${escapeHtml(t.waitStr)}m` : "-"}</td>
                    <td>${t.serviceStr !== "-" ? `${escapeHtml(t.serviceStr)}m` : "-"}</td>
                  </tr>`
                  )
                  .join("")
              : `<tr><td colspan="14">Nenhum ticket registrado no período selecionado.</td></tr>`
          }
        </tbody>
      </table>
    </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
};

// ── JSON ──────────────────────────────────────────────────────

export const exportToJSON = (report) => {
  const roomCode = report.roomCode || report.room_code || "sessao";
  triggerDownload(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    `relatorio_${roomCode}_${formatFileDatetime()}.json`
  );
};

// ── Helpers ───────────────────────────────────────────────────

const triggerDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const formatFileDatetime = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `_${pad(now.getHours())}${pad(now.getMinutes())}`
  );
};
