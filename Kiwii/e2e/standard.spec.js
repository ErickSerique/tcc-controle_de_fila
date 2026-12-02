import { test, expect } from "@playwright/test";
import {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  readSuiteCache,
  writeSuiteCache,
  cleanupTestUsers,
} from "./helpers/fixtureProvisioner.js";
import {
  loginViaAuthScreen,
  claimCounterInModal,
  createRoomViaUI,
  joinQueueViaUI,
  getBrowserDevToolsState,
} from "./helpers/testUtils.js";

test.describe("Suíte 1 — Testes Padrões (Funcionais & Tempo Real)", () => {
  const ts = Date.now();
  let adminUser;
  let operatorUser;
  let orgA;
  let createdRoomCode;

  test.beforeAll(async () => {
    const cached = readSuiteCache("std");
    if (cached) {
      ({ adminUser, operatorUser, orgA, createdRoomCode } = cached);
      return;
    }

    adminUser = await provisionConfirmedUser({
      name: "Admin Padrão",
      email: `e2e.std.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    operatorUser = await provisionConfirmedUser({
      name: "Operador Padrão",
      email: `e2e.std.op.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    orgA = await provisionOrgWithMembers({
      orgName: `Clínica E2E ${ts}`,
      adminUser,
      operatorUser,
    });

    writeSuiteCache("std", {
      adminUser,
      operatorUser,
      orgA,
      userIds: [operatorUser.id, adminUser.id],
      orgIds: [orgA.id],
    });
  });

  test("STD-01 & STD-02: Login via tela inicial, sessão offline e edição de perfil", async ({ page }) => {
    await loginViaAuthScreen(page, adminUser);
    await expect(page.getByText(orgA.name).first()).toBeVisible();

    const devState = await getBrowserDevToolsState(page);
    expect(devState.localSession).toBeTruthy();

    // Abre Menu do Usuário -> Meu Perfil (ProfileModal)
    await page.getByText("Admin Padrão").first().click();
    await page.getByRole("button", { name: /Meu Perfil/i }).click();
    await expect(page.getByText(/Nome de Exibição|Perfil/i).first()).toBeVisible();

    const nameInput = page.locator("input[value='Admin Padrão']").first();
    await nameInput.fill("Admin Atualizado");
    await page.getByRole("button", { name: /Salvar Nome/i }).click();
    await expect(page.getByText(/atualizado|salvo/i).first()).toBeVisible({ timeout: 8_000 });
  });

  test("STD-03: Convite temporário e fila de aprovação em MembersScreen", async ({ browser }) => {
    const newMember = await provisionConfirmedUser({
      name: "Candidato Convite",
      email: `e2e.std.cand.${ts}@example.com`,
      password: "SenhaForte123!",
    });

    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    const candCtx = await browser.newContext();
    const candPage = await candCtx.newPage();

    try {
      await loginViaAuthScreen(adminPage, adminUser);
      await adminPage.getByText("Membros da Equipe").click();
      await adminPage.getByRole("button", { name: /Gerar Link de Convite Temporário/i }).click();

      const linkInput = adminPage.locator("input[value*='/invite/']").first();
      await expect(linkInput).toBeVisible({ timeout: 8_000 });
      const inviteUrl = await linkInput.inputValue();
      const invitePath = new URL(inviteUrl.trim()).pathname;

      await loginViaAuthScreen(candPage, newMember);
      await candPage.goto(invitePath);
      await expect(candPage.getByText(orgA.name).first()).toBeVisible({ timeout: 10_000 });
      await candPage.getByRole("button", { name: /Solicitar Entrada/i }).click();
      await expect(candPage.getByText(/Solicitação enviada|Aguardando aprovação/i).first()).toBeVisible({
        timeout: 8_000,
      });

      // Admin aprova na MembersScreen
      await adminPage.reload();
      await adminPage.getByText("Membros da Equipe").click();
      await expect(adminPage.getByText("Candidato Convite")).toBeVisible({ timeout: 10_000 });
      await adminPage.getByRole("button", { name: /Aprovar como Operador|Operador/i }).first().click();
      await expect(adminPage.getByText(/aprovado/i).first()).toBeVisible({ timeout: 8_000 });
    } finally {
      await adminCtx.close();
      await candCtx.close();
      await cleanupTestUsers([newMember.id]);
    }
  });

  test("STD-04 a STD-09: Sala permanente, multi-guichê em tempo real, prioridade por idade, recall, encerramento e histórico", async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ acceptDownloads: true });
    const opCtx = await browser.newContext();
    const client1Ctx = await browser.newContext();
    const client2Ctx = await browser.newContext();
    const monitorCtx = await browser.newContext();

    const adminPage = await adminCtx.newPage();
    const opPage = await opCtx.newPage();
    const client1Page = await client1Ctx.newPage();
    const client2Page = await client2Ctx.newPage();
    const monitorPage = await monitorCtx.newPage();

    try {
      await loginViaAuthScreen(adminPage, adminUser);
      createdRoomCode = await createRoomViaUI(adminPage, {
        roomName: "Atendimento Completo E2E",
        counters: ["Guichê 2"],
        savePermanent: true,
        customFields: [
          {
            label: "Data de Nascimento",
            type: "date",
            required: true,
            rule: { value: 60 },
          },
        ],
      });

      await claimCounterInModal(adminPage, "Guichê 1");

      await loginViaAuthScreen(opPage, operatorUser);
      await expect(opPage.getByText(createdRoomCode)).toBeVisible({ timeout: 10_000 });
      await opPage.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await claimCounterInModal(opPage, "Guichê 2");

      await monitorPage.goto(`/monitor/${createdRoomCode}`);
      await expect(monitorPage.getByText("Atendimento Completo E2E")).toBeVisible({ timeout: 10_000 });

      await joinQueueViaUI(client1Page, {
        roomCode: createdRoomCode,
        name: "Carlos Jovem",
        customInputs: [{ placeholder: "DD/MM/AAAA", value: "10/05/1998" }],
      });
      await expect(client1Page.getByText("#001")).toBeVisible();

      await joinQueueViaUI(client2Page, {
        roomCode: createdRoomCode,
        name: "Maria Idosa",
        customInputs: [{ placeholder: "DD/MM/AAAA", value: "01/01/1950" }],
      });
      await expect(client2Page.getByText("#002")).toBeVisible();

      await expect(monitorPage.getByText("Maria Idosa")).toBeVisible({ timeout: 8_000 });

      await adminPage.getByRole("button", { name: /Chamar Próximo/i }).click();
      await expect(monitorPage.getByText(/Chamando Agora/i)).toBeVisible();
      await expect(client2Page.getByText(/Guichê 1/i).first()).toBeVisible({ timeout: 8_000 });

      await opPage.getByRole("button", { name: /Chamar Próximo/i }).click();
      await expect(client1Page.getByText(/Guichê 2/i).first()).toBeVisible({ timeout: 8_000 });

      const confirmButtons = adminPage.getByRole("button", { name: /Confirmar|Concluir/i });
      while ((await confirmButtons.count()) > 0) {
        await confirmButtons.first().click();
        await adminPage.waitForTimeout(300);
      }

      await adminPage.getByRole("button", { name: /Trancar Fila/i }).click();
      await expect(adminPage.getByText(/Fila trancada/i).first()).toBeVisible();

      await adminPage.getByRole("button", { name: /Encerrar Dia/i }).click();
      await adminPage.getByRole("button", { name: /Confirmar|Encerrar/i }).last().click();
      await expect(adminPage.getByText(/Sessão Encerrada|Relatório/i).first()).toBeVisible({ timeout: 10_000 });
      await adminPage.getByRole("button", { name: /Concluir e Voltar ao Início/i }).click();

      await expect(adminPage.getByText("Salas Cadastradas (Iniciar Dia)")).toBeVisible({ timeout: 8_000 });
      await expect(adminPage.getByText("Atendimento Completo E2E")).toBeVisible();

      await adminPage.getByText("Dashboard & Histórico de Sessões").click();
      await expect(adminPage.getByText("Atendimento Completo E2E")).toBeVisible({ timeout: 10_000 });

      const csvDownloadPromise = adminPage.waitForEvent("download");
      await adminPage.getByRole("button", { name: /CSV/i }).first().click();
      const csvDownload = await csvDownloadPromise;
      expect(csvDownload.suggestedFilename()).toContain(".csv");
    } finally {
      await adminCtx.close();
      await opCtx.close();
      await client1Ctx.close();
      await client2Ctx.close();
      await monitorCtx.close();
    }
  });
});
