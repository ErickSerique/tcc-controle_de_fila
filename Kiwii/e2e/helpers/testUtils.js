const { expect } = require("@playwright/test");

const API_BASE = "http://localhost:3001";
const CLIENT_BASE = "http://localhost:5173";

/**
 * Faz login pela UI (LandingScreen -> AuthScreen).
 * Nunca utiliza cadastro (signUp) para não disparar e-mails no Supabase.
 */
async function loginViaAuthScreen(page, { email, password }) {
  await page.goto("/");
  const loginBtn = page.getByRole("button", { name: /Entrar \/ Cadastrar/i });
  if (await loginBtn.isVisible().catch(() => false)) {
    await loginBtn.click();
  }

  await page.getByPlaceholder("seu@email.com").fill(email);
  await page.getByPlaceholder("Mínimo 6 caracteres").fill(password);
  await page.getByRole("button", { name: /Entrar no Sistema/i }).click();

  await expect(page.getByText("Controle de filas em tempo real para seu estabelecimento")).toBeVisible({
    timeout: 15_000,
  });
}

/**
 * Seleciona um guichê pelo nome dentro da modal "Escolha seu Guichê".
 */
async function claimCounterInModal(page, counterName) {
  await expect(page.getByText("Escolha seu Guichê")).toBeVisible({ timeout: 8_000 });
  const dialog = page.getByRole("dialog");
  const row = dialog
    .locator("div.card")
    .filter({ hasText: counterName })
    .filter({ hasNotText: "Escolha seu Guichê" })
    .first();
  await row.getByRole("button", { name: /Assumir Guichê/i }).click();
}

/**
 * Cria uma sala pela HostSetupScreen e retorna o código de 6 caracteres.
 */
async function createRoomViaUI(page, {
  roomName,
  counters = [],
  savePermanent = false,
  customFields = [],
}) {
  const openRoomBtn = page.getByRole("button", { name: /Abrir Nova Sala/i });
  if (await openRoomBtn.isVisible().catch(() => false)) {
    await openRoomBtn.click();
  } else {
    await page.getByRole("button", { name: /Nova Sala/i }).click();
  }

  await page.getByPlaceholder("ex: Clínica Central — Turno Manhã").fill(roomName);

  for (const counterName of counters) {
    await page.getByPlaceholder("ex: Balcão 2, Guichê Preferencial...").fill(counterName);
    await page.getByRole("button", { name: /^Adicionar$/i }).click();
  }

  for (const field of customFields) {
    await page.getByPlaceholder("ex: Data de Nascimento, CPF, Exame...").fill(field.label);
    const typeSelect = page.locator("select").filter({ has: page.locator('option[value="date"]') }).first();
    await typeSelect.selectOption(field.type);

    if (field.type === "select" && field.options) {
      await page.getByPlaceholder("ex: Sim, Não, Não sei").fill(field.options);
    }
    if (field.required) {
      const reqCheck = page.locator("label", { hasText: /^Obrigatório$/i }).locator("input[type='checkbox']");
      if (!(await reqCheck.isChecked())) await reqCheck.check();
    }
    if (field.rule) {
      const ruleCheck = page
        .locator("label", { hasText: /Definir Regra de Prioridade Automática/i })
        .locator("input[type='checkbox']");
      if (!(await ruleCheck.isChecked())) await ruleCheck.check();
      if (field.rule.value !== undefined) {
        const ruleInput = page.getByPlaceholder("60").first();
        if (await ruleInput.isVisible().catch(() => false)) {
          await ruleInput.fill(String(field.rule.value));
        }
      }
    }
    await page.getByRole("button", { name: /Adicionar Campo/i }).click();
  }

  const permCheckbox = page
    .locator("label", { hasText: /Salvar como modelo permanente/i })
    .locator("input[type='checkbox']");
  if (await permCheckbox.isVisible().catch(() => false)) {
    const checked = await permCheckbox.isChecked();
    if (checked !== savePermanent) {
      await permCheckbox.setChecked(savePermanent);
    }
  }

  await page.getByRole("button", { name: /Criar Sala e Iniciar Dia/i }).click();
  await expect(page.getByRole("button", { name: /Encerrar Dia/i })).toBeVisible({ timeout: 15_000 });

  const codeText = await page.locator("span.mono", { hasText: /^[A-Z0-9]{6}$/ }).first().innerText();
  return codeText.trim();
}

/**
 * Entra na fila pela UI pública (ClientCheckinScreen).
 */
async function joinQueueViaUI(page, { roomCode, name, categoryName, customInputs = [] }) {
  await page.goto("/");
  await page.getByText("Entrar em uma Fila").click();

  await page.getByPlaceholder("ABC123").fill(roomCode);
  await page.getByRole("button", { name: /Validar Sala/i }).click();

  await expect(page.getByPlaceholder("Nome completo")).toBeVisible({ timeout: 10_000 });
  await page.getByPlaceholder("Nome completo").fill(name);

  for (const item of customInputs) {
    if (item.placeholder) {
      await page.locator(`input[placeholder*="${item.placeholder}"]`).first().fill(item.value);
    }
  }

  if (categoryName) {
    await page.getByRole("button", { name: new RegExp(categoryName, "i") }).click();
  }

  await page.getByRole("button", { name: /Pegar Minha Senha/i }).click();
  await expect(page.locator("text=/#\\d{3}/").first()).toBeVisible({ timeout: 10_000 });
}

/**
 * Extrai informações do armazenamento do navegador como no DevTools (F12 -> Application).
 */
async function getBrowserDevToolsState(page) {
  return page.evaluate(() => {
    let supabaseToken = null;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("sb-") && k.endsWith("-auth-token")) {
        try {
          const parsed = JSON.parse(localStorage.getItem(k) || "{}");
          supabaseToken = parsed.access_token || parsed?.currentSession?.access_token || null;
        } catch {}
      }
    }
    return {
      supabaseToken,
      localSession: localStorage.getItem("kiwii_local_session"),
      activeOrgId: localStorage.getItem("kiwii_active_org"),
      activeTicket: localStorage.getItem("kiwii_active_ticket"),
      sessionToken: sessionStorage.getItem("session_token"),
      screen: sessionStorage.getItem("kiwii_screen"),
    };
  });
}

module.exports = {
  API_BASE,
  CLIENT_BASE,
  loginViaAuthScreen,
  claimCounterInModal,
  createRoomViaUI,
  joinQueueViaUI,
  getBrowserDevToolsState,
};
