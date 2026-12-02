// Lance les tests (test/*.test.ts) avec une base SQLite jetable, jamais data/nocturne.sqlite.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dbPath = path.join(os.tmpdir(), `nocturne-test-${process.pid}.sqlite`);
const cleanup = () => {
  for (const ext of ["", "-wal", "-shm"]) fs.rmSync(dbPath + ext, { force: true });
};
cleanup();

const testFiles = fs
  .readdirSync(path.join(__dirname, "..", "test"))
  .filter((f) => f.endsWith(".test.ts"))
  .map((f) => path.join("test", f));

// --test-concurrency=1 : les fichiers partagent la meme base jetable.
const result = spawnSync(process.execPath, [require.resolve("tsx/cli"), "--test", "--test-concurrency=1", ...testFiles], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_PATH: dbPath, DISCORD_TOKEN: "", SESSION_SECRET: "test-secret-test-secret-test-secret-123" },
  shell: false,
});

cleanup();
process.exit(result.status ?? 1);
