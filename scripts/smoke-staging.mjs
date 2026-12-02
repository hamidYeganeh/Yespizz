import { createHmac } from "node:crypto";
import { orderDeliveryTime } from "../packages/ui/src/order-delivery-time.ts";
import { publicHttpsOrigin } from "./public-https-origin.mjs";

const anonymous = body => body === null;
const setup = process.argv.includes("--setup");
const intakePaused = process.argv.includes("--intake-paused");
if (intakePaused && (setup || process.argv.includes("--delivery"))) {
  throw new Error("Run --intake-paused separately after setting up Stripe Test and pausing all branches.");
}
const expectedRelease = process.env.PILOT_EXPECTED_RELEASE;
if ((setup || expectedRelease) && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedRelease ?? "")) {
  throw new Error("Set PILOT_EXPECTED_RELEASE to the deployed Git commit SHA before verifying a release.");
}
const origins = Object.fromEntries(["BETTER_AUTH_URL", "ADMIN_AUTH_URL", "BUSINESS_AUTH_URL", "COURIER_PUBLIC_URL"].map(key => {
  try { return [key, publicHttpsOrigin(process.env[key])]; }
  catch { throw new Error(`${key} must be a public HTTPS origin.`); }
}));
if (new Set(Object.values(origins).map(url => url.origin)).size !== 4) {
  throw new Error("Use a separate HTTPS origin for each app.");
}
const accounts = [
  ["Customer", "CUSTOMER", "BETTER_AUTH_URL", "/api/v1/auth", "__Secure-better-auth.session_token"],
  ["Admin", "ADMIN", "ADMIN_AUTH_URL", "/api/v1/admin/auth", "__Secure-yespiz-admin.session_token"],
  ["Restaurant", "RESTAURANT", "BUSINESS_AUTH_URL", "/api/v1/business/auth", "__Secure-yespiz-business.session_token"],
];

const checks = [
  ["Customer home", "BETTER_AUTH_URL", "/", 200],
  ["Customer sign-in methods", "BETTER_AUTH_URL", "/api/v1/auth/providers", 200,
    body => typeof body?.apple === "boolean" && typeof body.google === "boolean"],
  ["Order database", "BETTER_AUTH_URL", "/api/v1/health", 200, body => body?.ok === true &&
    (!expectedRelease || (body.release === expectedRelease && body.apiRelease === body.release))],
  [setup ? "Checkout disabled before provider setup" : "Stripe Test payment configuration", "BETTER_AUTH_URL", "/api/v1/integrations/payments", 200,
    body => body?.enabled === !setup && body.stripeTestMode === !setup],
  [setup ? "Restaurant endpoint with checkout disabled" : intakePaused ? "All branches paused" : "Connected checkout", "BETTER_AUTH_URL", "/api/v1/restaurants", 200, body =>
    Array.isArray(body) && body.length > 0 && body.every(shop => shop.demoPayment === false) &&
    (setup ? body.every(shop => shop.paymentsAvailable === false) :
      intakePaused ? body.every(shop => shop.accepting === false) : body.some(shop => shop.accepting === true && shop.paymentsAvailable === true))],
  ["Shared menu", "BETTER_AUTH_URL", "/api/v1/restaurants/yespizz/menu", 200, body => Array.isArray(body) && (setup || intakePaused || body.some(item => item.available))],
  ["Admin entry", "ADMIN_AUTH_URL", "/", 200],
  ["Restaurant entry", "BUSINESS_AUTH_URL", "/", 307],
  ["Courier entry", "COURIER_PUBLIC_URL", "/", 200],
  ["Courier shift required", "COURIER_PUBLIC_URL", "/api/courier", 401, body => typeof body?.error === "string"],
];

for (const [label, , setting, prefix, cookieName] of accounts) {
  checks.push([`${label} rejects an invalid session`, setting, `${prefix}/session`, 401, anonymous,
    { Cookie: `${cookieName}=invalid-smoke-session` }]);
}

if (expectedRelease) {
  for (const [label, setting] of [
    ["Admin", "ADMIN_AUTH_URL"], ["Restaurant", "BUSINESS_AUTH_URL"], ["Courier", "COURIER_PUBLIC_URL"],
  ]) {
    checks.push([label + " running release", setting, "/api/release", 200,
      body => body?.release === expectedRelease]);
  }
}

