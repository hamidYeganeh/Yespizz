import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const expected = (await readFile(new URL("../.release-id", import.meta.url), "utf8")).trim();
if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expected)) throw new Error("Invalid release marker.");

const checks = [["API", 7038, "/health/release"]];
if (!process.argv.includes("--api-only")) checks.push(
  ["Customer", 7031, "/api/v1/health"],
  ["Admin", 7032, "/api/release"],
  ["Restaurant", 7033, "/api/release"],
  ["Courier", 7034, "/api/release"],
);

async function waitForRelease([name, port, path]) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        redirect: "error", signal: AbortSignal.timeout(2000),
      });
      const body = await response.json();
      if (response.ok && body?.release === expected &&
          (name !== "Customer" || (body.ok === true && body.apiRelease === expected))) {
        console.log(`PASS ${name} ${expected}`);
        return;
      }
    } catch {
      // The service may still be starting.
    }
    await delay(500);
  }
  throw new Error(`${name} did not report the expected release on loopback port ${port}.`);
}

const results = await Promise.allSettled(checks.map(waitForRelease));
for (const result of results) {
  if (result.status === "rejected") {
    console.error(result.reason.message);
    process.exitCode = 1;
  }
}
