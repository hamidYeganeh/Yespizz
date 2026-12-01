import { createHmac } from "node:crypto";

const anonymous = body => body === null;
const sessionHeaders = { Cookie: "__Secure-better-auth.session_token=invalid-smoke-session" };

const checks = [
  ["Customer home", "BETTER_AUTH_URL", "/", 200],
  ["Customer session proxy", "BETTER_AUTH_URL", "/api/v1/auth/session", 401, anonymous, sessionHeaders],
  ["Order database", "BETTER_AUTH_URL", "/api/v1/health", 200, body => body?.ok === true &&
    (!process.env.PILOT_EXPECTED_RELEASE || (body.release === process.env.PILOT_EXPECTED_RELEASE && body.apiRelease === body.release))],
  ["Payment configuration", "BETTER_AUTH_URL", "/api/v1/integrations/payments", 200, body => body?.enabled === true],
  ["Connected checkout", "BETTER_AUTH_URL", "/api/v1/restaurants", 200, body =>
    Array.isArray(body) && body.some(shop => shop.accepting === true && shop.paymentsAvailable === true) &&
    body.every(shop => shop.demoPayment === false)],
  ["Shared menu", "BETTER_AUTH_URL", "/api/v1/restaurants/yespizz/menu", 200, body => Array.isArray(body) && body.some(item => item.available)],
  ["Admin entry", "ADMIN_AUTH_URL", "/", 200],
  ["Admin session proxy", "ADMIN_AUTH_URL", "/api/v1/admin/auth/session", 401, anonymous, sessionHeaders],
  ["Restaurant entry", "BUSINESS_AUTH_URL", "/", 307],
  ["Restaurant session proxy", "BUSINESS_AUTH_URL", "/api/v1/business/auth/session", 401, anonymous, sessionHeaders],
  ["Courier entry", "COURIER_PUBLIC_URL", "/", 200],
  ["Courier shift required", "COURIER_PUBLIC_URL", "/api/courier", 401, body => typeof body?.error === "string"],
];

if (process.env.PILOT_EXPECTED_RELEASE) {
  for (const [label, setting] of [
    ["Admin", "ADMIN_AUTH_URL"], ["Restaurant", "BUSINESS_AUTH_URL"], ["Courier", "COURIER_PUBLIC_URL"],
  ]) {
    checks.push([label + " running release", setting, "/api/release", 200,
      body => body?.release === process.env.PILOT_EXPECTED_RELEASE]);
  }
}

async function check([name, setting, path, expected, validate, headers]) {
  const base = new URL(process.env[setting] ?? "");
  if (base.protocol !== "https:") throw new Error("HTTPS origin required.");
  const url = new URL(path, base);
  const response = await fetch(url, { redirect: "manual", headers, signal: AbortSignal.timeout(10_000) });
  const release = process.env.PILOT_EXPECTED_RELEASE;
  if (release && response.headers.get("x-yespizz-release") !== release) {
    await response.body?.cancel();
    throw new Error("The response did not come from the expected staging release.");
  }
  if (response.status !== expected) throw new Error(`Expected HTTP ${expected}, received ${response.status}.`);
  if (validate) {
    if (!response.headers.get("content-type")?.includes("application/json") || !validate(await response.json())) {
      throw new Error("Unexpected API response.");
    }
  } else if (expected === 307) {
    const destination = response.headers.get("location");
    await response.body?.cancel();
    if (!destination || new URL(destination, url).href !== new URL("/onboarding", base).href) {
      throw new Error("Expected the restaurant onboarding redirect.");
    }
  } else {
    const type = response.headers.get("content-type");
    await response.body?.cancel();
    if (!type?.includes("text/html")) throw new Error("Expected an HTML page.");
  }
  return name;
}

const results = await Promise.allSettled(checks.map(check));
for (const [index, result] of results.entries()) {
  if (result.status === "fulfilled") console.log(`PASS ${result.value}`);
  else {
    console.error(`FAIL ${checks[index][0]}. ${result.reason.message}`);
    process.exitCode = 1;
  }
}
const accounts = [
  ["Customer", "CUSTOMER", "BETTER_AUTH_URL", "/api/v1/auth", "__Secure-better-auth.session_token"],
  ["Admin", "ADMIN", "ADMIN_AUTH_URL", "/api/v1/admin/auth", "__Secure-yespiz-admin.session_token"],
  ["Restaurant", "RESTAURANT", "BUSINESS_AUTH_URL", "/api/v1/business/auth", "__Secure-yespiz-business.session_token"],
];

