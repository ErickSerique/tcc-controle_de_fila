import { test, expect } from "@playwright/test";
import {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  readSuiteCache,
  writeSuiteCache,
  cleanupTestUsers,
} from "./helpers/fixtureProvisioner.js";
import { loginViaAuthScreen } from "./helpers/testUtils.js";

test.describe("Cobertura de Telas — Landing, Auth, Perfil, Organizações, Membros e Convites", () => {
  const ts = Date.now();
  let adminUser;
  let operatorUser;
  let orgA;

  test.beforeAll(async () => {
    const cached = readSuiteCache("screens_org");
    if (cached) {
      ({ adminUser, operatorUser, orgA } = cached);
      return;
    }

    adminUser = await provisionConfirmedUser({
      name: "Admin Telas",
      email: `e2e.scr.admin.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    operatorUser = await provisionConfirmedUser({
      name: "Operador Telas",
      email: `e2e.scr.op.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    orgA = await provisionOrgWithMembers({
      orgName: `Instituição Telas ${ts}`,
      adminUser,
      operatorUser,
    });

    writeSuiteCache("screens_org", {
      adminUser,
      operatorUser,
      orgA,
      userIds: [operatorUser.id, adminUser.id],
      orgIds: [orgA.id],
    });
  });

  test("LandingScreen + Tema Global: Botão Login, troca de tema claro/escuro persistida após F5", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Entrar \/ Cadastrar/i })).toBeVisible();
    await expect(page.getByText(/Para criar uma sala, faça Login/i)).toBeVisible();

    const themeBefore = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await page.getByRole("button", { name: /Alternar tema/i }).click();
    const themeAfter = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    expect(themeAfter).not.toBe(themeBefore);

    await page.reload();
    const themeReloaded = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    expect(themeReloaded).toBe(themeAfter);
  });

  test("UI Mobile (375px): Topbar/menus não colidem com logo na Landing, Check-in sem sobreposição e HostSetup sem texto 'TMA'", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginViaAuthScreen(page, adminUser);

    // Verifica que não há overflow horizontal nem colisão entre topbar e o logo Kiwii
    const overflowLanding = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflowLanding).toBe(false);

    const orgBtn = page.getByRole("button", { name: new RegExp(`^${orgA.name}`, "i") });
    const profileBtn = page.getByRole("button", { name: /Admin Telas/i });
    const logo = page.locator("h1", { hasText: /Kiwii/i });

    const orgBox = await orgBtn.boundingBox();
    const profileBox = await profileBtn.boundingBox();
    const logoBox = await logo.boundingBox();
    expect(orgBox && profileBox && logoBox).toBeTruthy();
    expect(orgBox.y + orgBox.height).toBeLessThanOrEqual(logoBox.y);
    expect(profileBox.y + profileBox.height).toBeLessThanOrEqual(logoBox.y);

    // Abrir menu de organização e depois menu de perfil fecha o anterior sem colisão
    await orgBtn.click();
    await expect(page.getByText("Suas Instituições")).toBeVisible();
    await profileBtn.click();
    await expect(page.getByText("Meu Perfil & Conta")).toBeVisible();
    await expect(page.getByText("Suas Instituições")).not.toBeVisible();
    await page.keyboard.press("Escape").catch(() => {});

    // HostSetupScreen em mobile: sem badge "TMA Dinâmico" e sem overflow horizontal
    await page.getByText("Abrir Nova Sala").click();
    await expect(page.getByText("Categorias de Atendimento")).toBeVisible({ timeout: 8_000 });
    await expect(page.getByText(/TMA/i)).toHaveCount(0);
    const overflowSetup = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflowSetup).toBe(false);

    // Volta e verifica ClientCheckinScreen em mobile
    await page.getByRole("button", { name: /Voltar/i }).click();
    await page.getByText("Entrar em uma Fila").click();
    await expect(page.getByPlaceholder("ABC123")).toBeVisible();
    const overflowCheckin = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflowCheckin).toBe(false);
  });

  test("AuthScreen: Alternância de abas Entrar/Criar Conta, validação visual e botão Voltar", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /Entrar \/ Cadastrar/i }).click();

    await expect(page.getByText("Entre para gerenciar suas filas")).toBeVisible();
    await page.getByRole("button", { name: /Criar Conta/i }).click();
    await expect(page.getByText("Cadastre-se para começar")).toBeVisible();
    await expect(page.getByPlaceholder("Nome completo")).toBeVisible();
    await expect(page.getByRole("button", { name: /Criar Minha Conta/i })).toBeDisabled();

    await page.getByRole("button", { name: /^Entrar$/i }).click();
    await expect(page.getByRole("button", { name: /Entrar no Sistema/i })).toBeDisabled();

    await page.getByRole("button", { name: /Voltar/i }).click();
    await expect(page.getByText("Controle de filas em tempo real para seu estabelecimento")).toBeVisible();
  });

  test("ProfileModal: Dados, validações na aba Senha e exclusão real de conta solo na aba Excluir", async ({
    page,
  }) => {
    const soloUser = await provisionConfirmedUser({
      name: "Usuário Exclusão",
      email: `e2e.scr.solo.${ts}@example.com`,
      password: "SenhaForte123!",
    });

    try {
      await loginViaAuthScreen(page, soloUser);
      await page.getByText("Usuário Exclusão").first().click();
      await page.getByRole("button", { name: /Meu Perfil/i }).click();

      // Aba Dados: editar nome
      const nameInput = page.locator("#profile-name");
      await expect(nameInput).toHaveValue("Usuário Exclusão");
      await nameInput.fill("Usuário Editado");
      await page.getByRole("button", { name: /Salvar Nome/i }).click();
      await expect(page.getByText(/Nome atualizado com sucesso/i)).toBeVisible({ timeout: 8_000 });

      // Aba Senha: validações locais sem trocar de fato
      await page.getByRole("button", { name: /Senha/i }).first().click();
      await page.getByPlaceholder("Digite sua senha atual").fill("SenhaForte123!");
      await page.getByPlaceholder("Digite sua nova senha").fill("Nova123!");
      await page.getByPlaceholder("Repita a nova senha").fill("Diferente123!");
      await page.getByRole("button", { name: /Trocar Senha/i }).click();
      await expect(page.getByText(/não coincidem/i)).toBeVisible();

      // Aba Excluir: validação sem checkbox (botão desabilitado) + exclusão real de conta solo
      await page.getByRole("button", { name: /Excluir/i }).first().click();
      await page.getByPlaceholder("Sua senha atual").fill("SenhaForte123!");
      await expect(page.getByRole("button", { name: /Excluir Minha Conta/i })).toBeDisabled();

      await page.locator("input[type='checkbox']").last().check();
      await expect(page.getByRole("button", { name: /Excluir Minha Conta/i })).toBeEnabled();
      await page.getByRole("button", { name: /Excluir Minha Conta/i }).click();
      await page.getByRole("button", { name: /Sim, Excluir/i }).click();

      await expect(page.getByRole("button", { name: /Entrar \/ Cadastrar/i })).toBeVisible({ timeout: 15_000 });
    } finally {
      await cleanupTestUsers([soloUser.id]);
    }
  });

  test("OrgSetupScreen + LandingScreen (Instituições): criar, alternar, renomear e excluir organização", async ({
    page,
  }) => {
    await loginViaAuthScreen(page, adminUser);

    // Navega para OrgSetupScreen via menu do usuário -> Minhas Instituições
    await page.getByText("Admin Telas").first().click();
    await page.getByRole("button", { name: /Minhas Instituições/i }).click();
    await expect(page.getByText(/Selecione uma Instituição/i)).toBeVisible();

    // Testa aba Entrar via Convite com token inválido
    await page.getByRole("button", { name: /Entrar via Convite/i }).click();
    await page.locator("input").first().fill("token_invalido_123456");
    await page.getByRole("button", { name: /Aceitar|Entrar/i }).last().click();
    await expect(page.getByText(/inválido|expirado|erro/i)).toBeVisible({ timeout: 8_000 });

    // Testa aba Criar Nova organização
    await page.getByRole("button", { name: /Criar Nova/i }).click();
    const extraOrgName = `Org Extra ${ts}`;
    await page.locator("input").first().fill(extraOrgName);
    await page.getByRole("button", { name: /Criar/i }).last().click();
    await expect(page.getByText(extraOrgName).first()).toBeVisible({ timeout: 10_000 });

    // Abre configurações da org extra na LandingScreen, renomeia e exclui
    await page.getByRole("button", { name: new RegExp(`^${extraOrgName}`, "i") }).click();
    await page.getByRole("button", { name: /Configurações/i }).click();
    const orgNameInput = page.getByRole("dialog").locator("input").first();
    await orgNameInput.fill(`${extraOrgName} Editada`);
    await page.getByRole("dialog").getByRole("button", { name: /Salvar/i }).click();
    await expect(page.getByRole("button", { name: new RegExp(`^${extraOrgName} Editada`, "i") })).toBeVisible({ timeout: 8_000 });

    await page.getByRole("button", { name: new RegExp(`^${extraOrgName} Editada`, "i") }).click();
    await page.getByRole("button", { name: /Configurações/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Excluir Instituição Permanentemente/i }).click();
    await page.getByRole("dialog").last().getByRole("button", { name: /Sim, excluir/i }).click();
    await expect(page.getByText(orgA.name).first()).toBeVisible({ timeout: 10_000 });
  });

  test("MembersScreen + InviteScreen: convite inválido, deslogado, solicitar, recusar, aprovar, trocar cargo e remover", async ({
    browser,
  }) => {
    const candidateReject = await provisionConfirmedUser({
      name: "Candidato Recusado",
      email: `e2e.scr.rej.${ts}@example.com`,
      password: "SenhaForte123!",
    });
    const candidateAccept = await provisionConfirmedUser({
      name: "Candidato Aceito",
      email: `e2e.scr.acc.${ts}@example.com`,
      password: "SenhaForte123!",
    });

    const adminCtx = await browser.newContext();
    const anonCtx = await browser.newContext();
    const rejCtx = await browser.newContext();
    const accCtx = await browser.newContext();

    const adminPage = await adminCtx.newPage();
    const anonPage = await anonCtx.newPage();
    const rejPage = await rejCtx.newPage();
    const accPage = await accCtx.newPage();

    try {
      // 1. InviteScreen com token inválido
      await anonPage.goto("/invite/token-que-nao-existe-999");
      await expect(anonPage.getByText(/inválido ou expirado/i)).toBeVisible({ timeout: 8_000 });

      // 2. Admin gera link temporário em MembersScreen
      await loginViaAuthScreen(adminPage, adminUser);
      await adminPage.getByText("Membros da Equipe").click();
      await adminPage.getByRole("button", { name: /Gerar Link de Convite Temporário/i }).click();
      const linkInput = adminPage.locator("input[value*='/invite/']").first();
      await expect(linkInput).toBeVisible({ timeout: 8_000 });
      const invitePath = new URL(await linkInput.inputValue()).pathname;

      // 3. Visitante deslogado vê convite e botão "Entrar ou Criar Conta"
      await anonPage.goto(invitePath);
      await expect(anonPage.getByText(orgA.name)).toBeVisible({ timeout: 8_000 });
      await expect(anonPage.getByRole("button", { name: /Entrar ou Criar Conta/i })).toBeVisible();

      // 4. Candidato 1 solicita entrada e é recusado
      await loginViaAuthScreen(rejPage, candidateReject);
      await rejPage.goto(invitePath);
      await rejPage.getByRole("button", { name: /Solicitar Entrada na Equipe/i }).click();
      await expect(rejPage.getByText(/Solicitação Enviada/i)).toBeVisible({ timeout: 8_000 });

      // 5. Candidato 2 solicita entrada e é aprovado
      await loginViaAuthScreen(accPage, candidateAccept);
      await accPage.goto(invitePath);
      await accPage.getByRole("button", { name: /Solicitar Entrada na Equipe/i }).click();
      await expect(accPage.getByText(/Solicitação Enviada/i)).toBeVisible({ timeout: 8_000 });

      // 6. Admin recusa Candidato 1, aprova Candidato 2, altera cargo e remove Candidato 2
      await adminPage.reload();
      await adminPage.getByText("Membros da Equipe").click();
      await expect(adminPage.getByText("Candidato Recusado")).toBeVisible({ timeout: 8_000 });
      await expect(adminPage.getByText("Candidato Aceito")).toBeVisible({ timeout: 8_000 });

      const rejCard = adminPage.locator("div", { hasText: "Candidato Recusado" }).filter({ hasText: "Recusar" }).last();
      await rejCard.getByRole("button", { name: /Recusar/i }).click();
      await expect(adminPage.getByText("Candidato Recusado")).not.toBeVisible({ timeout: 8_000 });

      const accCard = adminPage.locator("div", { hasText: "Candidato Aceito" }).filter({ hasText: "Aprovar como Operador" }).last();
      await accCard.getByRole("button", { name: /Aprovar como Operador/i }).click();
      await expect(adminPage.getByRole("button", { name: /Aprovar como Operador/i })).not.toBeVisible({ timeout: 8_000 });

      // Promove Candidato Aceito para Administrador via <select> e depois remove membro
      const memberRow = adminPage.locator("div.card", { hasText: "Candidato Aceito" }).last();
      await memberRow.locator("select").selectOption("admin");
      await memberRow.getByRole("button", { name: /Remover membro/i }).click();
      await adminPage.getByRole("dialog").getByRole("button", { name: /Remover Membro/i }).click();
      await expect(adminPage.getByText("Candidato Aceito")).not.toBeVisible({ timeout: 8_000 });
    } finally {
      await adminCtx.close();
      await anonCtx.close();
      await rejCtx.close();
      await accCtx.close();
      await cleanupTestUsers([candidateReject.id, candidateAccept.id]);
    }
  });
});
