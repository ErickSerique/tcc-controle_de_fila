/**
 * migrations/autoMigrate.js
 *
 * Executa automaticamente todas as migrations pendentes na inicialização do servidor.
 * Garante que tabelas como saved_rooms, room_sessions e audit_log existam no Render ou self-host.
 */
const fs = require("fs");
const path = require("path");
const { pool } = require("../config/db");

const runAutoMigrations = async () => {
  if (!pool) return;

  try {
    const migrationsDir = __dirname;
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      try {
        await pool.query(sql);
      } catch (err) {
        // Ignora erros comuns de tabela/tipo já existente (42P07, 42710)
        if (["42P07", "42710"].includes(err.code)) {
          // Já existe, prossegue
        } else {
          console.warn(`[autoMigrate] Aviso em ${file}:`, err.message);
        }
      }
    }
    console.log("[autoMigrate] Schema do banco de dados verificado e atualizado.");
  } catch (err) {
    console.warn("[autoMigrate] Não foi possível verificar migrations (banco offline ou sem permissão):", err.message);
  }
};

module.exports = { runAutoMigrations };
