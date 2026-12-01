import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const directory = mkdtempSync(join(tmpdir(), "yespizz-sqlite-recovery-"));
const reference = "RECOVERY-001";
const records = { order: "paid", business: "accepted", admin: "open ticket", auth: "active account" };
const sources = [];
const environment = { ...process.env, YESPIZZ_RUNNING_RELEASE: "recovery-test", YESPIZZ_EXPECTED_BACKUP_RELEASE: "recovery-test" };
const snapshot = join(directory, "backup");
const restore = join(directory, "restored");

function run(script, args, expectedError) {
  const path = fileURLToPath(new URL(script, import.meta.url));
  const result = spawnSync(process.execPath, [path, ...args], { env: environment, encoding: "utf8" });
  if (result.error) throw result.error;
  if (expectedError) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, expectedError);
    assert.equal(result.stdout, "", "A failed restore must not emit usable database paths");
  } else {
    assert.equal(result.status, 0, result.stderr);
  }
}

try {
  for (const [name, state] of Object.entries(records)) {
    const path = join(directory, `${name}.sqlite`);
    environment[`${name.toUpperCase()}_DATABASE_PATH`] = path;
    const db = new DatabaseSync(path);
    sources.push(db);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE recovery_fixture (reference TEXT PRIMARY KEY, state TEXT NOT NULL)");
    db.prepare("INSERT INTO recovery_fixture VALUES (?, ?)").run(reference, state);
  }

  run("./backup-sqlite.mjs", [snapshot]);
  for (const db of sources) db.exec("UPDATE recovery_fixture SET state = 'changed after backup'");
  run("./restore-sqlite.mjs", [snapshot, restore]);

  for (const [name, state] of Object.entries(records)) {
    const db = new DatabaseSync(join(restore, `${name}.sqlite`), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT state FROM recovery_fixture WHERE reference = ?").get(reference)?.state, state);
    } finally {
      db.close();
    }
  }

  appendFileSync(join(snapshot, "order.sqlite"), "corrupted snapshot");
  run("./restore-sqlite.mjs", [snapshot, join(directory, "corrupt-restore")], /Checksum mismatch/);
  console.log(`Verified committed WAL snapshots, isolated restore, and corrupt-backup rejection. Fixture directory: ${directory}`);
} finally {
  for (const db of sources) db.close();
}
