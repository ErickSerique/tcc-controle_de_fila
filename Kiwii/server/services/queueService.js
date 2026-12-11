const { v4: uuidv4 } = require("uuid");
const { rooms, recalcPositions } = require("./roomService");
const { logAction } = require("./logService");

/**
 * queueService.js
 *
 * Toda a lógica de operações na fila: entrar, chamar, remover,
 * priorizar e "chamar de volta" (recall) tickets que já saíram.
 *
 * Ciclo de vida de um ticket:
 *   waiting → called → served
 *           ↘ removed_by_host   (host removeu)
 *           ↘ left_voluntarily  (cliente saiu pelo próprio celular)
 */

// ── Regras de Prioridade Automática (M5 & Campos Customizáveis) ─
const parseCalendarDate = (dateStr) => {
  if (!dateStr || typeof dateStr !== "string") return null;
  const str = dateStr.trim();
  let day, month, year;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) {
    const parts = str.split("/");
    day = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10) - 1;
    year = parseInt(parts[2], 10);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const parts = str.split("-");
    year = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10) - 1;
    day = parseInt(parts[2], 10);
  } else {
    return null;
  }
  if (!day || isNaN(month) || !year || year < 1900 || year > 2100) return null;
  const parsed = new Date(year, month, day);
  if (
    isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
};

const calculateAgeFromDateStr = (dateStr) => {
  const birth = parseCalendarDate(dateStr);
  if (!birth) return null;

  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age;
};

const evaluateAutoPriority = (customData = {}, rules = [], basePriority = 1, customFields = []) => {
  let highestPriority = basePriority;

  // Compila regras globais + regras específicas definidas em cada campo personalizado
  const allRules = Array.isArray(rules) ? [...rules] : [];
  if (Array.isArray(customFields)) {
    for (const field of customFields) {
      if (field.priorityRule && (field.priorityRule.condition || field.priorityRule.operator)) {
        allRules.push({
          fieldId: field.id,
          fieldType: field.type,
          ...field.priorityRule,
        });
      }
    }
  }

  if (allRules.length === 0) return highestPriority;

  for (const rule of allRules) {
    const val = customData[rule.fieldId || rule.field];
    if (val === undefined || val === null || val === "") continue;

    const cond = rule.condition || rule.operator || rule.op || "==";
    const target = rule.value;
    let match = false;

    // 1. Regras de idade para campos de data (ex: nascimento >= 60 anos)
    if (cond === "age_gte" || cond === "age_gt" || cond === "age_lte" || cond === "age_lt") {
      const age = calculateAgeFromDateStr(String(val));
      if (age !== null) {
        const targetAge = parseFloat(target);
        if (cond === "age_gte") match = age >= targetAge;
        else if (cond === "age_gt") match = age > targetAge;
        else if (cond === "age_lte") match = age <= targetAge;
        else if (cond === "age_lt") match = age < targetAge;
      }
    } else if (cond === "checked") {
      match = val === true || String(val).toLowerCase() === "true" || String(val) === "1" || String(val).toLowerCase() === "sim";
    } else if (cond === ">=" || cond === "gte") {
      match = parseFloat(val) >= parseFloat(target);
    } else if (cond === ">" || cond === "gt") {
      match = parseFloat(val) > parseFloat(target);
    } else if (cond === "<=" || cond === "lte") {
      match = parseFloat(val) <= parseFloat(target);
    } else if (cond === "<" || cond === "lt") {
      match = parseFloat(val) < parseFloat(target);
    } else if (cond === "==" || cond === "eq" || cond === "select_eq") {
      match = String(val).trim().toLowerCase() === String(target).trim().toLowerCase();
    } else if (cond === "contains") {
      match = String(val).toLowerCase().includes(String(target).toLowerCase());
    }

    if (match) {
      const targetPrio = parseInt(rule.targetPriority || rule.priority || 3, 10);
      if (targetPrio > highestPriority) {
        highestPriority = targetPrio;
      }
    }
  }

  return highestPriority;
};

const pushTimeline = (ticket, event, details = {}) => {
  if (!ticket.timeline) ticket.timeline = [];
  ticket.timeline.push({ at: Date.now(), event, ...details });
};

const buildCustomDataEntries = (roomCustomFields, customData) => {
  if (!Array.isArray(roomCustomFields) || !customData) return [];
  return roomCustomFields.map((field) => ({
    id: field.id,
    label: field.label,
    type: field.type,
    value: customData[field.id] ?? null,
  }));
};

