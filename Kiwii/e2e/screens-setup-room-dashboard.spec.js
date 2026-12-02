import { test, expect } from "@playwright/test";
import {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  readSuiteCache,
  writeSuiteCache,
} from "./helpers/fixtureProvisioner.js";
import {
  loginViaAuthScreen,
  claimCounterInModal,
  joinQueueViaUI,
} from "./helpers/testUtils.js";

test.describe("Cobertura de Telas — HostSetup, QueueManagement, Modais e HostDashboard", () => {
  const ts = Date.now();
  let adminUser;
  let operatorUser;
  let orgA;

  test.beforeAll(async () => {
    const cached = readSuiteCache("screens_host");
    if (cached) {
      ({ adminUser, operatorUser, orgA } = cached);
      return;
    }

    adminUser = await provisionConfirmedUser({
      name: "Admin Host Completo",
      email: `e2e.host.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    operatorUser = await provisionConfirmedUser({
      name: "Operador Host Completo",
      email: `e2e.host.op.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    orgA = await provisionOrgWithMembers({
      orgName: `Org Host Completo ${ts}`,
      adminUser,
      operatorUser,
    });

    writeSuiteCache("screens_host", {
      adminUser,
      operatorUser,
      orgA,
      userIds: [operatorUser.id, adminUser.id],
      orgIds: [orgA.id],
    });
  });

  test("HostSetupScreen: Template de categorias, 5 tipos de campos customizados, salvar modelo permanente e editar", async ({
    page,
  }) => {
    await loginViaAuthScreen(page, adminUser);
    await page.getByRole("button", { name: /Abrir Nova Sala/i }).click();

    await page.getByPlaceholder("ex: Clínica Central — Turno Manhã").fill("Sala Modelo Completa");

    // Adiciona nova categoria e salva como padrão da instituição
    await page.getByPlaceholder("ex: Retorno, Consulta, Triagem...").fill("Exame Especial");
    await page.getByRole("button", { name: /Adicionar Categoria/i }).click();
    await expect(page.getByText("Exame Especial")).toBeVisible();

    await page.getByRole("button", { name: /Salvar como Padrão/i }).click();
    await expect(page.getByText(/Padrão salvo/i)).toBeVisible({ timeout: 8_000 });

    // Adiciona 2º guichê
    await page.getByPlaceholder("ex: Balcão 2, Guichê Preferencial...").fill("Guichê Preferencial");
    await page.getByRole("button", { name: /^Adicionar$/i }).click();
    await expect(page.getByText("Guichê Preferencial")).toBeVisible();

    // Adiciona os 5 tipos de campos personalizados
    const typeSelect = page.locator("select").filter({ has: page.locator('option[value="date"]') }).first();
    const labelInput = page.getByPlaceholder("ex: Data de Nascimento, CPF, Exame...");

    await labelInput.fill("Observação Texto");
    await typeSelect.selectOption("text");
    await page.getByRole("button", { name: /Adicionar Campo/i }).click();

    await labelInput.fill("Número Prontuário");
    await typeSelect.selectOption("number");
    await page.getByRole("button", { name: /Adicionar Campo/i }).click();

    await labelInput.fill("Data Nascimento");
    await typeSelect.selectOption("date");
    await page.getByRole("button", { name: /Adicionar Campo/i }).click();

    await labelInput.fill("Convênio");
    await typeSelect.selectOption("select");
    await page.getByPlaceholder("ex: Sim, Não, Não sei").fill("Particular, SUS");
    await page.getByRole("button", { name: /Adicionar Campo/i }).click();

    await labelInput.fill("Gestante");
    await typeSelect.selectOption("checkbox");
    await page.getByRole("button", { name: /Adicionar Campo/i }).click();

    // Salva somente como modelo permanente (sem iniciar o dia ainda)
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Salvar Modelo Permanente/i }).click();

    await expect(page.getByText("Salas Cadastradas (Iniciar Dia)")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Sala Modelo Completa")).toBeVisible();

    // Edita o modelo permanente via botão Configurar
    const savedRow = page.locator("div", { hasText: "Sala Modelo Completa" }).filter({ hasText: "Configurar" }).first();
    await savedRow.getByRole("button", { name: /Configurar/i }).click();
    await expect(page.getByPlaceholder("ex: Clínica Central — Turno Manhã")).toHaveValue("Sala Modelo Completa");
    await page.getByPlaceholder("ex: Clínica Central — Turno Manhã").fill("Sala Modelo Atualizada");

    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Salvar Modelo Permanente/i }).click();
    await expect(page.getByText("Sala Modelo Atualizada")).toBeVisible({ timeout: 10_000 });
  });

  test("QueueManagementScreen + Modais + HostDashboardScreen: ciclo completo, operador sem Logs, recall, histórico, filtros e exportações", async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ acceptDownloads: true });
    const opCtx = await browser.newContext();
    const clientCtx = await browser.newContext();

    const adminPage = await adminCtx.newPage();
    const opPage = await opCtx.newPage();
    const clientPage = await clientCtx.newPage();

    try {
      // Admin inicia dia a partir da sala permanente "Sala Modelo Atualizada"
      await loginViaAuthScreen(adminPage, adminUser);
      const savedRow = adminPage
        .locator("div", { hasText: "Sala Modelo Atualizada" })
        .filter({ hasText: "Iniciar Dia" })
        .first();
      await savedRow.getByRole("button", { name: /Iniciar Dia/i }).click();
      await expect(adminPage.getByRole("button", { name: /Encerrar Dia/i })).toBeVisible({ timeout: 15_000 });

      const roomCode = (
        await adminPage.locator("span.mono", { hasText: /^[A-Z0-9]{6}$/ }).first().innerText()
      ).trim();

      await claimCounterInModal(adminPage, "Guichê 1");

      // Operador entra na sessão e valida que botão Logs NÃO aparece para Operador
      await loginViaAuthScreen(opPage, operatorUser);
      await opPage.getByRole("button", { name: /Entrar como Guichê/i }).first().click();
      await claimCounterInModal(opPage, "Guichê Preferencial");
      await expect(opPage.getByRole("button", { name: /^Logs$/i })).not.toBeVisible();

      // Admin abre modal Operadores na Sala
      await adminPage.getByRole("button", { name: /operador/i }).first().click();
      await expect(adminPage.getByText("Operadores na Sala")).toBeVisible();
      await adminPage.keyboard.press("Escape");

      // Admin adiciona 2 clientes manualmente, muda prioridade, remove 1 e chama específico
      await adminPage.getByRole("button", { name: /Adicionar Manualmente/i }).click();
      await adminPage.getByPlaceholder(/Nome/i).last().fill("Manual Um");
      await adminPage.getByRole("button", { name: /Adicionar à Fila|Confirmar/i }).last().click();

      await adminPage.getByRole("button", { name: /Adicionar Manualmente/i }).click();
      await adminPage.getByPlaceholder(/Nome/i).last().fill("Manual Dois");
      await adminPage.getByRole("button", { name: /Adicionar à Fila|Confirmar/i }).last().click();

      // Altera prioridade de Manual Dois para Alta (3) e chama Manual Um especificamente
      const rowDois = adminPage.locator("tr", { hasText: "Manual Dois" });
      await rowDois.locator("select").selectOption("3");

      const rowUm = adminPage.locator("tr", { hasText: "Manual Um" });
      await rowUm.getByRole("button", { name: /^Chamar$/i }).click();

      // Tentar encerrar dia com gente aguardando/em atendimento deve ser bloqueado
      await adminPage.getByRole("button", { name: /Encerrar Dia/i }).click();
      await expect(adminPage.getByText(/Não é possível encerrar ainda|aguardando|em atendimento/i).first()).toBeVisible({ timeout: 8_000 });
      await adminPage.getByRole("dialog").getByRole("button", { name: /Entendido, voltar à fila/i }).click();

      // Conclui Manual Um e remove Manual Dois
      await adminPage.getByRole("button", { name: /Confirmar Atendimento/i }).first().click();
      const rowDoisAfter = adminPage.locator("tr", { hasText: "Manual Dois" });
      await rowDoisAfter.locator("button[aria-label*='Remover'], button[title*='Remover']").first().click();

      // Abre RecallModal em Registro do Dia -> modo queue_front (voltar para o início da fila)
      await adminPage.getByRole("button", { name: /Chamar de Volta/i }).first().click();
      await expect(adminPage.getByText("Chamar de Volta").first()).toBeVisible();
      await adminPage.getByText("Voltar para o início da fila").click();
      await adminPage.getByRole("dialog").getByRole("button", { name: /^Confirmar$/i }).click();

      // Chama novamente e confirma atendimento
      await adminPage.getByRole("button", { name: /Chamar Próximo/i }).click();
      await adminPage.getByRole("button", { name: /Confirmar Atendimento/i }).first().click();

      // Admin abre LogsModal e HistoryModal dentro da sala
      await adminPage.getByRole("button", { name: /^Logs$/i }).click();
      await expect(adminPage.getByText("Logs de Auditoria")).toBeVisible();
      await adminPage.keyboard.press("Escape");

      await adminPage.getByRole("button", { name: /Histórico/i }).click();
      await expect(adminPage.getByText("Histórico de Sessões")).toBeVisible();
      await adminPage.keyboard.press("Escape");

      // Encerra o dia com fila vazia
      await adminPage.getByRole("button", { name: /Encerrar Dia/i }).click();
      await adminPage.getByRole("dialog").getByRole("button", { name: /Sim, Encerrar Dia/i }).click();
      await expect(adminPage.getByText(/Sessão Encerrada|Relatório/i).first()).toBeVisible({ timeout: 10_000 });
      await adminPage.getByRole("button", { name: /Concluir e Voltar ao Início/i }).click();

      // Abre HostDashboardScreen e testa filtros, Auditoria e exportações CSV/Excel/PDF
      await adminPage.getByText("Dashboard & Histórico de Sessões").click();
      await expect(adminPage.getByText("Sala Modelo Atualizada").first()).toBeVisible({ timeout: 10_000 });

      await adminPage.getByPlaceholder("Nome ou código...").fill(roomCode);
      await expect(adminPage.getByText(`#${roomCode}`).first()).toBeVisible();

      // Presets de filtro
      const selects = adminPage.locator("select");
      await selects.first().selectOption("today");
      await selects.first().selectOption("custom");
      await expect(adminPage.getByText("Data Inicial")).toBeVisible();
      await selects.first().selectOption("all");

      // Modal de Auditoria no Dashboard
      await adminPage.getByRole("button", { name: /Auditoria/i }).first().click();
      await expect(adminPage.getByText(/Auditoria de Clientes/i)).toBeVisible({ timeout: 8_000 });
      await adminPage
        .getByText("Auditoria completa: horários de clientes, guichês e registro de ações dos atendentes")
        .locator("../..")
        .getByRole("button")
        .click();
      await expect(adminPage.getByText(/Auditoria de Clientes/i)).not.toBeVisible({ timeout: 5_000 });

      // Downloads CSV e Excel (.xls)
      const csvPromise = adminPage.waitForEvent("download");
      await adminPage.getByRole("button", { name: /CSV/i }).first().click();
      expect((await csvPromise).suggestedFilename()).toContain(".csv");

      const xlsPromise = adminPage.waitForEvent("download");
      await adminPage.getByRole("button", { name: /Excel/i }).first().click();
      expect((await xlsPromise).suggestedFilename()).toContain(".xls");

      const pdfPopupPromise = adminPage.waitForEvent("popup");
      await adminPage.getByRole("button", { name: /PDF/i }).first().click();
      const pdfPopup = await pdfPopupPromise;
      await pdfPopup.close();
    } finally {
      await adminCtx.close();
      await opCtx.close();
      await clientCtx.close();
    }
  });
});
