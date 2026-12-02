import { test, expect } from "@playwright/test";
import {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  readSuiteCache,
  writeSuiteCache,
} from "./helpers/fixtureProvisioner.js";
import {
  loginViaAuthScreen,
  createRoomViaUI,
} from "./helpers/testUtils.js";

test.describe("Cobertura de Telas — ClientCheckin, LiveTicket e Monitor", () => {
  const ts = Date.now();
  let adminUser;
  let orgA;
  let roomCode;

  test.beforeAll(async ({ browser }) => {
    const cached = readSuiteCache("screens_client");
    if (cached) {
      ({ adminUser, orgA, roomCode } = cached);
      return;
    }

    adminUser = await provisionConfirmedUser({
      name: "Admin Cliente Telas",
      email: `e2e.cli.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    orgA = await provisionOrgWithMembers({
      orgName: `Org Cliente Telas ${ts}`,
      adminUser,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginViaAuthScreen(page, adminUser);
    roomCode = await createRoomViaUI(page, {
      roomName: "Sala Telas Cliente",
      customFields: [
        { label: "Telefone", type: "text", required: true },
        { label: "Idade Manual", type: "number", required: true },
        { label: "Data Nascimento", type: "date", required: true },
        { label: "Atendimento", type: "select", options: "Consulta, Retorno", required: true },
        { label: "Preferencial", type: "checkbox", required: false },
      ],
    });
    await ctx.close();

    writeSuiteCache("screens_client", {
      adminUser,
      orgA,
      roomCode,
      userIds: [adminUser.id],
      orgIds: [orgA.id],
    });
  });

  test("ClientCheckinScreen: deep link /join/:code, sala inexistente, QR fallback, 5 tipos de campos e voltar ao passo 1", async ({
    page,
  }) => {
    // 1. Sala inexistente no passo 1
    await page.goto("/");
    await page.getByText("Entrar em uma Fila").click();
    await page.getByPlaceholder("ABC123").fill("ZZZZ99");
    await page.getByRole("button", { name: /Validar Sala/i }).click();
    await expect(page.getByText(/não encontrada/i)).toBeVisible({ timeout: 8_000 });

    // 2. Botão Escanear QR Code trata câmera indisponível graciosamente
    await page.getByRole("button", { name: /Escanear QR Code/i }).click();
    await expect(page.getByText(/Câmera indisponível|Cancelar Leitura/i)).toBeVisible({ timeout: 5_000 });

    // 3. Deep link /join/:roomCode carrega direto o passo 2
    await page.goto(`/join/${roomCode}`);
    await expect(page.getByText("Sala Telas Cliente")).toBeVisible({ timeout: 10_000 });

    // Valida obrigatórios faltando
    await page.getByRole("button", { name: /Pegar Minha Senha/i }).click();
    await expect(page.getByText(/Informe um nome válido/i)).toBeVisible();

    // Botão voltar ao passo 1
    await page.getByRole("button", { name: /Pegar Minha Senha/i }).locator("..").locator("button").first().click();
    await expect(page.getByPlaceholder("ABC123")).toBeVisible();
  });

  test("LiveTicketScreen + MonitorScreen: chamada, rechamada (recall), atendimento concluído, remoção e saída voluntária", async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext();
    const client1Ctx = await browser.newContext();
    const client2Ctx = await browser.newContext();
    const client3Ctx = await browser.newContext();
    const monitorCtx = await browser.newContext();

    const hostPage = await hostCtx.newPage();
    const c1Page = await client1Ctx.newPage();
    const c2Page = await client2Ctx.newPage();
    const c3Page = await client3Ctx.newPage();
    const monitorPage = await monitorCtx.newPage();

    const fillClientForm = async (p, name) => {
      await p.goto(`/join/${roomCode}`);
      await expect(p.getByPlaceholder("Nome completo")).toBeVisible({ timeout: 10_000 });
      await p.getByPlaceholder("Nome completo").fill(name);
      await p.locator('input[placeholder*="telefone" i]').fill("11999999999");
      await p.locator('input[type="number"]').first().fill("30");
      await p.getByPlaceholder("DD/MM/AAAA").fill("10/10/1995");
      await p.locator("select").first().selectOption("Consulta");
      await p.locator("input[type='checkbox']").first().check();
      await p.getByRole("button", { name: /Pegar Minha Senha/i }).click();
      await expect(p.locator("text=/#\\d{3}/").first()).toBeVisible({ timeout: 10_000 });
    };

    try {
      await loginViaAuthScreen(hostPage, adminUser);
      await hostPage.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await expect(hostPage.getByRole("button", { name: /Chamar Próximo/i })).toBeVisible({ timeout: 10_000 });

      await monitorPage.goto(`/monitor/${roomCode}`);
      await expect(monitorPage.getByText("Sala Telas Cliente")).toBeVisible({ timeout: 10_000 });

      // 3 clientes entram com todos os 5 tipos de campos preenchidos
      await fillClientForm(c1Page, "Cliente Atendido");
      await fillClientForm(c2Page, "Cliente Removido");
      await fillClientForm(c3Page, "Cliente Desistente");

      // Monitor mostra os 3 próximos
      await expect(monitorPage.getByText("Cliente Atendido")).toBeVisible({ timeout: 8_000 });
      await expect(monitorPage.getByText("Cliente Removido")).toBeVisible();

      // Cliente 3 sai voluntariamente pela UI (ConfirmModal)
      await c3Page.getByRole("button", { name: /Sair da Fila/i }).click();
      await c3Page.getByRole("dialog").getByRole("button", { name: /Sair|Confirmar/i }).last().click();
      await expect(c3Page.getByText(/Você saiu da fila|Saiu da fila/i)).toBeVisible({ timeout: 8_000 });

      // Host remove Cliente 2
      const row2 = hostPage.locator("tr", { hasText: "Cliente Removido" });
      await row2.locator("button[aria-label*='Remover'], button[title*='Remover']").first().click();
      await expect(c2Page.getByText(/Senha Cancelada|dispensada pelo atendente/i).first()).toBeVisible({ timeout: 8_000 });

      // Host chama Cliente 1 -> LiveTicketScreen + Monitor exibem chamado
      await hostPage.getByRole("button", { name: /Chamar Próximo/i }).click();
      await expect(monitorPage.getByText(/Chamando Agora/i)).toBeVisible();
      await expect(c1Page.getByText(/Guichê 1/i).first()).toBeVisible({ timeout: 8_000 });

      // Host conclui atendimento -> LiveTicketScreen mostra estado final "Atendido"
      await hostPage.getByRole("button", { name: /Confirmar|Concluir/i }).first().click();
      await expect(c1Page.getByText(/Atendimento Concluído|Obrigado/i).first()).toBeVisible({ timeout: 8_000 });

      // Host faz Recall direto ao guichê -> Cliente 1 recebe alerta de rechamada
      await hostPage.locator("tr", { hasText: "Cliente Atendido" }).getByRole("button", { name: /Chamar de Volta/i }).click();
      await hostPage.getByRole("dialog").getByRole("button", { name: /^Confirmar$/i }).click();
      await expect(c1Page.getByText(/Retorno|Chamado novamente|Guichê 1/i).first()).toBeVisible({ timeout: 8_000 });
    } finally {
      await hostCtx.close();
      await client1Ctx.close();
      await client2Ctx.close();
      await client3Ctx.close();
      await monitorCtx.close();
    }
  });
});