/** Adiciona um ticket à fila com validação de campos personalizados e trancamento. */
const joinQueue = (roomCode, { name, category, manual = false, customData = {}, priority: manualPriority }) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");
  if (!room.active) throw new Error("Esta sala já foi encerrada.");

  // Fila trancada (Priority 8) — manual pelo staff continua permitido
  if (room.locked && !manual) {
    throw new Error("A fila está trancada e não está aceitando novos clientes.");
  }

  const cleanName = name?.toString().trim();
  const alphaNumCount = (cleanName?.match(/[\p{L}\p{N}]/gu) || []).length;
  if (!cleanName || cleanName.length < 2 || alphaNumCount < 2) {
    throw new Error("Nome deve ter pelo menos 2 caracteres válidos.");
  }

  const catConfig = room.categories.find((c) => c.name === category) || room.categories[0];
  if (!catConfig) throw new Error("Categoria inválida.");

  // Validação dos campos obrigatórios e tipagem dos campos personalizados
  for (const field of room.customFields || []) {
    const val = customData[field.id];
    const isEmpty =
      val === undefined ||
      val === null ||
      val === "" ||
      (typeof val === "string" && val.trim() === "") ||
      (Array.isArray(val) && val.length === 0);

    if (field.required && isEmpty) {
      throw new Error(`O campo "${field.label}" é obrigatório.`);
    }
    if (!isEmpty) {
      if (field.type === "date" && !parseCalendarDate(String(val))) {
        throw new Error(`Data inválida no campo "${field.label}".`);
      }
      if (field.type === "number" && (Number.isNaN(Number(val)) || !Number.isFinite(Number(val)))) {
        throw new Error(`Número inválido no campo "${field.label}".`);
      }
      if (
        field.type === "select" &&
        Array.isArray(field.options) &&
        field.options.length > 0 &&
        !field.options.includes(String(val))
      ) {
        throw new Error(`Opção inválida no campo "${field.label}".`);
      }
    }
  }

  // Avaliação de prioridade automática (M5 & Regras Customizadas)
  const autoPriority = evaluateAutoPriority(
    customData,
    room.priorityRules || room.priority_rules || [],
    catConfig.priority,
    room.customFields || []
  );
  const effectivePriority = manualPriority ? manualPriority : autoPriority;

  // TMA dinâmico calculado com base nos atendimentos reais do dia
  const dynamicTma = room.categoryStats?.[catConfig.name]?.avgTma || catConfig.tma || 10;

  // Senha sequencial simples e limpa por sala (ex: "001", "002", "003"...)
  const totalTicketsInRoom = (room.queue?.length || 0) + (room.archive?.length || 0) + 1;
  const code = String(totalTicketsInRoom).padStart(3, "0");

  const ticket = {
    id: uuidv4(),
    token: uuidv4().replace(/-/g, "").slice(0, 16),
    code,
    ticketNumber: code,
    name: cleanName,
    category: catConfig.name,
    priority: effectivePriority,
    tma: dynamicTma,
    status: "waiting",
    joinedAt: Date.now(),
    calledAt: null,
    servedAt: null,
    removedAt: null,
    leftAt: null,
    counter: null,
    manual: !!manual,
    customData,
    customDataEntries: buildCustomDataEntries(room.customFields, customData),
    position: 0,
    estimatedWait: 0,
    timeline: [],
  };

  pushTimeline(ticket, "joined", { category: catConfig.name, priority: effectivePriority });
  room.queue.push(ticket);
  recalcPositions(room.queue, room.priorityRule, room.counters?.length || 1);
  logAction(room, { name: cleanName, role: manual ? "operator" : "client" }, "ticket.joined", {
    code: ticket.code,
    category: ticket.category,
    priority: ticket.priority,
  });

  return ticket;
};

/** Chama o próximo ticket da fila ativa para o guichê especificado. */
const callNext = (roomCode, counterName) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");
  if (room.queue.length === 0) return null;

  const ticket = room.queue.shift();
  ticket.status = "called";
  ticket.calledAt = Date.now();
  ticket.counter = counterName || room.counters[0]?.name || "Guichê Único";
  pushTimeline(ticket, "called", { counter: ticket.counter });

  room.archive.push(ticket);
  recalcPositions(room.queue, room.priorityRule, room.counters?.length || 1);
  logAction(room, { name: ticket.counter, role: "operator" }, "ticket.called", {
    token: ticket.token,
    name: ticket.name,
    counter: ticket.counter,
  });

  return ticket;
};

