import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { attentionCondition, attentionCutoffs } from "../packages/ui/src/order-attention.mjs";

let result;
try {
  const path = process.env.ORDER_DATABASE_PATH;
  if (!path || !isAbsolute(path)) throw new Error("A persistent absolute order database path is required.");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const counts = db.prepare(`
      SELECT stage, payment, count(*) AS count FROM commerce_orders
      WHERE ${attentionCondition}
      GROUP BY stage, payment
      ORDER BY stage, payment
    `).all(...attentionCutoffs());
    result = { status: counts.length ? "attention" : "ok", counts };
    console.log(JSON.stringify(result));
    if (counts.length) process.exitCode = 1;
  } finally {
    db.close();
  }
} catch {
  result = { status: "unavailable", message: "Could not query ORDER_DATABASE_PATH." };
  console.error(JSON.stringify(result));
  process.exitCode = 2;
}

const destination = process.env.ORDER_ALERT_WEBHOOK;
if (destination) {
  try {
    const url = new URL(destination);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    const directory = process.env.STATE_DIRECTORY;
    if (!directory || !isAbsolute(directory)) throw new Error();
    const state = join(directory, "last-alert.json");
    const previous = await readFile(state, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    const payload = JSON.stringify(result);
    if (result.status === "ok") {
      if (previous) await writeFile(state, "", { mode: 0o600 });
    } else if (previous !== payload) {
      const response = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" }, body: payload,
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error();
      await writeFile(state, payload, { mode: 0o600 });
    }
  } catch {
    console.error("Order alert delivery could not be confirmed.");
    process.exitCode = 2;
  }
}