async function check([name, setting, path, expected, validate, headers]) {
  const base = origins[setting];
  const url = new URL(path, base);
  const response = await fetch(url, { redirect: "manual", headers, signal: AbortSignal.timeout(10_000) });
  if (expectedRelease && response.headers.get("x-yespizz-release") !== expectedRelease) {
    await response.body?.cancel();
    throw new Error("The response did not come from the expected staging release.");
  }
  if (["/api/release", "/api/v1/health", "/api/v1/auth/providers"].includes(path) &&
      !response.headers.get("cache-control")?.split(",").some(directive => directive.trim().toLowerCase() === "no-store")) {
    await response.body?.cancel();
    throw new Error("This endpoint must return Cache-Control: no-store.");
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

if (intakePaused) {
  const postcode = process.env.PILOT_DELIVERY_POSTCODE;
  if (!/^[0-9]{4}$/.test(postcode ?? "")) throw new Error("Set PILOT_DELIVERY_POSTCODE to an approved postcode inside the delivery area.");
  checks.push(["Previously available postcode blocked during intake pause", "BETTER_AUTH_URL",
    "/api/v1/delivery/availability?postalCode=" + postcode, 200, body => body?.unavailable === true]);
}

if (process.argv.includes("--delivery")) {
  const inside = process.env.PILOT_DELIVERY_POSTCODE;
  const outside = process.env.PILOT_OUTSIDE_POSTCODE;
  const minimum = process.env.PILOT_DELIVERY_MINIMUM_CENTS;
  const fee = process.env.PILOT_DELIVERY_FEE_CENTS;
  if (![inside, outside].every(value => /^[0-9]{4}$/.test(value ?? "")) || inside === outside ||
      ![minimum, fee].every(value => /^[0-9]{1,6}$/.test(value ?? ""))) {
    throw new Error("Provide distinct pilot delivery postcodes and approved minimum and fee in cents.");
  }
  const route = "/api/v1/delivery/availability?postalCode=";
  checks.push(["Postcode within the pilot delivery area", "BETTER_AUTH_URL", route + inside, 200,
    body => body?.minimum === Number(minimum) && body?.fee === Number(fee) &&
      Number.isFinite(body.etaMinutes) && body.etaMinutes > 0 &&
      (body.scheduledAt === null || (typeof body.scheduledAt === "string" && Date.parse(body.scheduledAt) > Date.now()))]);
  checks.push(["Postcode outside the pilot delivery area", "BETTER_AUTH_URL", route + outside, 200,
    body => body?.unavailable === true]);
}

const results = await Promise.allSettled(checks.map(check));
for (const [index, result] of results.entries()) {
  if (result.status === "fulfilled") console.log(`PASS ${result.value}`);
  else {
    console.error(`FAIL ${checks[index][0]}. ${result.reason.message}`);
    process.exitCode = 1;
  }
}
async function verifySession([label, role, setting, prefix, cookieName]) {
  const email = process.env[`PILOT_${role}_EMAIL`]?.trim();
  const password = process.env[`PILOT_${role}_PASSWORD`];
  if (!email || !password) throw new Error("Test account email and password required.");
  const base = origins[setting];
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
  const pair = cookie?.split(";")[0];
  if (!pair || pair.length <= cookieName.length + 1 || !/;\s*secure(?:;|$)/i.test(cookie) || !/;\s*httponly(?:;|$)/i.test(cookie) ||
      /;\s*domain=/i.test(cookie) || !/;\s*path=\/(?:;|$)/i.test(cookie) || !/;\s*samesite=(?:lax|strict)(?:;|$)/i.test(cookie)) {
    throw new Error("Expected a nonempty Secure, HttpOnly, host-only session cookie with Path=/ and SameSite=Lax or Strict.");
  }
  const session = await request("/session", { headers: { Cookie: pair } });
  const body = await session.json().catch(() => null);
  if (!session.ok || body?.user?.email?.toLowerCase() !== email.toLowerCase()) {
    throw new Error(`Session did not match the signed-in account (HTTP ${session.status}).`);
  }
  return { base, prefix: prefix.slice(0, -5), cookie: pair };
}

const orderCheck = ["--order", "--unpaid", "--unassigned", "--configured-order", "--stripe-payment", "--stripe-refund", "--courier-location"].some(flag => process.argv.includes(flag));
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
      await verifyRestaurantPolling(restaurant.value);
      await verifyStream(restaurant.value);
      console.log("PASS Restaurant stream delivered snapshots and heartbeats before and after reconnect, and polling returned orders between connections.");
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
  if (!isCurrentUncachedResponse(response)) {
    await response.body.cancel();
    throw new Error("Expected an uncached stream from the current release.");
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

function isCurrentUncachedResponse(response) {
  return (!expectedRelease || response.headers.get("x-yespizz-release") === expectedRelease) &&
    response.headers.get("cache-control")?.split(",").some(value => value.trim().toLowerCase() === "no-store");
}

async function verifyRestaurantPolling({ base, prefix, cookie }) {
  const response = await fetch(new URL(prefix + "/orders", base), {
    redirect: "error", headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok || !isCurrentUncachedResponse(response)) {
    await response.body?.cancel();
    throw new Error(`Expected uncached restaurant orders from the current release (HTTP ${response.status}).`);
  }
  if (!Array.isArray(await response.json())) throw new Error("Polling must return a restaurant order list.");
}

async function verifyStripeCheckout(reference, total, unpaid) {
  const id = process.env.PILOT_STRIPE_CHECKOUT_SESSION_ID;
  const key = process.env.PILOT_STRIPE_READ_KEY;
  if (!/^cs_test_[a-z0-9]+$/i.test(id ?? "") || !/^rk_test_[a-z0-9]+$/i.test(key ?? "")) {
    throw new Error("Set the Stripe Test checkout session ID and restricted read key.");
  }
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions/" + id, {
    headers: { Authorization: "Bearer " + key },
    redirect: "error", signal: AbortSignal.timeout(10000),
  }).catch(() => { throw new Error("Could not connect to Stripe Test."); });
  const checkout = await response.json().catch(() => null);
  const statusMatches = unpaid ? checkout?.payment_status === "unpaid"
    : checkout?.status === "complete" && checkout.payment_status === "paid" &&
      /^pi_[a-z0-9]+$/i.test(checkout.payment_intent ?? "");
  if (!response.ok || checkout?.id !== id || checkout.livemode !== false || checkout.mode !== "payment" ||
      !statusMatches || checkout.client_reference_id !== reference || checkout.metadata?.reference !== reference ||
      checkout.amount_total !== total || checkout.currency !== "eur") {
    throw new Error(`Stripe Test checkout did not match the order, payment state and EUR total (HTTP ${response.status}).`);
  }
  const customerOrigin = origins.BETTER_AUTH_URL.origin;
  const success = new URL(`/orders/${encodeURIComponent(reference)}`, customerOrigin);
  success.searchParams.set("payment", "return");
  const cancel = new URL("/payment", customerOrigin);
  cancel.searchParams.set("resume", reference);
  cancel.searchParams.set("payment", "cancelled");
  if (checkout.success_url !== success.href || checkout.cancel_url !== cancel.href) {
    throw new Error("Stripe Test checkout return URLs did not match the customer origin and order.");
  }
  console.log(`PASS Stripe Test checkout matches the ${unpaid ? "unpaid" : "paid"} order, EUR total, and both return URLs.`);
  return checkout.payment_intent;
}

async function verifyOrder(sessions) {
  const { PILOT_ORDER_REFERENCE: reference, PILOT_ORDER_TOTAL_CENTS: amount,
    PILOT_ORDER_STAGE: stage, PILOT_COURIER_SHIFT_TOKEN: shift,
    PILOT_ORDER_PAYMENT_STATUS: payment = "paid" } = process.env;
  const total = Number(amount);
  const unpaid = process.argv.includes("--unpaid");
  if (unpaid && ["--stripe-refund", "--courier-location", "--configured-order"].some(flag => process.argv.includes(flag))) {
    throw new Error("Run refund, courier and configured-order checks after payment.");
  }
  const validCheckpoint = unpaid
    ? stage === "pending_payment" && ["pending", "failed"].includes(payment)
    : ["cancelled", "rejected"].includes(stage) ? ["refund_pending", "refunded"].includes(payment)
      : ["ready", "out_for_delivery", "delivered"].includes(stage) && payment === "paid";
  if (!/^FIT[0-9a-f-]{36}$/i.test(reference ?? "") || !Number.isSafeInteger(total) || total <= 0 ||
      !validCheckpoint) {
    throw new Error("Set a valid pilot order reference, total in cents, and a supported stage and payment status.");
  }
  const unassigned = process.argv.includes("--unassigned");
  if (unassigned && (stage !== "ready" || process.argv.includes("--courier-location"))) {
    throw new Error("Use --unassigned for a ready order before assigning a courier.");
  }
  const withCourier = !unassigned && ["ready", "out_for_delivery"].includes(stage);
  if (withCourier && !/^[a-f0-9]{64}$/i.test(shift ?? "")) throw new Error("An active courier shift token is required.");
  async function read(base, path, cookie, label) {
    const response = await fetch(new URL(path, base), {
      redirect: "error", headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}.`);
    if (expectedRelease && response.headers.get("x-yespizz-release") !== expectedRelease) {
      await response.body?.cancel();
      throw new Error(`${label} did not respond from the expected staging release.`);
    }
    return response.json();
  }
  const orderPath = "/orders/" + reference;
  const reads = sessions.slice(0, unpaid ? 2 : sessions.length).map(({ base, prefix, cookie }, index) =>
    read(base, prefix + orderPath + (index === 0 ? "/tracking" : ""), cookie, accounts[index][0]));
  if (withCourier) {
    const origin = origins.COURIER_PUBLIC_URL;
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
    if (stage !== "out_for_delivery" && Object.hasOwn(order, "courierLocation")) {
      throw new Error(`${accounts[index]?.[0] ?? "Courier"} exposed courier coordinates outside active delivery.`);
    }
  }
  if (unpaid) {
    const { base, prefix, cookie } = sessions[2];
    const queue = await read(base, prefix + "/orders", cookie, "Restaurant queue");
    if (!Array.isArray(queue) || queue.some(order => order.reference === reference) || orders[1].receipt !== null) {
      throw new Error("An unpaid checkout must stay out of the restaurant queue and have no sent receipt.");
    }
    console.log("PASS The unpaid order matches in customer and admin, with no sent receipt or restaurant queue entry.");
    if (process.argv.includes("--stripe-payment")) await verifyStripeCheckout(reference, total, true);
    return;
  }
  if (unassigned && orders.slice(1, accounts.length).some(order => order.courierId !== null)) {
    throw new Error("Admin and restaurant must show that the ready order has no courier.");
  }
  if (["ready", "out_for_delivery"].includes(stage)) {
    const expected = orderDeliveryTime(orders[0]);
    for (const [index, order] of orders.slice(1, accounts.length).entries()) {
      if (orderDeliveryTime(order) !== expected) {
        throw new Error(`${accounts[index + 1][0]} did not agree with the customer delivery estimate.`);
      }
    }
    if (withCourier && orders[accounts.length]?.deliveryEstimate !== expected) {
      throw new Error("Courier did not agree with the customer delivery estimate.");
    }
    console.log(unassigned
      ? "PASS The ready order is unassigned and the customer, admin and restaurant agree on the delivery estimate."
      : "PASS Customer, admin, restaurant and courier agree on the active delivery estimate.");
  }
  if (process.argv.includes("--configured-order")) {
    const configuration = line => JSON.stringify([line.size ?? null, line.toppings, line.removed]);
    const lineSignature = lines => JSON.stringify(lines.map(line => [line.id, line.name, line.quantity, line.unitPrice,
      configuration(line), line.baseAllergens ?? []]));
    const lines = receipt.lines;
    if (!Array.isArray(lines) || !lines.some((line, index) => lines.slice(index + 1).some(other =>
      line.id === other.id && configuration(line) !== configuration(other)))) {
      throw new Error("The receipt must contain two distinct configurations of the same product.");
    }
    for (const [index, order] of orders.slice(0, accounts.length).entries()) {
      if (!Array.isArray(order.lines) || lineSignature(order.lines) !== lineSignature(lines)) {
        throw new Error(`${accounts[index][0]} did not match the receipt's order lines and configurations.`);
      }
    }
    console.log("PASS Customer, admin and restaurant agree on the configured lines and recorded base allergens.");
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
        read(origins.COURIER_PUBLIC_URL, "/api/courier", "courier-shift=" + shift, "Courier"),
      ]);
      matches = matchingLocation(tracked, Array.isArray(jobs) ? jobs.find(job => job.reference === reference) : null);
    }
    if (!matches) throw new Error("Customer and courier did not return the same recent location update.");
    console.log("PASS Customer and courier agree on the latest location update and routing status.");
  }
  let stripePaymentIntent;
  const stripeRefund = process.argv.includes("--stripe-refund");
  if (process.argv.includes("--stripe-payment") || stripeRefund) {
    if (!["paid", "refunded"].includes(payment)) throw new Error("Use a paid or refunded checkpoint for --stripe-payment.");
    stripePaymentIntent = await verifyStripeCheckout(reference, total, false);
  }
  if (stripeRefund) {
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
        refund.status !== "succeeded" || refund.amount !== total || refund.currency !== "eur" ||
        refund.payment_intent !== stripePaymentIntent) {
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
    const base = origins.BETTER_AUTH_URL;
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