/** Chama um ticket específico que ainda está na fila de espera. */
const callSpecific = (roomCode, token, counterName) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");

  const idx = room.queue.findIndex((t) => t.token === token);
  if (idx === -1) throw new Error("Ticket não encontrado na fila de espera.");

  const [ticket] = room.queue.splice(idx, 1);
  ticket.status = "called";
  ticket.calledAt = Date.now();
  ticket.counter = counterName || room.counters[0]?.name || "Guichê Único";
  pushTimeline(ticket, "called", { counter: ticket.counter });

  room.archive.push(ticket);
  recalcPositions(room.queue, room.priorityRule, room.counters?.length || 1);
  logAction(room, { name: ticket.counter, role: "operator" }, "ticket.called_specific", {
    token: ticket.token,
    name: ticket.name,
    counter: ticket.counter,
  });

  return ticket;
};

/** Confirma que o atendimento de um ticket chamado foi concluído. */
const confirmServed = (roomCode, token, { actor } = {}) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");

  let ticket = room.archive.find((t) => t.token === token);
  if (!ticket) {
    const idx = room.queue.findIndex((t) => t.token === token);
    if (idx !== -1) {
      ticket = room.queue.splice(idx, 1)[0];
      room.archive.push(ticket);
    }
  }

  if (!ticket) throw new Error("Ticket não encontrado.");

  ticket.status = "served";
  ticket.servedAt = Date.now();

  // Cálculo do tempo real de atendimento em minutos
  const durationMs = ticket.calledAt
    ? ticket.servedAt - ticket.calledAt
    : ticket.servedAt - ticket.joinedAt;
  const actualMinutes = Math.max(1, Math.round(durationMs / 60000));
  ticket.actualServiceMinutes = actualMinutes;

  // Atualização dinâmica do TMA da categoria no dia
  if (!room.categoryStats) room.categoryStats = {};
  if (!room.categoryStats[ticket.category]) {
    room.categoryStats[ticket.category] = {
      count: 0,
      totalMinutes: 0,
      avgTma: ticket.tma || 10,
    };
  }
  const stat = room.categoryStats[ticket.category];
  stat.count += 1;
  stat.totalMinutes += actualMinutes;
  stat.avgTma = Math.max(1, Math.round(stat.totalMinutes / stat.count));

  // Sincroniza categoria e tickets pendentes da mesma categoria
  const cat = room.categories?.find((c) => c.name === ticket.category);
  if (cat) cat.tma = stat.avgTma;

  room.queue.forEach((t) => {
    if (t.category === ticket.category) {
      t.tma = stat.avgTma;
    }
  });

  recalcPositions(room.queue, room.priorityRule, room.counters?.length || 1);

  pushTimeline(ticket, "served", { actor: actor?.name, actualServiceMinutes: actualMinutes });
  logAction(room, actor, "ticket.served", {
    token,
    name: ticket.name,
    actualMinutes,
    dynamicTma: stat.avgTma,
  });
  return ticket;
};

/** Host remove um ticket da fila (não compareceu, desistiu, etc.). */
const removeTicket = (roomCode, token, actor) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");

  const idx = room.queue.findIndex((t) => t.token === token);
  if (idx === -1) {
    const archived = room.archive.find((t) => t.token === token);
    if (archived) {
      archived.status = "removed_by_host";
      archived.removedAt = Date.now();
      pushTimeline(archived, "removed_by_host");
      logAction(room, actor, "ticket.removed", { token, name: archived.name });
      return room.queue;
    }
    throw new Error("Ticket não encontrado na fila.");
  }

  const [ticket] = room.queue.splice(idx, 1);
  ticket.status = "removed_by_host";
  ticket.removedAt = Date.now();
  pushTimeline(ticket, "removed_by_host");
  room.archive.push(ticket);
  recalcPositions(room.queue, room.priorityRule, room.counters?.length || 1);
  logAction(room, actor, "ticket.removed", { token, name: ticket.name });
  return room.queue;
};

/** Cliente desiste e sai voluntariamente da fila (aguardando ou já chamado ao guichê). */
const leaveQueue = (roomCode, token) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");

  const idx = room.queue.findIndex((t) => t.token === token);
  if (idx !== -1) {
    const [ticket] = room.queue.splice(idx, 1);
    ticket.status = "left_voluntarily";
    ticket.leftAt = Date.now();
    pushTimeline(ticket, "left_voluntarily");
    room.archive.push(ticket);
    recalcPositions(room.queue, room.priorityRule, room.counters?.length || 1);
    logAction(room, { name: ticket.name, role: "client" }, "ticket.left_voluntarily", {
      token,
      code: ticket.code,
    });
    return room.queue;
  }

  // Caso já tenha sido chamado ao guichê (está no archive com status "called")
  const archived = room.archive.find((t) => t.token === token);
  if (archived) {
    if (archived.status === "left_voluntarily") {
      return room.queue;
    }
    if (archived.status === "called") {
      archived.status = "left_voluntarily";
      archived.leftAt = Date.now();
      pushTimeline(archived, "left_voluntarily", { wasCalled: true, counter: archived.counter });
      logAction(room, { name: archived.name, role: "client" }, "ticket.left_voluntarily", {
        token,
        code: archived.code,
        wasCalled: true,
        counter: archived.counter,
      });
      return room.queue;
    }
  }

  throw new Error("Ticket não encontrado na fila.");
};

