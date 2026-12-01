import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

async function checksum(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

const [source, destination] = process.argv.slice(2);
if (!source || !destination) {
  throw new Error("Usage: node scripts/restore-sqlite.mjs <complete-backup-directory> <new-restore-directory>");
}
const files = ["order.sqlite", "business.sqlite", "admin.sqlite", "auth.sqlite"];
const backup = resolve(source);
const restore = resolve(destination);
const manifest = JSON.parse(await readFile(join(backup, "complete.json"), "utf8"));
if (!Array.isArray(manifest.files) || manifest.files.length !== files.length ||
    !files.every(file => manifest.files.includes(file))) {
  throw new Error("The backup manifest does not list the four expected databases.");
}

const expectedRelease = process.env.YESPIZZ_EXPECTED_BACKUP_RELEASE;
if (expectedRelease && manifest.release !== expectedRelease) {
  throw new Error("The backup was created for a different or unidentified release.");
}

for (const file of files) {
  if (!(await stat(join(backup, file))).isFile()) throw new Error(`Missing database: ${file}`);
}
await mkdir(restore, { mode: 0o700 });
for (const file of files) {
  const restored = join(restore, file);
  await copyFile(join(backup, file), restored);
  if (manifest.sha256 !== undefined && await checksum(restored) !== manifest.sha256?.[file]) {
    throw new Error(`Checksum mismatch for ${file}. Discard the restore directory.`);
  }
  const db = new DatabaseSync(restored, { readOnly: true });
  try {
    const results = db.prepare("PRAGMA integrity_check").all();
    if (results.length !== 1 || results[0].integrity_check !== "ok") {
      throw new Error(`Integrity check failed for ${file}. Discard the restore directory.`);
    }
  } finally {
    db.close();
  }
}
for (const file of files) {
  console.log(`${file.split(".")[0].toUpperCase()}_DATABASE_PATH=${join(restore, file)}`);
}
