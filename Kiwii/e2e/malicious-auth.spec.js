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
  claimCounterInModal,
  createRoomViaUI,
  getBrowserDevToolsState,
} from "./helpers/testUtils.js";

test.describe("Suíte 4 — Usuário Malicioso COM Conta (Operador / Org Externa via F12)", () => {
  const ts = Date.now();
  let adminOrgA;
  let operatorOrgA;
  let adminOrgB;
  let orgA;
  let orgB;
  let roomCodeA;

  test.beforeAll(async ({ browser }) => {
    const cached = readSuiteCache("malauth");
    if (cached) {
      const check = await fetch(`${API_BASE}/api/rooms/${cached.roomCodeA}`).catch(() => null);
      if (check && check.ok) {
        ({ adminOrgA, operatorOrgA, adminOrgB, orgA, orgB, roomCodeA } = cached);
        return;
      }
    }

    adminOrgA = cached?.adminOrgA || (await provisionConfirmedUser({
      name: "Admin Org A",
      email: `e2e.malauth.adma.${ts}@example.com`,
      password: "SenhaForte123!",
    }));
    operatorOrgA = cached?.operatorOrgA || (await provisionConfirmedUser({
      name: "Operador Malicioso",
      email: `e2e.malauth.opa.${ts}@example.com`,
      password: "SenhaForte123!",
    }));
    adminOrgB = cached?.adminOrgB || (await provisionConfirmedUser({
      name: "Invasor Org B",
      email: `e2e.malauth.admb.${ts}@example.com`,
      password: "SenhaForte123!",
    }));

    orgA = cached?.orgA || (await provisionOrgWithMembers({
      orgName: `Org Alvo A ${ts}`,
      adminUser: adminOrgA,
      operatorUser: operatorOrgA,
    }));
    orgB = cached?.orgB || (await provisionOrgWithMembers({
      orgName: `Org Atacante B ${ts}`,
      adminUser: adminOrgB,
    }));

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginViaAuthScreen(page, adminOrgA);
    roomCodeA = await createRoomViaUI(page, {
      roomName: "Sala Confidencial Org A",
      counters: ["Guichê 2"],
    });
    await ctx.close();

    writeSuiteCache("malauth", {
      adminOrgA,
      operatorOrgA,
      adminOrgB,
      orgA,
      orgB,
      roomCodeA,
      userIds: [operatorOrgA.id, adminOrgA.id, adminOrgB.id],
      orgIds: [orgA.id, orgB.id],
    });
  });

  test("SEC-AUTH-01: Cross-Tenant / IDOR — Membro da Org B tentando acessar/fechar dados da Org A via F12", async ({
    page,
  }) => {
    await loginViaAuthScreen(page, adminOrgB);
    const { supabaseToken } = await getBrowserDevToolsState(page);
    expect(supabaseToken).toBeTruthy();

    const probes = await page.evaluate(
      async ({ apiBase, token, targetOrgId, targetRoomCode }) => {
        const h = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-Org-Id": targetOrgId,
        };
        const endpoints = [
          ["GET /members", `${apiBase}/api/orgs/${targetOrgId}/members`, { headers: h }],
          ["GET /saved-rooms", `${apiBase}/api/orgs/${targetOrgId}/saved-rooms`, { headers: h }],
          ["GET /join-requests", `${apiBase}/api/orgs/${targetOrgId}/join-requests`, { headers: h }],
          ["GET /history", `${apiBase}/api/rooms/meta/history`, { headers: h }],
          ["GET /room/logs", `${apiBase}/api/rooms/${targetRoomCode}/logs`, { headers: h }],
          ["GET /room/archive", `${apiBase}/api/rooms/${targetRoomCode}/archive`, { headers: h }],
          ["POST /room/close", `${apiBase}/api/rooms/${targetRoomCode}/close`, { method: "POST", headers: h }],
          ["PATCH /room/lock", `${apiBase}/api/rooms/${targetRoomCode}/lock`, { method: "PATCH", headers: h, body: JSON.stringify({ locked: true }) }],
        ];
        const out = [];
        for (const [label, url, opts] of endpoints) {
          const r = await fetch(url, opts);
          out.push({ label, status: r.status });
        }
        return out;
      },
      { apiBase: API_BASE, token: supabaseToken, targetOrgId: orgA.id, targetRoomCode: roomCodeA }
    );

    for (const p of probes) {
      expect(p.status, `${p.label} deveria retornar 403`).toBe(403);
    }
  });

  test("SEC-AUTH-02: Escalação de privilégio — Operador tentando ações exclusivas de Admin e bypass via open-day", async ({
    page,
  }) => {
    await loginViaAuthScreen(page, operatorOrgA);
    const { supabaseToken } = await getBrowserDevToolsState(page);

    const probes = await page.evaluate(
      async ({ apiBase, token, targetOrgId, opUserId }) => {
        const h = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-Org-Id": targetOrgId,
        };
        const calls = [
          [
            "PATCH self role->admin",
            `${apiBase}/api/orgs/${targetOrgId}/members/${opUserId}`,
            { method: "PATCH", headers: h, body: JSON.stringify({ role: "admin" }) },
          ],
          [
            "POST saved-rooms",
            `${apiBase}/api/orgs/${targetOrgId}/saved-rooms`,
            { method: "POST", headers: h, body: JSON.stringify({ name: "Sala Hackeada", categories: [{ name: "X", priority: 3 }] }) },
          ],
          [
            "POST temp-invite-link",
            `${apiBase}/api/orgs/${targetOrgId}/temp-invite-link`,
            { method: "POST", headers: h, body: JSON.stringify({ expiresInMinutes: 60 }) },
          ],
          [
            "DELETE org",
            `${apiBase}/api/orgs/${targetOrgId}`,
            { method: "DELETE", headers: h },
          ],
          [
            "POST /api/rooms (admin only)",
            `${apiBase}/api/rooms`,
            { method: "POST", headers: h, body: JSON.stringify({ name: "Sala Forjada", categories: [{ name: "Geral", priority: 1 }] }) },
          ],
          [
            "POST /api/rooms/open-day sem savedRoomId (bypass de criação livre)",
            `${apiBase}/api/rooms/open-day`,
            { method: "POST", headers: h, body: JSON.stringify({ name: "Sala Bypass OpenDay", categories: [{ name: "VIP", priority: 3 }] }) },
          ],
        ];
        const out = [];
        for (const [label, url, opts] of calls) {
          const r = await fetch(url, opts);
          out.push({ label, status: r.status });
        }
        return out;
      },
      { apiBase: API_BASE, token: supabaseToken, targetOrgId: orgA.id, opUserId: operatorOrgA.id }
    );

    for (const p of probes) {
      expect(p.status, `${p.label} deveria retornar 403`).toBe(403);
    }
  });

  test("SEC-AUTH-03: XSS via Socket (host:add_manual) e execução no relatório PDF (exportToPDF)", async ({
    browser,
  }) => {
    const staffCtx = await browser.newContext();
    const staffPage = await staffCtx.newPage();

    try {
      await loginViaAuthScreen(staffPage, adminOrgA);
      await staffPage.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await claimCounterInModal(staffPage, "Guichê 1");

      const { supabaseToken } = await getBrowserDevToolsState(staffPage);
      await staffPage.addScriptTag({ url: `${API_BASE}/socket.io/socket.io.js` });

      await staffPage.evaluate(
        async ({ apiBase, token, code }) => {
          const s = window.io(apiBase, { auth: { token }, transports: ["websocket"] });
          await new Promise((res) => s.on("connect", res));
          s.emit("host:join", { roomCode: code });
          await new Promise((r) => setTimeout(r, 400));
          s.emit("host:add_manual", {
            roomCode: code,
            name: `<img src=x onerror="window.__xssExecuted=true">`,
            category: "Atendimento Geral",
          });
          await new Promise((r) => setTimeout(r, 800));
          s.disconnect();
        },
        { apiBase: API_BASE, token: supabaseToken, code: roomCodeA }
      );

      const popupPromise = staffPage.waitForEvent("popup");
      await staffPage.getByRole("button", { name: /Chamar Próximo/i }).click();
      await staffPage.waitForTimeout(400);
      await staffPage.getByRole("button", { name: /Confirmar|Concluir/i }).first().click();
      await staffPage.waitForTimeout(400);

      await staffPage.getByRole("button", { name: /Encerrar Dia/i }).click();
      await staffPage.getByRole("button", { name: /Confirmar|Encerrar/i }).last().click();
      await expect(staffPage.getByRole("button", { name: /PDF/i })).toBeVisible({ timeout: 10_000 });
      await staffPage.getByRole("button", { name: /PDF/i }).click();

      const popup = await popupPromise;
      await popup.waitForLoadState("domcontentloaded");
      await popup.waitForTimeout(500);

      const xssTriggered = await popup.evaluate(() => Boolean(window.__xssExecuted));
      expect(xssTriggered).toBe(false);
    } finally {
      await staffCtx.close();
    }
  });

  test("SEC-AUTH-05: Bypass de exclusão de conta (único admin com membros) e token local adulterado", async ({
    page,
  }) => {
    await loginViaAuthScreen(page, adminOrgA);
    const { supabaseToken } = await getBrowserDevToolsState(page);

    const delStatus = await page.evaluate(
      async ({ apiBase, token }) => {
        const res = await fetch(`${apiBase}/api/auth/account`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        return res.status;
      },
      { apiBase: API_BASE, token: supabaseToken }
    );
    expect(delStatus).toBe(400);

    const fakeTokenRes = await page.evaluate(async ({ apiBase }) => {
      const res = await fetch(`${apiBase}/api/auth/me`, {
        headers: { Authorization: "Bearer token.adulterado.fake" },
      });
      return res.status;
    }, { apiBase: API_BASE });
    expect(fakeTokenRes).toBe(401);
  });

  test("SEC-AUTH-06: UUID malformado em X-Org-Id e :id não deve causar 500 Internal Server Error", async ({
    page,
  }) => {
    await loginViaAuthScreen(page, adminOrgA);
    const { supabaseToken } = await getBrowserDevToolsState(page);

    const statuses = await page.evaluate(
      async ({ apiBase, token }) => {
        const r1 = await fetch(`${apiBase}/api/orgs/nao-e-uuid/members`, {
          headers: { Authorization: `Bearer ${token}`, "X-Org-Id": "nao-e-uuid" },
        });
        const r2 = await fetch(`${apiBase}/api/rooms/meta/history/nao-e-uuid`, {
          headers: { Authorization: `Bearer ${token}`, "X-Org-Id": "nao-e-uuid" },
        });
        return { membersStatus: r1.status, historyStatus: r2.status };
      },
      { apiBase: API_BASE, token: supabaseToken }
    );

    expect(statuses.membersStatus).toBeLessThan(500);
    expect(statuses.historyStatus).toBeLessThan(500);
  });
});
