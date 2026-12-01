import { spawn, execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { staffStore, adminEmail } from "../apps/api/src/staff-auth.mjs";

const root = join(import.meta.dirname, "..");
const databases = mkdtempSync(join(tmpdir(), "yespizz-demo-"));
const data = join(root, ".data");
mkdirSync(data, { recursive: true });
const storage = mkdtempSync(join(data, "demo-"));
const host = "127.0.0.1";
const offset = Number(process.env.YESPIZZ_DEMO_PORT_OFFSET ?? "0");
if (!Number.isInteger(offset) || offset < 0 || offset > 48197) throw Error("Invalid demo port offset.");
const ports = { application: 17331 + offset, admin: 17332 + offset, business: 17333 + offset,
  courier: 17334 + offset, api: 17338 + offset };
const urls = Object.fromEntries(Object.entries(ports).map(([app, port]) => [app, `http://${host}:${port}`]));
const mobile = process.argv.includes("--mobile");
const verify = process.argv.includes("--verify");
const serveBuilt = process.argv.includes("--serve-built");
const verifyBuilt = process.argv.includes("--verify-built");
const built = serveBuilt || verifyBuilt;
const verifyRestore = process.argv.includes("--verify-restore");
if (verifyRestore && !verify) throw new Error("--verify-restore requires --verify.");
if (verifyRestore && mobile) throw new Error("--verify-restore requires the loopback environment.");
if (verifyBuilt && !verify) throw new Error("--verify-built requires --verify.");
if (serveBuilt && (verify || mobile)) throw new Error("--serve-built is for manual review on loopback.");
if (built && !existsSync(join(root, ".release-id"))) throw new Error("Build the release before launching it.");
const release = built ? readFileSync(join(root, ".release-id"), "utf8").trim() : "";
if (built && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(release)) throw new Error("Build the release before launching it.");
if (built) {
  const required = ["application", "admin", "business", "courier"].map(app => join("apps", app, ".next", "BUILD_ID"));
  required.push(join("apps", "api", "dist", "main.js"));
  const missing = required.filter(path => !existsSync(join(root, path)));
  if (missing.length) throw new Error("Build outputs missing: " + missing.join(", "));
}
if (mobile && verify) throw new Error("Run local verification without --mobile.");
const publicUrls = { ...urls };
if (mobile) {
  for (const app of ["application", "business", "courier"]) {
    const url = new URL(process.env[`DEMO_${app.toUpperCase()}_ORIGIN`]);
    if (url.protocol !== "https:" || url.href !== url.origin + "/") throw Error("Expected an HTTPS demo origin.");
    publicUrls[app] = url.origin;
  }
}
const password = randomBytes(12).toString("base64url");
const demoMailer = {
  RESEND_API_KEY: process.env.DEMO_RESEND_API_KEY || "",
  AUTH_EMAIL_FROM: process.env.DEMO_AUTH_EMAIL_FROM || "",
};
if (Boolean(demoMailer.RESEND_API_KEY) !== Boolean(demoMailer.AUTH_EMAIL_FROM))
  throw Error("Configure both DEMO_RESEND_API_KEY and DEMO_AUTH_EMAIL_FROM for demo mail.");
const env = {
  NODE_ENV: mobile || built ? "production" : "development",
  YESPIZZ_RUNNING_RELEASE: release,
  YESPIZZ_VERIFY_BUILT: built ? "1" : "",
  YESPIZZ_MOBILE_DEMO_ORIGIN: mobile ? publicUrls.application : "",
  YESPIZZ_LOCAL_DEMO: "1",
  NEXT_PUBLIC_YESPIZ_OFFLINE: "0",
  YESPIZZ_API_URL: urls.api,
  BETTER_AUTH_URL: publicUrls.application,
  ADMIN_AUTH_URL: urls.admin,
  BUSINESS_AUTH_URL: publicUrls.business,
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  ADMIN_PASSWORD: password,
};
for (const name of ["ORDER", "BUSINESS", "ADMIN", "AUTH"]) {
  env[`${name}_DATABASE_PATH`] = join(databases, `${name.toLowerCase()}.sqlite`);
}
// Prevent local environment files from enabling external integrations during the demo.
for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_ENABLED",
  "RESEND_API_KEY", "AUTH_EMAIL_FROM", "GOOGLE_PLACES_API_KEY", "OSRM_API_URL", "APNS_PRIVATE_KEY",
  "FCM_PRIVATE_KEY", "GOOGLE_CLIENT_ID", "APPLE_CLIENT_ID", "ADMIN_AUTH_SECRET",
  "BUSINESS_AUTH_SECRET", "OBSERVE_APP_KEY", "OBSERVE_APP_SECRET",
  "CUSTOMER_AUTH_DATABASE_URL", "CUSTOMER_AUTH_DATABASE_DATABASE_URL_UNPOOLED",
  "COMMERCE_DATABASE_URL", "COMMERCE_POSTGRES_URL",
  "YESPIZZ_API_VERCEL_BYPASS_SECRET", "VERCEL"]) env[name] = "";
