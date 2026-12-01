import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

async function checksum(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

const target = process.argv[2];
if (!target) throw new Error("Usage: node scripts/backup-sqlite.mjs <new-backup-directory>");

const sources = [];
for (const name of ["ORDER", "BUSINESS", "ADMIN", "AUTH"]) {
  const key = `${name}_DATABASE_PATH`;
  const source = process.env[key];
  if (!source || !isAbsolute(source) || !(await stat(source).catch(() => null))?.isFile()) {
    throw new Error(`${key} must point to an existing absolute SQLite file.`);
  }
  sources.push({ name, source });
}

const directory = resolve(target);
await mkdir(directory, { mode: 0o700 });
const sha256 = {};
for (const { name, source } of sources) {
  const destination = join(directory, `${name.toLowerCase()}.sqlite`);
  const input = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(input, destination);
  } finally {
    input.close();
  }

  const snapshot = new DatabaseSync(destination, { readOnly: true });
  try {
    if (snapshot.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
      throw new Error(`The ${name} snapshot failed SQLite's integrity check.`);
    }
  } finally {
    snapshot.close();
  }
  sha256[`${name.toLowerCase()}.sqlite`] = await checksum(destination);
}
await writeFile(join(directory, "complete.json"), JSON.stringify({
  createdAt: new Date().toISOString(),
  release: process.env.YESPIZZ_RUNNING_RELEASE ?? null,
  sha256,
  files: sources.map(({ name }) => `${name.toLowerCase()}.sqlite`),
}, null, 2) + "\n", { flag: "wx" });
