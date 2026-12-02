const fs = require("fs");
const os = require("os");
const path = require("path");
const { cleanupTestUsers, closeDbPool } = require("./helpers/fixtureProvisioner");

module.exports = async function globalTeardown() {
  const tmpDir = os.tmpdir();
  const prefix = `kiwii_e2e_`;
  const userIds = [];
  const orgIds = [];

  for (const file of fs.readdirSync(tmpDir)) {
    if (file.startsWith(prefix) && file.endsWith(".json")) {
      const fullPath = path.join(tmpDir, file);
      try {
        const data = JSON.parse(fs.readFileSync(fullPath, "utf8"));
        if (Array.isArray(data.userIds)) userIds.push(...data.userIds);
        if (Array.isArray(data.orgIds)) orgIds.push(...data.orgIds);
        fs.unlinkSync(fullPath);
      } catch {}
    }
  }

  await cleanupTestUsers(userIds, orgIds);
  await closeDbPool();
};