Object.assign(process.env, env);

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const children = [];
let stopping = false;
function stop() {
  stopping = true;
  for (const child of children) child.kill();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
function launch(app) {
  const bind = mobile && app !== "admin" ? "0.0.0.0" : host;
  const args = app === "api" ? ["dist/main.js"] : [next, mobile || built ? "start" : "dev", "-H", bind, "-p", String(ports[app])];
  const child = spawn(process.execPath, args, {
    cwd: join(root, "apps", app),
    env: { ...process.env, DEMO_RESEND_API_KEY: "", DEMO_AUTH_EMAIL_FROM: "",
      ...(app === "api" ? demoMailer : {}), PORT: String(ports[app]), HOST: host },
    stdio: "inherit",
  });
  children.push(child);
  child.on("exit", (code) => {
    if (stopping) return;
    console.error(`${app} exited (${code}).`);
    process.exitCode = 1;
    stop();
  });
}

async function waitFor(app, path = "/") {
  const url = urls[app] + path;
  let lastResult = "No response received";
  for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
      await response.body?.cancel();
      if (response.ok) return;
      lastResult = `HTTP ${response.status}`;
    } catch (error) {
      lastResult = error.cause?.code ?? error.name;
      if (lastResult === "EACCES" || lastResult === "EPERM") {
        throw new Error(`Local HTTP access denied for ${url} (${lastResult}).`, { cause: error });
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(`Could not start ${app} at ${url} (${lastResult}).`);
}

async function restoredSession(origin, prefix, email) {
  const login = await fetch(`${origin}${prefix}/auth/sign-in`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(10000),
  });
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  await login.body?.cancel();
  if (!login.ok || !cookie) throw new Error(`Could not sign in after restoring ${prefix}.`);
  return async path => {
    const response = await fetch(`${origin}${prefix}/${path}`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Restored data read returned HTTP ${response.status}.`);
    return response.json();
  };
}

async function checkRestoredAccount(email, reference, ticketId) {
  const read = await restoredSession(urls.application, "/api/v1", email);
  const [order, ticket] = await Promise.all([read(`orders/${reference}/tracking`), read(`support/tickets/${ticketId}`)]);
  if (order.reference !== reference || order.stage !== "delivered" || order.paymentStatus !== "paid" ||
      ticket.reference !== reference || ticket.status !== "resolved") throw new Error("Restored records did not match across the customer API.");
}

async function seed() {
  const { auth, db } = await staffStore("business");
  const hash = await (await auth.$context).password.hash(password);
  const orders = new DatabaseSync(env.ORDER_DATABASE_PATH);
  const record = orders.prepare("INSERT INTO commerce_records(scope,collection,id,data) VALUES(?,?,?,?)");
  try {
    const restaurants = ["Central", "Danube", "Market", "Park"].map((name, index) => {
      const owner = randomUUID();
      const email = `${name.toLowerCase()}@yespizz.demo`;
      db.prepare("INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").run(owner, name, email);
      db.prepare("INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,'credential',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").run(randomUUID(), owner, owner, hash);
      db.prepare("INSERT INTO restaurant_profile VALUES(?,?,'Vienna',?,'[\"pizza\"]')").run(owner, `Yespizz ${name}`, name.toLowerCase());
      db.prepare("INSERT INTO restaurant_terms VALUES(?,10,?,16.3738,2)").run(owner, 48.2082 + index * 0.014);
      record.run(owner, "restaurant", "settings", JSON.stringify({ accepting: true, minimum: 0, etaMinutes: 30, slotCapacity: 20 }));
      record.run(owner, "delivery-zones", "vienna", JSON.stringify({ name: "Vienna", prefixes: ["1"], active: true }));
      record.run(owner, "couriers", "demo-rider", JSON.stringify({ name: "Demo rider" }));
      const feedback = ["Crisp crust and fresh basil.", "Arrived warm, with plenty of mozzarella.", "Good flavour. I would prefer a thinner crust.", "The courier found the entrance easily."];
      record.run(owner, "reviews", "demo-rating", JSON.stringify({ rating: [5, 5, 4, 3][index], text: feedback[index], items: [String(index + 1)], at: new Date().toISOString(), published: true, demo: true }));
      return { email };
    });
    record.run("system", "configuration", "local-demo", "{}");
    record.run("admin", "content", "demo-home", JSON.stringify({
      placement: "home", headline: "Pizza night in Vienna", description: "Browse the menu and try a demo delivery.",
      destination: "/menu", published: true,
    }));
    record.run("admin", "promotions", "demo-welcome", JSON.stringify({
      code: "DEMO5", name: "Demo offer", amount: 500, minimum: 1500, active: true,
    }));
    return restaurants;
  } finally {
    orders.close();
  }
}

try {
  const { getAuth } = await import("../apps/api/dist/customer-auth.js");
  const customer = await (await getAuth()).$context;
  const customerEmail = "customer@yespizz.demo";
  const user = await customer.internalAdapter.createUser({ name: "Demo customer", email: customerEmail, emailVerified: true });
  await customer.internalAdapter.linkAccount({
    userId: user.id, accountId: user.id, providerId: "credential",
    password: await customer.password.hash(password),
  });
  const otherCustomerEmail = "other-customer@yespizz.demo";
  const otherCustomer = await customer.internalAdapter.createUser({ name: "Second demo customer", email: otherCustomerEmail, emailVerified: true });
  await customer.internalAdapter.linkAccount({
    userId: otherCustomer.id, accountId: otherCustomer.id, providerId: "credential",
    password: await customer.password.hash(password),
  });
  await staffStore("admin");
  if (built) launch("api");
  launch("application");
  await waitFor("application", "/api/v1/health");
  const restaurants = await seed();
  for (const app of ["api", "admin", "business", "courier"]) {
    if (app !== "api" || !built) launch(app);
  }
  await Promise.all(Object.keys(ports).map((app) => waitFor(app)));
  const config = { urls: publicUrls, adminEmail, restaurants, customerEmail, otherCustomerEmail, password, release };
  const credentials = join(storage, "demo.json");
  writeFileSync(credentials, JSON.stringify(config, null, 2), { mode: 0o600 });
  if (verify) {
    const runner = spawn(process.execPath, [join(root, "scripts", "verify-demo-http.mjs"), credentials], { stdio: "inherit" });
    children.push(runner);
    await new Promise((resolve, reject) => {
      runner.once("error", reject);
      runner.once("exit", code => code === 0 ? resolve() : reject(new Error(`HTTP verification exited with ${code}.`)));
    });
    if (verifyRestore) {
      const exited = children.filter(child => child.exitCode === null && child.signalCode === null)
        .map(child => new Promise(resolve => child.once("exit", resolve)));
      stop();
      await Promise.all(exited);
      children.length = 0;
      const backup = join(databases, "backup");
      const restored = join(databases, "restored");
      for (const [script, args] of [["backup-sqlite.mjs", [backup]], ["restore-sqlite.mjs", [backup, restored]]]) {
        execFileSync(process.execPath, [join(root, "scripts", script), ...args], { env, stdio: "pipe" });
      }
      const restoredOrders = new DatabaseSync(join(restored, "order.sqlite"), { readOnly: true });
      const restoredAuth = new DatabaseSync(join(restored, "auth.sqlite"), { readOnly: true });
      let restoredRecord;
      try {
        const order = restoredOrders.prepare(`SELECT o.stage, o.payment, o.shopper, o.reference, r.id AS ticket_id,
          json_extract(r.data, '$.status') AS ticket_status
          FROM commerce_orders o JOIN commerce_records r
            ON json_extract(r.data, '$.reference') = o.reference
          WHERE r.scope='admin' AND r.collection='support' AND o.stage='delivered'`).get();
        const account = order && restoredAuth.prepare('SELECT email FROM "user" WHERE id = ?').get(order.shopper);
        if (order?.payment !== "paid" || order?.ticket_status !== "resolved" || account?.email !== customerEmail) {
          throw new Error("Could not match the restored paid order, resolved support ticket and customer account.");
        }
        restoredRecord = order;
      } finally {
        restoredOrders.close();
        restoredAuth.close();
      }
      for (const name of ["ORDER", "BUSINESS", "ADMIN", "AUTH"]) {
        process.env[`${name}_DATABASE_PATH`] = join(restored, `${name.toLowerCase()}.sqlite`);
      }
      stopping = false;
      launch("api");
      await waitFor("api");
      const frontends = ["application", "admin", "business", "courier"];
      for (const app of frontends) launch(app);
      await Promise.all(frontends.map(app => waitFor(app)));
      await checkRestoredAccount(customerEmail, restoredRecord.reference, restoredRecord.ticket_id);
      const readAdmin = await restoredSession(urls.admin, "/api/v1/admin", adminEmail);
      const [adminOrder, tickets] = await Promise.all([readAdmin(`orders/${restoredRecord.reference}`), readAdmin("support")]);
      if (adminOrder.reference !== restoredRecord.reference || adminOrder.stage !== "delivered" || adminOrder.paymentStatus !== "paid" ||
          !tickets.some(ticket => ticket.id === restoredRecord.ticket_id && ticket.reference === adminOrder.reference && ticket.status === "resolved")) {
        throw new Error("Restored records did not match across the admin API.");
      }
      console.log("Verified the restored customer account, paid order and resolved support ticket over HTTP.");
    }
    stop();
  } else {
    console.log("\nDemo ready\n", publicUrls, "\nCredentials:", credentials);
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  stop();
}
