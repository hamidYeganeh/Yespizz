import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("order alerts retry, deduplicate, and report recovery", () => {
  const directory = mkdtempSync(join(tmpdir(), "yespizz-alert-test-"));
  const database = join(directory, "orders.sqlite");
  const db = new DatabaseSync(database);
  const webhookFixture = `data:text/javascript,${encodeURIComponent(`
    globalThis.fetch = async (url, options) => {
      if (url.href !== "https://alerts.example.test/" || options.method !== "POST")
        throw new Error("Unexpected webhook request");
      console.log("webhook " + options.body);
      return new Response(null, { status: Number(process.env.TEST_WEBHOOK_STATUS) });
    };
  `)}`;

  function verify(status, notifications, webhookStatus = 204, databasePath = database) {
    const monitor = fileURLToPath(new URL("./monitor-orders.mjs", import.meta.url));
    const result = spawnSync(process.execPath, ["--import", webhookFixture, monitor], {
      encoding: "utf8",
      env: {
        ...process.env,
        ORDER_DATABASE_PATH: databasePath,
        STATE_DIRECTORY: directory,
        ORDER_ALERT_WEBHOOK: "https://alerts.example.test/",
        TEST_WEBHOOK_STATUS: String(webhookStatus),
      },
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    const delivered = result.stdout.split("\n")
      .filter(line => line.startsWith("webhook "))
      .map(line => JSON.parse(line.slice("webhook ".length)));
    assert.deepEqual(delivered.map(payload => payload.status), notifications);
    assert.doesNotMatch(JSON.stringify(delivered), /test-order|replacement-order/);
    return delivered;
  }

  try {
    db.exec("CREATE TABLE commerce_orders(stage, payment, date, events, reference, data)");
    verify(0, []);
    db.exec(`
      INSERT INTO commerce_orders VALUES
        ('pending_payment', 'pending', '2000-01-01T00:00:00.000Z', '[]', 'test-order', '{}');
    `);
    verify(2, ["attention"], 503);
    verify(1, ["attention"]);
    verify(1, []);
    db.exec("UPDATE commerce_orders SET reference = 'replacement-order'");
    verify(1, ["attention"]);
    db.exec("UPDATE commerce_orders SET stage = 'delivered', payment = 'paid'");
    verify(2, ["ok"], 503);
    verify(0, ["ok"]);
    verify(0, []);
    db.exec(`UPDATE commerce_orders SET stage = 'out_for_delivery', data = '{"estimatedAt":"2099-01-01T00:00:00Z","etaMinutes":30}'`);
    verify(0, []);
    db.exec(`UPDATE commerce_orders SET data = '{"etaMinutes":30}'`);
    verify(1, ["attention"]);
    db.exec("UPDATE commerce_orders SET stage = 'delivered'");
    verify(0, ["ok"]);
    const unavailablePath = join(directory, "missing.sqlite");
    const [failure] = verify(2, ["unavailable"], 204, unavailablePath);
    assert.deepEqual(failure, { status: "unavailable", message: "Could not query ORDER_DATABASE_PATH." });
    verify(2, [], 204, unavailablePath);
    verify(0, ["ok"]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true });
  }
});
