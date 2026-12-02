/**
 * scripts/stress-test.js
 *
 * Teste de estresse controlado local para o Kiwii:
 * - Mantém os rate limiters reais ativos (rateLimiter, createLimiter, joinQueueLimiter).
 * - ZERO contato de e-mail com o Supabase (provisiona usuário confirmado via Admin API + JWT local).
 * - Testa múltiplas conexões simultâneas no Socket.IO (clientes, monitores e múltiplos guichês),
 *   rajada de broadcasts em tempo real, isolamento de dados públicos, concorrência entre guichês,
 *   rajada de leituras GET e reconexão em massa (thundering herd).
 *
 * Execução: npm run test:stress
 */
const { spawn } = require("child_process");
const path = require("path");
const { io } = require("socket.io-client");

const {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  cleanupTestUsers,
  closeDbPool,
} = require("../e2e/helpers/fixtureProvisioner");
const { issueLocalSession } = require("../server/middleware/auth");

const PORT = parseInt(process.env.STRESS_PORT || "3099", 10);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CLIENT_SOCKET_COUNT = parseInt(process.env.STRESS_CLIENTS || "100", 10);
const MONITOR_SOCKET_COUNT = parseInt(process.env.STRESS_MONITORS || "10", 10);
const STAFF_COUNTER_COUNT = 3;
const MANUAL_TICKETS_COUNT = parseInt(process.env.STRESS_TICKETS || "45", 10);
const GET_BURST_COUNT = parseInt(process.env.STRESS_GET_BURST || "150", 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

function summarizeLatencies(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    avgMs: sorted.length ? Number((sum / sorted.length).toFixed(2)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
  };
}

async function waitForServerReady(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // servidor ainda subindo
    }
    await sleep(250);
  }
  throw new Error(`Servidor não respondeu em ${url}/health dentro de ${timeoutMs}ms`);
}