/**
 * Recall unificado: traz de volta um ticket arquivado (servido, removido
 * ou que saiu voluntariamente).
 *
 * mode: 'counter'     → chama direto para um guichê (pula a fila)
 *       'queue_front' → volta para o início da fila, respeitando a
 *                        prioridade original da categoria do ticket
 */
const recallTicket = (roomCode, token, { mode = "counter", counter, category, actor } = {}) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");

  const ticket = room.archive.find((t) => t.token === token);
  if (!ticket) throw new Error("Ticket não encontrado no histórico do dia.");

  if (category && typeof category === "string") {
    ticket.category = category;
  }

  if (mode === "counter") {
    ticket.status = "called";
    ticket.isRecall = true;
    ticket.calledAt = Date.now();
    ticket.counter = counter || room.counters[0]?.name || "Guichê Único";
    ticket.servedAt = null;
    ticket.removedAt = null;
    ticket.leftAt = null;
    pushTimeline(ticket, "recalled_to_counter");
    logAction(room, actor, "ticket.recalled_counter", {
      token,
      name: ticket.name,
      counter: ticket.counter,
      category: ticket.category,
    });
    return { mode, ticket };
  }

  if (mode === "queue_front") {
    const archiveIdx = room.archive.indexOf(ticket);
    if (archiveIdx !== -1) {
      room.archive.splice(archiveIdx, 1);
    }

    const earliest = room.queue.length > 0 ? Math.min(...room.queue.map((t) => t.joinedAt)) : Date.now();

    ticket.status = "waiting";
    ticket.isRecall = true;
    ticket.joinedAt = earliest - 1;
    ticket.calledAt = null;
    ticket.servedAt = null;
    ticket.removedAt = null;
    ticket.leftAt = null;
    ticket.counter = null;
    pushTimeline(ticket, "readmitted_to_queue");

    room.queue.push(ticket);
    recalcPositions(room.queue, room.priorityRule);
    logAction(room, actor, "ticket.readmitted_queue", { token, name: ticket.name, category: ticket.category });
    return { mode, ticket };
  }

  throw new Error("Modo de recall inválido. Use 'counter' ou 'queue_front'.");
};

/** Altera o peso de prioridade de um ticket já na fila. */
const changePriority = (roomCode, token, newPriority) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");
  if (![1, 2, 3].includes(newPriority)) throw new Error("Prioridade inválida. Use 1, 2 ou 3.");

  const ticket = room.queue.find((t) => t.token === token);
  if (!ticket) throw new Error("Ticket não encontrado na fila.");

  ticket.priority = newPriority;
  recalcPositions(room.queue, room.priorityRule);
  return room.queue;
};

/** Retorna snapshot atual da fila de espera de uma sala. */
const getQueue = (roomCode) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");
  return room.queue;
};

/** Retorna o arquivo do dia — todos os tickets que já saíram da fila ativa. */
const getArchive = (roomCode) => {
  const room = rooms.get(roomCode?.toString().trim().toUpperCase());
  if (!room) throw new Error("Sala não encontrada.");
  return room.archive;
};

const sanitizePublicTicket = (t) => ({
  id: t.id,
  code: t.code,
  ticketNumber: t.ticketNumber,
  name: t.name,
  category: t.category,
  priority: t.priority,
  tma: t.tma,
  status: t.status,
  counter: t.counter,
  isRecall: !!t.isRecall,
  position: t.position,
  estimatedWait: t.estimatedWait,
  joinedAt: t.joinedAt,
  calledAt: t.calledAt,
});

const sanitizePublicList = (list = []) => list.map(sanitizePublicTicket);

module.exports = {
  joinQueue,
  callNext,
  callSpecific,
  confirmServed,
  removeTicket,
  leaveQueue,
  recallTicket,
  changePriority,
  getQueue,
  getArchive,
  evaluateAutoPriority,
  sanitizePublicTicket,
  sanitizePublicList,
};
