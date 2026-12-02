const fs = require("fs");
const os = require("os");
const path = require("path");

// Carrega apenas o helper de banco/admin já configurado no servidor local para provisionar
// e remover contas descartáveis exclusivas da execução E2E (sem envio de e-mails).
const { supabase, pool } = require(path.resolve(__dirname, "../../server/config/db.js"));
const userService = require(path.resolve(__dirname, "../../server/services/userService.js"));
const orgService = require(path.resolve(__dirname, "../../server/services/orgService.js"));

/**
 * Cria usuário já confirmado via Admin API (email_confirm: true),
 * garantindo que NENHUM e-mail transacional seja disparado pelo Supabase.
 */
async function provisionConfirmedUser({ name, email, password }) {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name },
  });
  if (error || !data?.user) {
    throw new Error(`Falha ao provisionar usuário de teste ${email}: ${error?.message}`);
  }
  await userService.updateProfile(data.user.id, { name });
  return { id: data.user.id, email, password, name };
}

async function provisionOrgWithMembers({ orgName, adminUser, operatorUser }) {
  const org = await orgService.createOrg({ name: orgName, userId: adminUser.id });
  if (operatorUser) {
    await pool.query(
      `INSERT INTO org_members (org_id, user_id, role, invited_by, accepted_at)
       VALUES ($1, $2, 'operator', $3, NOW())
       ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'operator', accepted_at = NOW()`,
      [org.id, operatorUser.id, adminUser.id]
    );
  }
  return org;
}

/**
 * Limpeza direta dos registros de teste para não depender de userService.deleteUserAccount
 * (que possui bug real em produção ao tentar atualizar tabela inexistente `reports`).
 */
async function cleanupTestUsers(userIds = [], orgIds = []) {
  for (const oid of orgIds) {
    if (!oid) continue;
    await pool.query("DELETE FROM organizations WHERE id = $1", [oid]).catch(() => {});
  }
  for (const uid of userIds) {
    if (!uid) continue;
    try {
      await pool.query("DELETE FROM org_invites WHERE invited_by = $1", [uid]).catch(() => {});
      await pool.query("DELETE FROM org_members WHERE user_id = $1", [uid]).catch(() => {});
      await pool.query("DELETE FROM user_profiles WHERE id = $1", [uid]).catch(() => {});
      if (supabase?.auth?.admin?.deleteUser) {
        await supabase.auth.admin.deleteUser(uid).catch(() => {});
      }
    } catch (err) {
      console.warn(`[e2e-cleanup] Aviso ao excluir ${uid}:`, err.message);
    }
  }
}

function getSuiteCachePath(suiteKey) {
  return path.join(os.tmpdir(), `kiwii_e2e_${suiteKey}_${process.ppid}.json`);
}

function readSuiteCache(suiteKey) {
  try {
    const p = getSuiteCachePath(suiteKey);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {}
  return null;
}

function writeSuiteCache(suiteKey, data) {
  try {
    fs.writeFileSync(getSuiteCachePath(suiteKey), JSON.stringify(data));
  } catch {}
}

function clearSuiteCache(suiteKey) {
  try {
    const p = getSuiteCachePath(suiteKey);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
}

async function closeDbPool() {
  await pool.end().catch(() => {});
}

module.exports = {
  provisionConfirmedUser,
  provisionOrgWithMembers,
  cleanupTestUsers,
  readSuiteCache,
  writeSuiteCache,
  clearSuiteCache,
  closeDbPool,
};
