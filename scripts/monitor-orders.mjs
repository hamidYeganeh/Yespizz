import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { attentionCondition, attentionCutoffs } from "../packages/ui/src/order-attention.mjs";

let result;
let alertState;
try {
  const path = process.env.ORDER_DATABASE_PATH;
  if (!path || !isAbsolute(path)) throw new Error("A persistent absolute order database path is required.");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const groups = db.prepare(`
      SELECT stage, payment, count(*) AS count,
        json_group_array(reference ORDER BY reference) AS references_json FROM commerce_orders
      WHERE ${attentionCondition}
      GROUP BY stage, payment
      ORDER BY stage, payment
    `).all(...attentionCutoffs());
    const counts = groups.map(({ stage, payment, count }) => ({ stage, payment, count }));
    result = { status: counts.length ? "attention" : "ok", counts };
    alertState = createHash("sha256").update(JSON.stringify(groups)).digest("hex");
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
    if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error();
    const directory = process.env.STATE_DIRECTORY;
    if (!directory || !isAbsolute(directory)) throw new Error();
    const state = join(directory, "last-alert.json");
    const previous = await readFile(state, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    const payload = JSON.stringify(result);
    const nextState = result.status === "ok" ? "" : alertState ?? payload;
    if (previous !== nextState) {
      const response = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" }, body: payload,
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error();
      const pendingState = state + ".tmp";
      await writeFile(pendingState, nextState, { mode: 0o600 });
      await rename(pendingState, state);
    }
  } catch {
    console.error("Order alert delivery could not be confirmed.");
    process.exitCode = 2;
  }
}
