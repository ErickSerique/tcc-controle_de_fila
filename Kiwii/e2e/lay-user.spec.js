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
  joinQueueViaUI,
} from "./helpers/testUtils.js";

test.describe("Suíte 2 — Visão de Usuário Leigo (Usabilidade & Edge Cases)", () => {
  const ts = Date.now();
  let adminUser;
  let org;
  let roomCode;

  test.beforeAll(async ({ browser }) => {
    const cached = readSuiteCache("lay");
    if (cached) {
      const check = await fetch(`${API_BASE}/api/rooms/${cached.roomCode}`).catch(() => null);
      if (check && check.ok) {
        ({ adminUser, org, roomCode } = cached);
        return;
      }
    }

    adminUser = cached?.adminUser || (await provisionConfirmedUser({
      name: "Admin Leigo Test",
      email: `e2e.lay.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    }));
    org = cached?.org || (await provisionOrgWithMembers({
      orgName: `Org Leigo ${ts}`,
      adminUser,
    }));

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginViaAuthScreen(page, adminUser);
    roomCode = await createRoomViaUI(page, {
      roomName: "Sala Testes Leigo",
      counters: ["Guichê B"],
      customFields: [{ label: "Data Nascimento", type: "date", required: true }],
    });
    await ctx.close();

    writeSuiteCache("lay", {
      adminUser,
      org,
      roomCode,
      userIds: [adminUser.id],
      orgIds: [org.id],
    });
  });

  test("USR-01: Erro de login com senha incorreta exibe mensagem amigável em português (não técnica em inglês)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /Entrar \/ Cadastrar/i }).click();
    await page.getByPlaceholder("seu@email.com").fill(adminUser.email);
    await page.getByPlaceholder("Mínimo 6 caracteres").fill("SenhaErrada999!");
    await page.getByRole("button", { name: /Entrar no Sistema/i }).click();

    await page.waitForTimeout(2000);
    await expect(page.getByText(/Invalid login credentials/i)).not.toBeVisible();
    await expect(page.getByText(/incorret|inválid|erro/i)).toBeVisible();
  });

  test("USR-02: F5 no meio do atendimento (Operador sem popup repetido + Cliente mantém senha)", async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext();
    const clientCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const clientPage = await clientCtx.newPage();

    try {
      await loginViaAuthScreen(hostPage, adminUser);
      await hostPage.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await claimCounterInModal(hostPage, "Guichê 1");
      await expect(hostPage.getByText(/Seu Guichê: Guichê 1/i)).toBeVisible();

      // F5 do operador: não deve reabrir modal de escolha de guichê
      await hostPage.reload();
      await expect(hostPage.getByText(/Seu Guichê: Guichê 1/i)).toBeVisible({ timeout: 10_000 });
      await expect(hostPage.getByText("Escolha seu Guichê")).not.toBeVisible();

      // Cliente entra na fila e dá F5
      await joinQueueViaUI(clientPage, {
        roomCode,
        name: "João F5",
        customInputs: [{ placeholder: "DD/MM/AAAA", value: "15/08/1995" }],
      });
      await expect(clientPage.locator("text=/#\\d{3}/").first()).toBeVisible();
      await clientPage.reload();
      await expect(clientPage.locator("text=/#\\d{3}/").first()).toBeVisible({ timeout: 8_000 });
    } finally {
      await hostCtx.close();
      await clientCtx.close();
    }
  });

  test("USR-03: Colar código com espaço inicial (' ab12cd') no check-in não deve perder o 6º caractere", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByText("Entrar em uma Fila").click();
    const input = page.getByPlaceholder("ABC123");

    await input.fill(` ${roomCode.toLowerCase()}`);
    const valueInInput = await input.inputValue();

    expect(valueInInput.trim().length).toBe(6);
  });

  test("USR-04: Datas impossíveis de calendário (31/02/2000) devem ser rejeitadas", async ({ page }) => {
    await page.goto("/");
    await page.getByText("Entrar em uma Fila").click();
    await page.getByPlaceholder("ABC123").fill(roomCode);
    await page.getByRole("button", { name: /Validar Sala/i }).click();

    await page.getByPlaceholder("Nome completo").fill("Teste Data Impossivel");
    await page.getByPlaceholder("DD/MM/AAAA").fill("31/02/2000");
    await page.getByRole("button", { name: /Pegar Minha Senha/i }).click();

    await page.waitForTimeout(1500);
    await expect(page.getByText(/Data inválida/i)).toBeVisible();
  });

  test("USR-05: Nome com apenas pontuação ('!!!') não deve entrar na fila", async ({ page }) => {
    await page.goto("/");
    await page.getByText("Entrar em uma Fila").click();
    await page.getByPlaceholder("ABC123").fill(roomCode);
    await page.getByRole("button", { name: /Validar Sala/i }).click();

    await page.getByPlaceholder("Nome completo").fill("!!!");
    await page.getByPlaceholder("DD/MM/AAAA").fill("10/10/1990");
    await page.getByRole("button", { name: /Pegar Minha Senha/i }).click();

    await page.waitForTimeout(1500);
    const leftScreen = await page.locator("text=/#\\d{3}/").isVisible().catch(() => false);
    expect(leftScreen).toBe(false);
  });

  test("USR-06: Duplo clique rápido em 'Pegar Minha Senha' não gera duas senhas", async ({ page }) => {
    await page.goto("/");
    await page.getByText("Entrar em uma Fila").click();
    await page.getByPlaceholder("ABC123").fill(roomCode);
    await page.getByRole("button", { name: /Validar Sala/i }).click();

    await page.getByPlaceholder("Nome completo").fill("Duplo Clique User");
    await page.getByPlaceholder("DD/MM/AAAA").fill("10/10/1990");

    let joinCalls = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/queue/join") && req.method() === "POST") joinCalls++;
    });

    const btn = page.getByRole("button", { name: /Pegar Minha Senha/i });
    await btn.dblclick();
    await page.waitForTimeout(1500);

    expect(joinCalls).toBe(1);
  });

  test("USR-07: Condição de corrida — sala é trancada enquanto cliente preenche passo 2", async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext();
    const clientCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const clientPage = await clientCtx.newPage();

    try {
      await loginViaAuthScreen(hostPage, adminUser);
      await hostPage.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await claimCounterInModal(hostPage, "Guichê 1");

      await clientPage.goto("/");
      await clientPage.getByText("Entrar em uma Fila").click();
      await clientPage.getByPlaceholder("ABC123").fill(roomCode);
      await clientPage.getByRole("button", { name: /Validar Sala/i }).click();
      await expect(clientPage.getByPlaceholder("Nome completo")).toBeVisible();

      await hostPage.getByRole("button", { name: /Trancar Fila/i }).click();
      await expect(hostPage.getByText(/Destrancar Fila/i)).toBeVisible();

      await clientPage.getByPlaceholder("Nome completo").fill("Atrasado Fila");
      await clientPage.getByPlaceholder("DD/MM/AAAA").fill("10/10/1990");
      await clientPage.getByRole("button", { name: /Pegar Minha Senha/i }).click();

      await expect(clientPage.getByText(/trancada/i)).toBeVisible({ timeout: 8_000 });

      await hostPage.getByRole("button", { name: /Destrancar Fila/i }).click();
    } finally {
      await hostCtx.close();
      await clientCtx.close();
    }
  });

  test("USR-08: Mesmo operador abre 2 abas e fecha a segunda — aba 1 não pode perder o guichê", async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    const tab1 = await ctx.newPage();
    const tab2 = await ctx.newPage();

    try {
      await loginViaAuthScreen(tab1, adminUser);
      await tab1.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await claimCounterInModal(tab1, "Guichê 1");
      await expect(tab1.getByText(/Seu Guichê: Guichê 1/i)).toBeVisible();

      await tab2.goto("/");
      await tab2.getByRole("button", { name: /Entrar como Guichê|Acompanhar/i }).first().click();
      await tab2.waitForTimeout(1000);
      await tab2.close();

      await tab1.waitForTimeout(1000);
      await tab1.getByRole("button", { name: /Adicionar Manualmente/i }).click();
      await tab1.getByPlaceholder(/Nome/i).last().fill("Cliente Duas Abas");
      await tab1.locator("input[placeholder='DD/MM/AAAA']").last().fill("10/10/1990").catch(() => {});
      await tab1.getByRole("button", { name: /Adicionar à Fila|Confirmar/i }).last().click();

      await tab1.getByRole("button", { name: /Chamar Próximo/i }).click();
      await expect(tab1.getByText(/Escolha um guichê|não possui um guichê/i)).not.toBeVisible({ timeout: 3_000 });
    } finally {
      await ctx.close();
    }
  });

  test("USR-09: Botão Voltar do navegador dentro do app não sai da aplicação", async ({ page }) => {
    await page.goto("/");
    await page.getByText("Entrar em uma Fila").click();
    await expect(page.getByPlaceholder("ABC123")).toBeVisible();

    await page.goBack();
    await expect(page.getByText("Entrar em uma Fila")).toBeVisible({ timeout: 5_000 });
  });

  test("USR-11: Responsividade mobile (375x667) sem overflow horizontal", async ({ browser }) => {
    const mobileCtx = await browser.newContext({ viewport: { width: 375, height: 667 } });
    const page = await mobileCtx.newPage();

    try {
      await page.goto("/");
      const overflowLanding = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflowLanding).toBe(false);

      await page.getByText("Entrar em uma Fila").click();
      const overflowCheckin = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflowCheckin).toBe(false);
    } finally {
      await mobileCtx.close();
    }
  });

  test("USR-12: Queda momentânea de rede exibe OfflineBanner mesmo sem recarregar a página", async ({
    context,
    page,
  }) => {
    await loginViaAuthScreen(page, adminUser);
    await context.setOffline(true);
    await expect(page.getByText(/Modo Offline|sem conexão|offline/i)).toBeVisible({ timeout: 8_000 });
    await context.setOffline(false);
  });
});