function connectSocket(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const socket = io(url, {
      transports: ["websocket"],
      reconnection: false,
      timeout: 10000,
      ...opts,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("Timeout ao conectar Socket.IO"));
    }, 12000);

    socket.once("connect", () => {
      clearTimeout(timer);
      resolve({ socket, latencyMs: performance.now() - started });
    });

    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function run() {
  const ts = Date.now();
  console.log(`\n=== Kiwii — Teste de Estresse Controlado (porta ${PORT}) ===`);
  console.log(
    `Configuração: ${CLIENT_SOCKET_COUNT} clientes + ${MONITOR_SOCKET_COUNT} monitores + ${STAFF_COUNTER_COUNT} guichês | ${MANUAL_TICKETS_COUNT} senhas via Socket.IO | ${GET_BURST_COUNT} GETs concorrentes\n`
  );

  // Sobe uma instância local dedicada mantendo os rate limiters reais ativos
  const serverProc = spawn(process.execPath, [path.resolve(__dirname, "../server/index.js")], {
    cwd: path.resolve(__dirname, "../server"),
    env: { ...process.env, PORT: String(PORT), NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let serverLogs = "";
  serverProc.stdout.on("data", (d) => {
    serverLogs += d.toString();
  });
  serverProc.stderr.on("data", (d) => {
    serverLogs += d.toString();
  });

  const adminUsers = [];
  let orgId = null;
  let roomCode = null;
  let adminToken = null;
  const allSockets = [];

  try {
    await waitForServerReady(BASE_URL);
    console.log("[0/5] Servidor local pronto com rate limiters reais ativos.");

    // Provisionamento sem envio de e-mail (email_confirm: true + JWT local)
    const adminUser = await provisionConfirmedUser({
      name: "Admin Estresse",
      email: `e2e.stress.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    adminUsers.push(adminUser.id);

    const org = await provisionOrgWithMembers({
      orgName: `Org Estresse ${ts}`,
      adminUser,
    });
    orgId = org.id;
    adminToken = issueLocalSession(adminUser.id, adminUser.email);

    // Abre 1 sala com 3 guichês (consome apenas 1 de 10/hora do createLimiter)
    const openRes = await fetch(`${BASE_URL}/api/rooms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "X-Org-Id": orgId,
      },
      body: JSON.stringify({
        name: "Sala Teste de Estresse",
        categories: [
          { name: "Geral", priority: 1, tma: 5 },
          { name: "Prioridade", priority: 3, tma: 5 },
        ],
        counters: [
          { id: "g1", name: "Guichê 1" },
          { id: "g2", name: "Guichê 2" },
          { id: "g3", name: "Guichê 3" },
        ],
        customFields: [{ id: "cpf", label: "CPF", type: "text", required: false }],
      }),
    });

    if (!openRes.ok) {
      throw new Error(`Falha ao abrir sala (${openRes.status}): ${await openRes.text()}`);
    }
    const openData = await openRes.json();
    roomCode = openData.code;
    console.log(`[0/5] Sala #${roomCode} aberta com 3 guichês.\n`);

    // ── CENÁRIO 1: Rate Limiter real em POST /api/queue/join (máx. 5/min) ──
    const burstJoinResults = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        fetch(`${BASE_URL}/api/queue/join`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomCode,
            name: `Cliente HTTP ${i + 1}`,
            category: "Geral",
            customData: { cpf: `000.000.000-0${i % 10}` },
          }),
        }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }))
      )
    );

    const join201 = burstJoinResults.filter((r) => r.status === 201);
    const join429 = burstJoinResults.filter((r) => r.status === 429);
    const joinOther = burstJoinResults.filter((r) => r.status !== 201 && r.status !== 429);

    console.log(
      `[1/5] Rate Limiter Real (POST /api/queue/join — 12 reqs simultâneas mesmo IP): ` +
        `201=${join201.length}, 429=${join429.length}, outros=${joinOther.length}`
    );
    if (join201.length !== 5 || join429.length !== 7 || joinOther.length !== 0) {
      throw new Error(
        `Esperado 5x 201 e 7x 429 no joinQueueLimiter; obtido 201=${join201.length}, 429=${join429.length}, outros=${joinOther.length}`
      );
    }

    // ── CENÁRIO 2: Múltiplas conexões simultâneas no Socket.IO ──
    const staffPromises = Array.from({ length: STAFF_COUNTER_COUNT }, (_, i) =>
      connectSocket(BASE_URL, { auth: { token: adminToken } }).then(async ({ socket, latencyMs }) => {
        allSockets.push(socket);
        await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error(`Timeout host:join guichê ${i + 1}`)), 8000);
          socket.once("you_are", () => {
            clearTimeout(t);
            res();
          });
          socket.once("error", (err) => {
            clearTimeout(t);
            rej(new Error(err?.message || "Erro host:join"));
          });
          socket.emit("host:join", { roomCode, preferredCounterId: `g${i + 1}` });
        });
        return { socket, latencyMs };
      })
    );

    const monitorPromises = Array.from({ length: MONITOR_SOCKET_COUNT }, () =>
      connectSocket(BASE_URL).then(({ socket, latencyMs }) => {
        allSockets.push(socket);
        socket.emit("monitor:join", { roomCode });
        return { socket, latencyMs };
      })
    );

    const clientPromises = Array.from({ length: CLIENT_SOCKET_COUNT }, (_, i) =>
      connectSocket(BASE_URL).then(({ socket, latencyMs }) => {
        allSockets.push(socket);
        const ticketToken = join201[i % join201.length]?.body?.ticket?.token || `anon-${i}`;
        socket.emit("client:join", { roomCode, token: ticketToken });
        return { socket, latencyMs };
      })
    );

    const [staffConns, monitorConns, clientConns] = await Promise.all([
      Promise.all(staffPromises),
      Promise.all(monitorPromises),
      Promise.all(clientPromises),
    ]);
    await sleep(100);

    const allConnLatencies = [
      ...staffConns.map((c) => c.latencyMs),
      ...monitorConns.map((c) => c.latencyMs),
      ...clientConns.map((c) => c.latencyMs),
    ];
    console.log(
      `[2/5] Conexões simultâneas Socket.IO (${allSockets.length} sockets):`,
      summarizeLatencies(allConnLatencies)
    );

    // ── CENÁRIO 3: Broadcasts em massa + isolamento público + concorrência entre 3 guichês ──
    let publicUpdatesReceived = 0;
    let leakedCustomDataCount = 0;
    let staffUpdatesReceived = 0;
    const calledTokens = [];
    const duplicateCalledTokens = [];
    const calledSet = new Set();

    const publicSockets = [...monitorConns.map((c) => c.socket), ...clientConns.map((c) => c.socket)];
    for (const s of publicSockets) {
      s.on("queue_update", (payload) => {
        publicUpdatesReceived += 1;
        for (const t of payload?.queue || []) {
          if (t.customData !== undefined) leakedCustomDataCount += 1;
        }
      });
    }

    staffConns[0].socket.on("queue_update", () => {
      staffUpdatesReceived += 1;
    });

    // Um observador no canal :staff registra cada ticket_called emitido pelo servidor
    staffConns[0].socket.on("ticket_called", (payload) => {
      if (!payload?.token) return;
      calledTokens.push(payload.token);
      if (calledSet.has(payload.token)) duplicateCalledTokens.push(payload.token);
      calledSet.add(payload.token);
    });

    // Popula fila via host:add_manual para testar enxurrada de broadcasts nos 113 sockets
    const addedTickets = [];
    const addStart = performance.now();
    await new Promise((resolve, reject) => {
      let ackCount = 0;
      const hostSocket = staffConns[0].socket;
      const timer = setTimeout(() => reject(new Error("Timeout ao adicionar tickets manuais")), 15000);
      const onAdded = ({ ticket }) => {
        addedTickets.push(ticket);
        ackCount += 1;
        if (ackCount >= MANUAL_TICKETS_COUNT) {
          clearTimeout(timer);
          hostSocket.off("manual_added", onAdded);
          resolve();
        }
      };
      hostSocket.on("manual_added", onAdded);
      for (let i = 0; i < MANUAL_TICKETS_COUNT; i++) {
        hostSocket.emit("host:add_manual", {
          roomCode,
          name: `Paciente Carga ${i + 1}`,
          category: i % 4 === 0 ? "Prioridade" : "Geral",
          customData: { cpf: `999.888.777-${String(i).padStart(2, "0")}` },
        });
      }
    });
    const addDurationMs = Number((performance.now() - addStart).toFixed(2));

    // Os 3 guichês chamam e concluem toda a fila concorrentemente
    const totalExpectedTickets = join201.length + MANUAL_TICKETS_COUNT;
    const callStart = performance.now();
    let rounds = 0;
    while (calledSet.size < totalExpectedTickets && rounds < totalExpectedTickets + 15) {
      rounds += 1;
      const batchPromises = staffConns.map(
        ({ socket }, idx) =>
          new Promise((res) => {
            const myCounterName = `Guichê ${idx + 1}`;
            const onCalled = (payload) => {
              if (payload?.counter !== myCounterName) return;
              socket.off("ticket_called", onCalled);
              socket.off("queue_empty", onEmpty);
              socket.emit("host:confirm_served", { roomCode, token: payload.token });
              res(payload.token);
            };
            const onEmpty = () => {
              socket.off("ticket_called", onCalled);
              socket.off("queue_empty", onEmpty);
              res(null);
            };
            socket.on("ticket_called", onCalled);
            socket.once("queue_empty", onEmpty);
            socket.emit("host:call_next", { roomCode });
          })
      );
      const resBatch = await Promise.all(batchPromises);
      if (resBatch.every((x) => x === null)) break;
    }
    const callDurationMs = Number((performance.now() - callStart).toFixed(2));
    await sleep(300);

    console.log(
      `[3/5] Broadcast & Concorrência (3 guichês x ${totalExpectedTickets} senhas): ` +
        `inserção=${addDurationMs}ms, atendimento=${callDurationMs}ms, ` +
        `chamadasÚnicas=${calledSet.size}/${totalExpectedTickets}, duplicadas=${duplicateCalledTokens.length}, ` +
        `updatesPúblicos=${publicUpdatesReceived}, updatesStaff=${staffUpdatesReceived}, vazamentos=${leakedCustomDataCount}`
    );

    if (leakedCustomDataCount > 0) {
      throw new Error(`Vazamento de customData detectado em ${leakedCustomDataCount} pacotes públicos!`);
    }
    if (duplicateCalledTokens.length > 0) {
      throw new Error(`Condição de corrida: ${duplicateCalledTokens.length} senhas chamadas em duplicidade!`);
    }
    if (calledSet.size !== totalExpectedTickets) {
      throw new Error(`Nem todas as senhas foram atendidas: ${calledSet.size}/${totalExpectedTickets}`);
    }

    // ── CENÁRIO 4: Rajada de leituras GET concorrentes ──
    const getLatencies = [];
    let getErrors = 0;
    const getStart = performance.now();
    await Promise.all(
      Array.from({ length: GET_BURST_COUNT }, async (_, i) => {
        const t0 = performance.now();
        const endpoint = i % 2 === 0 ? `/api/queue/${roomCode}` : `/api/rooms/${roomCode}`;
        const res = await fetch(`${BASE_URL}${endpoint}`);
        getLatencies.push(performance.now() - t0);
        if (!res.ok) getErrors += 1;
      })
    );
    const getTotalMs = Number((performance.now() - getStart).toFixed(2));
    console.log(
      `[4/5] Rajada de ${GET_BURST_COUNT} GETs concorrentes (total=${getTotalMs}ms, erros=${getErrors}):`,
      summarizeLatencies(getLatencies)
    );
    if (getErrors > 0) {
      throw new Error(`${getErrors} requisições GET falharam durante a rajada!`);
    }

    // ── CENÁRIO 5: Reconexão em massa (Thundering Herd) no Socket.IO ──
    for (const c of clientConns) c.socket.disconnect();
    await sleep(150);

    const reconnectStart = performance.now();
    const reconnected = await Promise.all(
      clientConns.map((_, i) =>
        connectSocket(BASE_URL).then(({ socket, latencyMs }) => {
          allSockets.push(socket);
          const ticketToken = join201[i % join201.length]?.body?.ticket?.token || `anon-${i}`;
          socket.emit("client:join", { roomCode, token: ticketToken });
          return latencyMs;
        })
      )
    );
    const reconnectTotalMs = Number((performance.now() - reconnectStart).toFixed(2));
    console.log(
      `[5/5] Thundering Herd — Reconexão simultânea de ${CLIENT_SOCKET_COUNT} clientes (total=${reconnectTotalMs}ms):`,
      summarizeLatencies(reconnected)
    );

    // Encerra o dia na sala para limpar memória e validar consistência final
    const closeRes = await fetch(`${BASE_URL}/api/rooms/${roomCode}/close`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "X-Org-Id": orgId,
      },
    });
    if (!closeRes.ok) {
      throw new Error(`Falha ao encerrar sala (${closeRes.status}): ${await closeRes.text()}`);
    }

    console.log("\n✅ TODOS OS CENÁRIOS DE ESTRESSE PASSARAM COM SUCESSO!\n");
  } catch (err) {
    if (serverLogs) {
      console.error("--- Logs do servidor ---\n", serverLogs);
    }
    throw err;
  } finally {
    for (const s of allSockets) {
      try {
        s.disconnect();
      } catch {}
    }
    if (serverProc && !serverProc.killed) {
      serverProc.kill("SIGTERM");
    }
    await cleanupTestUsers(adminUsers, orgId ? [orgId] : []);
    await closeDbPool();
  }
}

run().catch((err) => {
  console.error("\n❌ Falha no teste de estresse:", err);
  process.exitCode = 1;
});