async function verifySession([label, role, setting, prefix, cookieName]) {
  const email = process.env[`PILOT_${role}_EMAIL`]?.trim();
  const password = process.env[`PILOT_${role}_PASSWORD`];
  if (!email || !password) throw new Error("Test account email and password required.");
  const base = new URL(process.env[setting] ?? "");
  if (base.protocol !== "https:" || base.href !== base.origin + "/") throw new Error("HTTPS origin required.");
  const request = (path, init) => fetch(new URL(prefix + path, base), {
    redirect: "error", signal: AbortSignal.timeout(10_000), ...init,
  });
  const login = await request("/sign-in", {
    method: "POST",
    headers: { Origin: base.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  await login.body?.cancel();
  if (!login.ok) throw new Error(`Sign-in returned HTTP ${login.status}.`);
  const cookie = login.headers.getSetCookie().find(header => header.startsWith(cookieName + "="));
  if (!cookie || !/;\s*secure(?:;|$)/i.test(cookie) || !/;\s*httponly(?:;|$)/i.test(cookie) ||
      /;\s*domain=/i.test(cookie) || !/;\s*path=\/(?:;|$)/i.test(cookie)) {
    throw new Error("Expected a Secure, HttpOnly, host-only session cookie with Path=/.");
  }
  const session = await request("/session", { headers: { Cookie: cookie.split(";")[0] } });
  const body = await session.json().catch(() => null);
  if (!session.ok || body?.user?.email?.toLowerCase() !== email.toLowerCase()) {
    throw new Error(`Session did not match the signed-in account (HTTP ${session.status}).`);
  }
  return { base, prefix: prefix.slice(0, -5), cookie: cookie.split(";")[0] };
}

const orderCheck = ["--order", "--stripe-refund", "--courier-location"].some(flag => process.argv.includes(flag));
const streamCheck = process.argv.includes("--stream");
if (process.argv.includes("--sessions") || orderCheck || streamCheck) {
  const sessions = await Promise.allSettled(accounts.map(verifySession));
  for (const [index, result] of sessions.entries()) {
    const label = accounts[index][0];
    if (result.status === "fulfilled") console.log(`PASS ${label} signed-in session`);
    else {
      console.error(`FAIL ${label} signed-in session. ${result.reason.message}`);
      process.exitCode = 1;
    }
  }
  const restaurant = sessions[2];
  if (streamCheck && restaurant.status === "fulfilled") {
    try {
      await verifyStream(restaurant.value);
      console.log("PASS Restaurant order stream delivered an initial snapshot and heartbeat.");
    } catch (error) {
      console.error("FAIL Restaurant order stream. " + error.message);
      process.exitCode = 1;
    }
  }
  if (orderCheck && sessions.every(result => result.status === "fulfilled")) {
    try {
      await verifyOrder(sessions.map(result => result.value));
    } catch (error) {
      console.error("FAIL Shared order. " + error.message);
      process.exitCode = 1;
    }
  }
}

async function verifyStream({ base, prefix, cookie }) {
  const response = await fetch(new URL(prefix + "/orders/stream", base), {
    redirect: "error",
    headers: { Accept: "text/event-stream", Cookie: cookie },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/event-stream") || !response.body) {
    await response.body?.cancel();
    throw new Error(`Expected an event stream (HTTP ${response.status}).`);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let receivedSnapshot = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Stream closed before the snapshot and heartbeat were received.");
      buffer += value;
      for (let boundary; (boundary = /\r?\n\r?\n/.exec(buffer));) {
        const frame = buffer.slice(0, boundary.index);
        const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trimStart()).join("\n");
        const event = frame.split(/\r?\n/).find(line => line.startsWith("event:"))?.slice(6).trim();
        if (event === "heartbeat" && receivedSnapshot && data) return;
        if ((!event || event === "message") && data) {
          if (!Array.isArray(JSON.parse(data))) throw new Error("Order snapshot must be an array.");
          receivedSnapshot = true;
        }
        buffer = buffer.slice(boundary.index + boundary[0].length);
      }
      if (buffer.length > 8 * 1024 * 1024) throw new Error("Order snapshot exceeded the smoke test size limit.");
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function verifyOrder(sessions) {
  const { PILOT_ORDER_REFERENCE: reference, PILOT_ORDER_TOTAL_CENTS: amount,
    PILOT_ORDER_STAGE: stage, PILOT_COURIER_SHIFT_TOKEN: shift,
    PILOT_ORDER_PAYMENT_STATUS: payment = "paid" } = process.env;
  const total = Number(amount);
  if (!/^FIT[0-9a-f-]{36}$/i.test(reference ?? "") || !Number.isSafeInteger(total) || total <= 0 ||
      !["ready", "out_for_delivery", "delivered", "cancelled", "rejected"].includes(stage) ||
      !(["cancelled", "rejected"].includes(stage) ? ["refund_pending", "refunded"].includes(payment) : payment === "paid")) {
    throw new Error("Set a valid pilot order reference, total in cents, and a supported stage and payment status.");
  }
  const withCourier = ["ready", "out_for_delivery"].includes(stage);
  if (withCourier && !/^[a-f0-9]{64}$/i.test(shift ?? "")) throw new Error("An active courier shift token is required.");
  async function read(base, path, cookie, label) {
    const response = await fetch(new URL(path, base), {
      redirect: "error", headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}.`);
    return response.json();
  }
  const orderPath = "/orders/" + reference;
  const reads = sessions.map(({ base, prefix, cookie }, index) =>
    read(base, prefix + orderPath + (index === 0 ? "/tracking" : ""), cookie, accounts[index][0]));
  if (withCourier) {
    const origin = new URL(process.env.COURIER_PUBLIC_URL);
    if (origin.protocol !== "https:" || origin.href !== origin.origin + "/") throw new Error("Courier HTTPS origin required.");
    reads.push(read(origin, "/api/courier", "courier-shift=" + shift, "Courier").then(jobs =>
      Array.isArray(jobs) ? jobs.find(job => job.reference === reference) : null));
  }
  const customer = sessions[0];
  const [orders, receipt] = await Promise.all([
    Promise.all(reads),
    read(customer.base, customer.prefix + orderPath + "/receipt", customer.cookie, "Customer receipt"),
  ]);
  if (receipt?.reference !== reference || receipt.total !== total || receipt.currency !== "eur" || receipt.paymentStatus !== payment) {
    throw new Error("Customer receipt did not match the order, payment status and EUR total.");
  }
  for (const [index, order] of orders.entries()) {
    if (order?.reference !== reference || order.total !== total || order.currency !== "eur" || order.stage !== stage || (index < accounts.length && order.paymentStatus !== payment)) {
      throw new Error(`${accounts[index]?.[0] ?? "Courier"} did not return the expected order, stage, payment status and EUR total.`);
    }
  }
  if (process.argv.includes("--courier-location")) {
    if (stage !== "out_for_delivery") throw new Error("Courier location verification requires an out_for_delivery order.");
    function matchingLocation(tracked, courier) {
      const location = tracked?.courierLocation;
      const age = Date.now() - Date.parse(location?.at);
      return tracked?.stage === stage && courier?.stage === stage &&
        Number.isFinite(age) && age >= -10000 && age <= 120000 &&
        courier.locationUpdatedAt === location.at &&
        courier.routingAvailable === location.routingAvailable;
    }
    let matches = matchingLocation(orders[0], orders.at(-1));
    for (let attempt = 0; !matches && attempt < 2; attempt++) {
      const [tracked, jobs] = await Promise.all([
        read(customer.base, customer.prefix + orderPath + "/tracking", customer.cookie, "Customer tracking"),
        read(process.env.COURIER_PUBLIC_URL, "/api/courier", "courier-shift=" + shift, "Courier"),
      ]);
      matches = matchingLocation(tracked, Array.isArray(jobs) ? jobs.find(job => job.reference === reference) : null);
    }
    if (!matches) throw new Error("Customer and courier did not return the same recent location update.");
    console.log("PASS Customer and courier agree on the latest location update and routing status.");
  }
  if (process.argv.includes("--stripe-refund")) {
    const id = process.env.PILOT_STRIPE_REFUND_ID;
    const key = process.env.PILOT_STRIPE_READ_KEY;
    if (payment !== "refunded" || !/^re_[a-z0-9]+$/i.test(id ?? "") || !/^rk_test_[a-z0-9]+$/i.test(key ?? "")) {
      throw new Error("Set PILOT_STRIPE_READ_KEY and PILOT_STRIPE_REFUND_ID and use the refunded checkpoint.");
    }
    const response = await fetch("https://api.stripe.com/v1/refunds/" + id, {
      headers: { Authorization: "Bearer " + key },
      redirect: "error", signal: AbortSignal.timeout(10000),
    }).catch(() => { throw new Error("Could not connect to Stripe Test."); });
    const refund = await response.json().catch(() => null);
    if (!response.ok || refund?.id !== id || refund.metadata?.reference !== reference ||
        refund.status !== "succeeded" || refund.amount !== total || refund.currency !== "eur") {
      throw new Error(`Stripe Test refund did not match the order and EUR total (HTTP ${response.status}).`);
    }
    console.log("PASS Stripe Test refund matches the order and EUR total.");
  }
  console.log(`PASS Shared order ${reference} at ${stage} (${payment}) in ${orders.length} interfaces and the customer receipt.`);
}

if (process.argv.includes("--webhook")) {
  try {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret?.startsWith("whsec_")) throw new Error("Set the staging webhook signing secret.");
    const base = new URL(process.env.BETTER_AUTH_URL ?? "");
    if (base.protocol !== "https:" || base.href !== base.origin + "/") throw new Error("Customer HTTPS origin required.");
    const url = new URL("/api/v1/webhooks/stripe", base);
    // This event type is deliberately outside all payment and refund handlers.
    const body = JSON.stringify({ type: "yespizz.staging.probe", data: { object: {} } });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
    for (const [digest, expected] of [["0".repeat(64), 400], [signature, 200]]) {
      const response = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { "Content-Type": "application/json", "Stripe-Signature": `t=${timestamp},v1=${digest}` },
        body,
      });
      const json = await response.json().catch(() => null);
      if (response.status !== expected ||
          (expected === 200 ? json?.received !== true : json?.error !== "Invalid payment webhook signature.")) {
        throw new Error(`Expected webhook HTTP ${expected}; received ${response.status}.`);
      }
    }
    console.log("PASS Stripe webhook rejects invalid signatures and acknowledges the signed probe.");
  } catch (error) {
    console.error("FAIL Stripe webhook. " + error.message);
    process.exitCode = 1;
  }
}
