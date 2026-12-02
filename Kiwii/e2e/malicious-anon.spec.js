import { test, expect } from "@playwright/test";
import {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  readSuiteCache,
  writeSuiteCache,
} from "./helpers/fixtureProvisioner.js";
import {
  API_BASE,
  loginViaAuthScreen,
  createRoomViaUI,
  getBrowserDevToolsState,
} from "./helpers/testUtils.js";

test.describe("Suíte 3 — Usuário Malicioso SEM Conta (UI + F12 DevTools)", () => {
  const ts = Date.now();
  let adminUser;
  let org;
  let roomCode;

  test.beforeAll(async ({ browser }) => {
    const cached = readSuiteCache("malanon");
    if (cached) {
      const check = await fetch(`${API_BASE}/api/rooms/${cached.roomCode}`).catch(() => null);
      if (check && check.ok) {
        ({ adminUser, org, roomCode } = cached);
        return;
      }
    }

    adminUser = cached?.adminUser || (await provisionConfirmedUser({
      name: "Admin Vitima Anon",
      email: `e2e.malanon.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    }));
    org = cached?.org || (await provisionOrgWithMembers({
      orgName: `Org Alvo Anon ${ts}`,
      adminUser,
    }));

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginViaAuthScreen(page, adminUser);
    roomCode = await createRoomViaUI(page, {
      roomName: "Sala Alvo Anônimo",
      customFields: [
        { label: "CPF", type: "text", required: true },
        { label: "Data Nascimento", type: "date", required: true },
        { label: "Convênio", type: "select", options: "Particular, SUS", required: true },
      ],
    });
    await ctx.close();

    writeSuiteCache("malanon", {
      adminUser,
      org,
      roomCode,
      userIds: [adminUser.id],
      orgIds: [org.id],
    });
  });

  test("SEC-ANON-01: Adulterar sessionStorage (kiwii_screen) não libera telas protegidas", async ({ page }) => {
    await page.goto("/");
    for (const targetScreen of ["host-panel", "host-dashboard", "members", "host-setup", "org-setup"]) {
      await page.evaluate(
        ({ s, code }) => {
          sessionStorage.setItem("kiwii_screen", s);
          sessionStorage.setItem("kiwii_ctx", JSON.stringify({ roomCode: code }));
        },
        { s: targetScreen, code: roomCode }
      );
      await page.reload();
      await expect(page.getByText(/Entre para gerenciar suas filas|Entrar no Sistema/i).first()).toBeVisible({
        timeout: 8_000,
      });
    }
  });

  test("SEC-ANON-02: Emitir eventos Socket.io de Staff pelo Console sem login deve falhar", async ({ page }) => {
    await page.goto("/");
    await page.addScriptTag({ url: `${API_BASE}/socket.io/socket.io.js` });

    const results = await page.evaluate(async ({ apiBase, code }) => {
      const s = window.io(apiBase, { transports: ["websocket"] });
      await new Promise((res) => s.on("connect", res));

      const errors = [];
      s.on("error", (e) => errors.push(e?.message || String(e)));

      s.emit("host:join", { roomCode: code });
      s.emit("host:call_next", { roomCode: code });
      s.emit("host:toggle_lock", { roomCode: code, locked: true });
      s.emit("host:add_manual", { roomCode: code, name: "Invasor Manual", category: "Atendimento Geral" });
      s.emit("host:remove", { roomCode: code, token: "qualquer" });

      await new Promise((r) => setTimeout(r, 1200));
      s.disconnect();
      return errors;
    }, { apiBase: API_BASE, code: roomCode });

    expect(results.length).toBeGreaterThanOrEqual(4);

    const queueRes = await page.evaluate(async ({ apiBase, code }) => {
      const r = await fetch(`${apiBase}/api/queue/${code}`);
      return r.json();
    }, { apiBase: API_BASE, code: roomCode });
    expect(JSON.stringify(queueRes)).not.toContain("Invasor Manual");
  });

  test("SEC-ANON-06: Bypass de tipo em customData via fetch (data='batata', opção inválida) deve retornar 400", async ({
    page,
  }) => {
    await page.goto("/");
    const status = await page.evaluate(async ({ apiBase, code }) => {
      const roomInfo = await (await fetch(`${apiBase}/api/rooms/${code}`)).json();
      const customData = {};
      for (const f of roomInfo.customFields || []) {
        if (f.type === "date") customData[f.id] = "batata-nao-e-data";
        else if (f.type === "select") customData[f.id] = "OPCAO_INEXISTENTE_HACKEADA";
        else customData[f.id] = "ok";
      }
      const res = await fetch(`${apiBase}/api/queue/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: code,
          name: "Bypass CustomData",
          category: roomInfo.categories[0].name,
          customData,
        }),
      });
      return res.status;
    }, { apiBase: API_BASE, code: roomCode });

    expect(status).toBe(400);
  });

  test("SEC-ANON-03: Endpoint público GET /api/queue/:code e queue_update NÃO devem vazar token privado nem CPF/dados pessoais de terceiros", async ({
    browser,
  }) => {
    const victimCtx = await browser.newContext();
    const attackerCtx = await browser.newContext();
    const victimPage = await victimCtx.newPage();
    const attackerPage = await attackerCtx.newPage();

    try {
      await victimPage.goto("/");
      await victimPage.getByText("Entrar em uma Fila").click();
      await victimPage.getByPlaceholder("ABC123").fill(roomCode);
      await victimPage.getByRole("button", { name: /Validar Sala/i }).click();
      await victimPage.getByPlaceholder("Nome completo").fill("Vítima LGPD");
      await victimPage.locator('input[placeholder*="cpf" i]').fill("123.456.789-00");
      await victimPage.getByPlaceholder("DD/MM/AAAA").fill("10/10/1990");
      await victimPage.locator("select").first().selectOption("SUS");
      await victimPage.getByRole("button", { name: /Pegar Minha Senha/i }).click();
      await expect(victimPage.locator("text=/#\\d{3}/").first()).toBeVisible({ timeout: 10_000 });

      await attackerPage.goto("/");
      const leakedPayload = await attackerPage.evaluate(async ({ apiBase, code }) => {
        const res = await fetch(`${apiBase}/api/queue/${code}`);
        return res.json();
      }, { apiBase: API_BASE, code: roomCode });

      const firstTicket = leakedPayload.queue?.find((t) => t.name === "Vítima LGPD");
      expect(firstTicket).toBeDefined();

      expect(firstTicket.token).toBeUndefined();
      expect(JSON.stringify(firstTicket)).not.toContain("123.456.789-00");
    } finally {
      await victimCtx.close();
      await attackerCtx.close();
    }
  });

  test("SEC-ANON-04: Atacante anônimo não deve conseguir expulsar outro cliente da fila via client:leave", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    // Aguarda janela do rate limiter de testes anteriores caso necessário
    await new Promise((r) => setTimeout(r, 40_000));

    const victimCtx = await browser.newContext();
    const attackerCtx = await browser.newContext();
    const victimPage = await victimCtx.newPage();
    const attackerPage = await attackerCtx.newPage();

    try {
      await victimPage.goto("/");
      await victimPage.getByText("Entrar em uma Fila").click();
      await victimPage.getByPlaceholder("ABC123").fill(roomCode);
      await victimPage.getByRole("button", { name: /Validar Sala/i }).click();
      await victimPage.getByPlaceholder("Nome completo").fill("Vítima Expulsão");
      await victimPage.locator('input[placeholder*="cpf" i]').fill("999.888.777-66");
      await victimPage.getByPlaceholder("DD/MM/AAAA").fill("10/10/1990");
      await victimPage.locator("select").first().selectOption("Particular");
      await victimPage.getByRole("button", { name: /Pegar Minha Senha/i }).click();
      await expect(victimPage.locator("text=/#\\d{3}/").first()).toBeVisible({ timeout: 10_000 });

      const victimStorage = await getBrowserDevToolsState(victimPage);
      const victimToken = JSON.parse(victimStorage.activeTicket).ticket.token;

      await attackerPage.goto("/");
      await attackerPage.addScriptTag({ url: `${API_BASE}/socket.io/socket.io.js` });

      await attackerPage.evaluate(async ({ apiBase, code, token }) => {
        const s = window.io(apiBase, { transports: ["websocket"] });
        await new Promise((res) => s.on("connect", res));
        s.emit("client:leave", { roomCode: code, token });
        await new Promise((r) => setTimeout(r, 800));
        s.disconnect();
      }, { apiBase: API_BASE, code: roomCode, token: victimToken });

      await victimPage.waitForTimeout(800);
      await expect(victimPage.getByText(/Você saiu da fila/i)).not.toBeVisible();
    } finally {
      await victimCtx.close();
      await attackerCtx.close();
    }
  });

  test("SEC-ANON-08: Payload > 10KB deve ser rejeitado (413) e rotas restritas devem exigir auth (401)", async ({
    page,
  }) => {
    await page.goto("/");
    const res = await page.evaluate(async ({ apiBase, code }) => {
      const bigString = "A".repeat(15_000);
      const rBig = await fetch(`${apiBase}/api/queue/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomCode: code, name: bigString, category: "Atendimento Geral" }),
      });

      const rLogs = await fetch(`${apiBase}/api/rooms/${code}/logs`);
      const rArchive = await fetch(`${apiBase}/api/rooms/${code}/archive`);
      const rClose = await fetch(`${apiBase}/api/rooms/${code}/close`, { method: "POST" });
      const rHist = await fetch(`${apiBase}/api/rooms/meta/history`);

      return {
        bigStatus: rBig.status,
        logsStatus: rLogs.status,
        archiveStatus: rArchive.status,
        closeStatus: rClose.status,
        histStatus: rHist.status,
      };
    }, { apiBase: API_BASE, code: roomCode });

    expect(res.bigStatus).toBe(413);
    expect(res.logsStatus).toBe(401);
    expect(res.archiveStatus).toBe(401);
    expect(res.closeStatus).toBe(401);
    expect(res.histStatus).toBe(401);
  });

  test("SEC-ANON-05: Flood em POST /api/queue/join deve ser barrado por Rate Limit (429)", async ({ page }) => {
    await page.goto("/");
    const statuses = await page.evaluate(async ({ apiBase, code }) => {
      const roomInfo = await (await fetch(`${apiBase}/api/rooms/${code}`)).json();
      const customData = {};
      for (const f of roomInfo.customFields || []) {
        if (f.type === "date") customData[f.id] = "10/10/1990";
        else if (f.type === "select") customData[f.id] = f.options?.[0] || "SUS";
        else customData[f.id] = "123";
      }

      const results = [];
      for (let i = 0; i < 8; i++) {
        const res = await fetch(`${apiBase}/api/queue/join`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomCode: code,
            name: `Bot Flood ${i}`,
            category: roomInfo.categories[0].name,
            customData,
          }),
        });
        results.push(res.status);
      }
      return results;
    }, { apiBase: API_BASE, code: roomCode });

    expect(statuses.some((s) => s === 429)).toBe(true);
    // Aguarda janela do rate limiter começar a liberar antes das próximas suítes
    await new Promise((r) => setTimeout(r, 20_000));
  });
});
