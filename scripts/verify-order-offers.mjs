import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http2 from "node:http2";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const url = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(url)) return next(url.href, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith("file:") && url.endsWith(".json")) return {
      format: "module", source: "export default " + readFileSync(new URL(url), "utf8"), shortCircuit: true,
    };
    return next(url, context);
  },
});

const directory = mkdtempSync(join(tmpdir(), "yespizz-offers-"));
process.env.ORDER_DATABASE_PATH = join(directory, "orders.sqlite");
process.env.BUSINESS_DATABASE_PATH = join(directory, "business.sqlite");
delete process.env.STRIPE_CONNECT_ENABLED;
delete process.env.FCM_PRIVATE_KEY;
delete process.env.APNS_PRIVATE_KEY;
const { withCommerce, insertOrder, rankOffers, transition, saveOrder, findOrder, getRecord, writeRecord, ordersNeedingAttention, publicOrder } =
  await import("../packages/ui/src/commerce-store.ts");
const { staffCommerce } = await import("../packages/ui/src/commerce-staff.ts");
const { activateShift, endShift, handoff, jobs, plan, shiftCode, updateCourierLocation } =
  await import("../packages/ui/src/couriers.ts");
const { addSupportMessage, ticketFor } = await import("../packages/ui/src/commerce-support.ts");
const { checkPayment, localDemo, stripeWebhook, startPayment, settleDelivery, refundPayment } = await import("../packages/ui/src/commerce-payment.ts");
const { sendOrderPush } = await import("../packages/ui/src/commerce-push.ts");
const { catalog, delivery, previewDelivery, slots, quoteWithOffers } = await import("../apps/application/src/lib/commerce.ts");
const { matchesRequestOrigin } = await import("../packages/staff/api-client.ts");
const { addConfiguredLine, addConfiguredLines, readConfiguredBasket } = await import("../apps/application/src/app/payment/cart.ts");
const shops = ["alpha", "beta"].map(owner => ({ owner, latitude: 48.2, longitude: 16.3 }));

function seed(reference, pending = false, baseAllergens) {
  withCommerce(db => {
    const order = insertOrder(db, {
      reference, owner: "yespizz", shopper: "test", guest: "",
      lines: [{ id: "2", name: "Margherita", quantity: 1, unitPrice: 1700, toppings: [], removed: [], baseAllergens }],
      subtotal: 1700, discount: 0, deliveryFee: 0, total: 1700, currency: "eur", etaMinutes: 40,
      address: { line: "Test", city: "Vienna", postalCode: "1010" },
    });
    if (pending) order.sessionId = "cs_fixture";
    else {
      transition(order, "received");
      order.paymentStatus = "paid";
    }
    saveOrder(db, order);
    rankOffers(db, reference, undefined, shops);
  }, true);
}

function staffRequest(path, method, body, owner, role) {
  const origin = "http://localhost:7033";
  const request = new Request(origin + "/api/v1/business/" + path.join("/"), {
    method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return staffCommerce(request, path, owner, role);
}
const accept = (reference, owner) => staffRequest(["orders", reference, "status"], "PATCH", { stage: "accepted" }, owner);

function paymentEvent(type, object, validSignature = true) {
  const secret = "local-webhook-test";
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  const body = JSON.stringify({ type, data: { object } });
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", validSignature ? secret : "wrong-secret").update(timestamp + "." + body).digest("hex");
  return stripeWebhook(new Request("http://localhost:7031/api/v1/webhooks/stripe", {
    method: "POST", body, headers: { "stripe-signature": `t=${timestamp},v1=${digest}` },
  }));
}

try {
  const savedBasket = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => savedBasket.get(key) ?? null, setItem: (key, value) => savedBasket.set(key, value),
  } });
  globalThis.window = new EventTarget();
  const baseLine = { id: "2", name: "Test pizza", quantity: 1, unitPrice: 1700, toppings: [], removed: [] };
  addConfiguredLine(baseLine);
  addConfiguredLine({ ...baseLine, toppings: ["cheese"] });
  const [standard, cheese] = readConfiguredBasket();
  assert.equal(addConfiguredLine({ ...baseLine, size: "large" }, standard.key), "saved");
  assert.deepEqual(readConfiguredBasket().map(line => line.key).includes(cheese.key), true);
  assert.equal(readConfiguredBasket().length, 2);
  assert.equal(addConfiguredLine(baseLine, standard.key), "missing");
  const before = readConfiguredBasket();
  assert.equal(addConfiguredLines([{ ...baseLine, size: "small" }, { ...baseLine, size: "large", quantity: 20 }]), "limit");
  assert.deepEqual(readConfiguredBasket(), before);
  assert.equal(addConfiguredLines(Array.from({ length: 48 }, (_, i) => ({ ...baseLine, size: `size-${i}` }))), "saved");
  const full = readConfiguredBasket();
  assert.equal(full.length, 50);
  assert.equal(addConfiguredLine({ ...baseLine, size: "extra" }), "line-limit");
  assert.deepEqual(readConfiguredBasket(), full);
  assert.equal(addConfiguredLine({ ...baseLine, size: "extra" }, full[0].key), "saved");
  assert.equal(readConfiguredBasket().length, 50);
  delete globalThis.window;
  delete globalThis.localStorage;
  const proxiedRequest = origin => new Request("http://127.0.0.1:7033/api/v1/business/orders", {
    method: "POST",
    headers: { host: "restaurant-staging.example.invalid", "x-forwarded-proto": "https", origin },
  });
  assert.equal(matchesRequestOrigin(proxiedRequest("https://restaurant-staging.example.invalid")), true);
  assert.equal(matchesRequestOrigin(proxiedRequest("http://restaurant-staging.example.invalid")), false);
  assert.equal(matchesRequestOrigin(proxiedRequest("https://other.example.invalid")), false);
  seed("stripe-creation", true);
  const storedPayment = () => withCommerce(db => findOrder(db, "stripe-creation"));
  withCommerce(db => saveOrder(db, { ...findOrder(db, "stripe-creation"), sessionId: null }), true);
  const originalFetch = globalThis.fetch;
  const started = [];
  let sessionStatus = "open";
  process.env.STRIPE_SECRET_KEY = "sk_test_local_fixture";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_local_fixture";
  process.env.BETTER_AUTH_URL = "https://staging.example.invalid";
  const demoFlags = ["NODE_ENV", "YESPIZZ_LOCAL_DEMO", "YESPIZZ_VERIFY_BUILT", "BETTER_AUTH_URL", "STRIPE_SECRET_KEY", "YESPIZZ_MOBILE_DEMO_ORIGIN"];
  const originalFlags = Object.fromEntries(demoFlags.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, {
      NODE_ENV: "production", YESPIZZ_LOCAL_DEMO: "1", YESPIZZ_VERIFY_BUILT: "1",
      BETTER_AUTH_URL: "http://127.0.0.1:17331", STRIPE_SECRET_KEY: "", YESPIZZ_MOBILE_DEMO_ORIGIN: "",
    });
    writeRecord("system", "configuration", "local-demo", {});
    assert.equal(localDemo(), true);
    process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
    assert.equal(localDemo(), false);
    process.env.STRIPE_SECRET_KEY = "";
    process.env.BETTER_AUTH_URL = "https://pilot.example.invalid";
    assert.equal(localDemo(), false);
  } finally {
    for (const [key, value] of Object.entries(originalFlags)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  process.env.YESPIZZ_LOCAL_DEMO = "0";
  let checkoutSession;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.stripe.com");
    if (options.method === "POST") {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("client_reference_id"), "stripe-creation");
      assert.equal(params.get("line_items[0][price_data][unit_amount]"), "1700");
      assert.equal(params.get("cancel_url"), "https://staging.example.invalid/payment?resume=stripe-creation&payment=cancelled");
      assert.equal(params.get("success_url"), "https://staging.example.invalid/orders/stripe-creation?payment=return");
      started.push(new Headers(options.headers).get("idempotency-key"));
    } else if (checkoutSession) return Response.json(checkoutSession);
    return Response.json({ id: "cs_test_" + started.length, status: sessionStatus, url: "https://checkout.stripe.com/fixture" });
  };
  try {
    const unavailable = () => { throw Error("Delivery time unavailable"); };
    await assert.rejects(startPayment(storedPayment(), "http://localhost:7031", unavailable), /Delivery time unavailable/);
    assert.deepEqual(started, []);
    await startPayment(storedPayment(), "http://localhost:7031");
    assert.equal(storedPayment().sessionId, "cs_test_1");
    await startPayment(storedPayment(), "http://localhost:7031", unavailable);
    assert.deepEqual(started, ["order-stripe-creation-0"]);
    sessionStatus = "expired";
    await assert.rejects(startPayment(storedPayment(), "http://localhost:7031", unavailable), /Delivery time unavailable/);
    assert.equal(storedPayment().sessionId, "cs_test_1");
    await startPayment(storedPayment(), "http://localhost:7031");
    assert.deepEqual(started, ["order-stripe-creation-0", "order-stripe-creation-1"]);
    assert.equal(storedPayment().sessionId, "cs_test_2");
    const paidSession = {
      id: "cs_test_2", client_reference_id: "stripe-creation", amount_total: 1700,
      currency: "eur", payment_status: "paid", status: "complete", payment_intent: "pi_fixture",
    };
    checkoutSession = { ...paidSession, amount_total: 1 };
    assert.equal((await checkPayment(storedPayment())).paymentStatus, "pending");
    await paymentEvent("checkout.session.async_payment_failed", { ...paidSession, payment_status: "unpaid" });
    assert.equal(storedPayment().paymentStatus, "failed");
    checkoutSession = paidSession;
    assert.deepEqual(await startPayment(storedPayment(), "http://localhost:7031"), { url: null });
    assert.equal((await checkPayment(storedPayment())).paymentStatus, "paid");
    await paymentEvent("checkout.session.async_payment_succeeded", paidSession);
    assert.equal(storedPayment().events.filter(event => event.stage === "received").length, 1);
    assert.deepEqual(started, ["order-stripe-creation-0", "order-stripe-creation-1"]);
    seed("manual-payment-check", true);
    checkoutSession = { ...paidSession, id: "cs_fixture", client_reference_id: "manual-payment-check" };
    const manualOrder = withCommerce(db => findOrder(db, "manual-payment-check"));
    const confirmedOrder = await checkPayment(manualOrder);
    assert.equal(confirmedOrder.stage, "received");
    assert.equal(confirmedOrder.paymentStatus, "paid");
    await paymentEvent("checkout.session.completed", checkoutSession);
    assert.equal(withCommerce(db => findOrder(db, manualOrder.reference)).events.filter(event => event.stage === "received").length, 1);
    withCommerce(db => {
      for (const reference of ["stripe-creation", manualOrder.reference]) {
        const order = findOrder(db, reference);
        transition(order, "accepted");
        saveOrder(db, order);
      }
    }, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const business = new DatabaseSync(process.env.BUSINESS_DATABASE_PATH);
  try {
    business.exec(`
      CREATE TABLE restaurant_profile(owner TEXT PRIMARY KEY, name TEXT, handle TEXT);
      CREATE TABLE restaurant_terms(owner TEXT PRIMARY KEY, latitude REAL, longitude REAL, commission INTEGER);
      INSERT INTO restaurant_profile VALUES ('alpha', 'Alpha', 'alpha');
      INSERT INTO restaurant_terms VALUES ('alpha', 48.2, 16.3, 10);
    `);
  } finally {
    business.close();
  }
  writeRecord("alpha", "restaurant", "settings", { accepting: true, minimum: 1200, fee: 200, slotCapacity: 1 });
  writeRecord("alpha", "delivery-zones", "central", { prefixes: ["1010"], fee: 350 });
  assert.equal(delivery("yespizz", "1010").fee, 350);
  assert.equal(delivery("yespizz", "1010").minimum, 1200);
  assert.equal(previewDelivery("1010").scheduledAt, null);
  assert.deepEqual(previewDelivery("8010"), { unavailable: true });
  const dayInVienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date());
  writeRecord("alpha", "restaurant", "settings", { closedDates: [dayInVienna] }, true);
  const nextDayPreview = previewDelivery("1010");
  assert.ok(nextDayPreview.scheduledAt);
  assert.equal(nextDayPreview.fee, 350);
  writeRecord("alpha", "restaurant", "settings", { closedDates: [] }, true);
  assert.throws(() => delivery("yespizz", "8010"), { status: 409 });
  const [firstSlot] = slots("alpha");
  assert.ok(firstSlot);
  assert.ok(slots("yespizz", "1010").includes(firstSlot));
  assert.deepEqual(slots("yespizz", "8010"), []);
  seed("slot");
  withCommerce(db => {
    const order = findOrder(db, "slot");
    transition(order, "accepted");
    db.prepare("UPDATE commerce_orders SET owner=? WHERE reference=?").run("alpha", order.reference);
    saveOrder(db, { ...order, owner: "alpha", scheduledAt: firstSlot });
  }, true);
  assert.throws(() => delivery("yespizz", "1010", firstSlot), { status: 409 });
  assert.ok(!slots("yespizz", "1010").includes(firstSlot));

  const secondBranch = new DatabaseSync(process.env.BUSINESS_DATABASE_PATH);
  try {
    secondBranch.exec(`
      INSERT INTO restaurant_profile VALUES ('beta', 'Beta', 'beta');
      INSERT INTO restaurant_terms VALUES ('beta', 48.2, 16.3, 10);
    `);
  } finally {
    secondBranch.close();
  }
  writeRecord("beta", "restaurant", "settings", { accepting: true, minimum: 1200, fee: 500 });
  writeRecord("beta", "delivery-zones", "central", { prefixes: ["1010"] });
  const basket = { owner: "yespizz", address: { line: "Test", city: "Vienna", postalCode: "1010" },
    items: [{ id: "2", quantity: 1, toppings: [], removed: [] }] };
  const originalQuote = quoteWithOffers(basket);
  assert.equal(originalQuote.price.deliveryFee, 350);
  assert.deepEqual(originalQuote.eligible.map(shop => shop.owner), ["alpha"]);
  await staffRequest(["delivery-zones", "central"], "PATCH", { fee: null }, "alpha");
  assert.equal(delivery("alpha", "1010").fee, 200);
  writeRecord("alpha", "delivery-zones", "all-vienna", { prefixes: ["1"], fee: 600, etaMinutes: 120 });
  assert.equal(delivery("alpha", "1010").fee, 200);
  assert.equal(delivery("alpha", "1020").fee, 600);
  const clock = Date.now;
  try {
    Date.now = () => Date.parse("2030-05-15T10:00:00Z");
    assert.ok(Date.parse(slots("alpha", "1020")[0]) - Date.parse(slots("alpha", "1010")[0]) >= 60 * 60_000);
  } finally {
    Date.now = clock;
  }
  await assert.rejects(staffRequest(["delivery-zones", "central"], "PATCH", { prefixes: ["Vienna"] }, "alpha"), { status: 400 });
  await staffRequest(["menu-items", "2"], "PATCH", { allergens: ["Test allergen"] });
  assert.deepEqual(catalog("yespizz").find(item => item.id === "2").allergens, ["Test allergen"]);
  await staffRequest(["menu-items", "2"], "PATCH", { price: 1900, taxRate: 1000 });
  assert.equal(quoteWithOffers(basket).price.subtotal, 1900);
  assert.equal(catalog("yespizz").find(item => item.id === "2").taxRate, 1000);
  await staffRequest(["restaurant"], "PATCH", { deliveryTaxRate: 2000 }, "alpha");
  assert.equal(quoteWithOffers(basket).price.tax, 206);
  await staffRequest(["restaurant"], "PATCH", { deliveryTaxRate: null }, "alpha");
  assert.equal(quoteWithOffers(basket).price.tax, undefined);
  await staffRequest(["menu-items", "2"], "PATCH", { taxRate: null });
  assert.equal(catalog("yespizz").find(item => item.id === "2").taxRate, undefined);
  await staffRequest(["toppings", "extra-cheese"], "PATCH", { name: "Extra cheese", price: 250, available: true });
  await staffRequest(["menu-items", "2"], "PATCH", {
    sizes: [{ id: "large", price: 2200 }], toppings: ["extra-cheese"], removable: ["basil"],
  });
  const customized = { ...basket, items: [
    { id: "2", quantity: 1, size: "large", toppings: ["extra-cheese", "extra-cheese"], removed: ["basil"] },
    { id: "2", quantity: 1, toppings: [], removed: [] },
  ] };
  const customizedQuote = quoteWithOffers(customized).price;
  assert.deepEqual(customizedQuote.lines.map(line => line.unitPrice), [2450, 1900]);
  assert.deepEqual(customizedQuote.lines[0].toppings, ["extra-cheese"]);
  assert.deepEqual(customizedQuote.lines[0].removed, ["basil"]);
  assert.deepEqual(customizedQuote.lines.map(line => line.baseAllergens), [["Test allergen"], ["Test allergen"]]);
  await staffRequest(["toppings", "extra-cheese"], "PATCH", { available: false });
  assert.throws(() => quoteWithOffers(customized), { status: 409 });
  await staffRequest(["toppings", "extra-cheese"], "PATCH", { available: true });
  await staffRequest(["menu-items", "2"], "PATCH", { sizes: [] });
  assert.throws(() => quoteWithOffers(customized), { status: 400 });
  await assert.rejects(staffRequest(["menu-items", "2"], "PATCH", { allergens: [""] }), { status: 400 });

  seed("stalled", true);
  const cutoff = Date.now() + 31 * 60_000;
  assert.deepEqual(ordersNeedingAttention().map(order => order.reference), []);
  assert.deepEqual(ordersNeedingAttention(cutoff).map(order => order.reference), ["stalled"]);
  withCommerce(db => db.prepare("UPDATE commerce_orders SET date=? WHERE reference='stalled'")
    .run(new Date(Date.now() - 31 * 60_000).toISOString()), true);
  const monitor = spawnSync(process.execPath, [fileURLToPath(new URL("./monitor-orders.mjs", import.meta.url))], { encoding: "utf8" });
  assert.equal(monitor.status, 1);
  assert.deepEqual(JSON.parse(monitor.stdout).counts, [{ stage: "pending_payment", payment: "pending", count: 1 }]);

  seed("payment", true);
  withCommerce(db => saveOrder(db, { ...findOrder(db, "payment"), email: "customer@example.invalid" }), true);
  const payment = { id: "cs_fixture", client_reference_id: "payment", amount_total: 1700, currency: "eur",
    payment_status: "paid", status: "complete", payment_intent: "pi_fixture" };
  await assert.rejects(paymentEvent("checkout.session.completed", payment, false), { status: 400 });
  await paymentEvent("checkout.session.completed", { ...payment, amount_total: 1 });
  assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "pending");
  await paymentEvent("checkout.session.async_payment_failed", { ...payment, payment_status: "unpaid" });
  assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "failed");
  const receipts = [];
  process.env.RESEND_API_KEY = "local-fixture";
  process.env.AUTH_EMAIL_FROM = "Yespizz <orders@example.invalid>";
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(new Headers(options.headers).get("idempotency-key"), "receipt-payment");
    receipts.push(JSON.parse(options.body));
    if (receipts.length === 1) return new Response(null, { status: 503 });
    return Response.json({ id: "email_fixture" });
  };
  try {
    await assert.rejects(paymentEvent("checkout.session.async_payment_succeeded", payment), { status: 502 });
    assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "paid");
    await paymentEvent("checkout.session.async_payment_succeeded", payment);
    await paymentEvent("checkout.session.async_payment_succeeded", payment);
    assert.equal(receipts.length, 2);
    assert.deepEqual(receipts[0], receipts[1]);
    assert.equal(getRecord("system", "order-receipts", "payment").providerMessageId, "email_fixture");
    assert.deepEqual(receipts[0].to, ["customer@example.invalid"]);
    assert.match(receipts[0].text, /Total: 17.00 EUR/);
    assert.match(receipts[0].text, /https:\/\/staging\.example\.invalid\/orders\/payment/);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.AUTH_EMAIL_FROM;
  }
  await paymentEvent("checkout.session.expired", { ...payment, status: "expired", payment_status: "unpaid" });
  const paid = withCommerce(db => findOrder(db, "payment"));
  assert.equal(paid.paymentStatus, "paid");
  assert.equal(paid.events.filter(event => event.stage === "received").length, 1);
  const refund = { id: "re_fixture", amount: 1700, currency: "eur", payment_intent: "pi_fixture", metadata: { reference: "payment" } };
  await paymentEvent("refund.updated", { ...refund, currency: "usd", status: "succeeded" });
  await paymentEvent("refund.updated", { ...refund, payment_intent: "pi_other", status: "succeeded" });
  assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "paid");
  await paymentEvent("refund.failed", { ...refund, status: "failed" });
  await paymentEvent("refund.created", { ...refund, status: "pending" });
  assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "refund_failed");
  const retry = { ...refund, id: "re_retry" };
  await paymentEvent("refund.created", { ...retry, status: "pending" });
  await paymentEvent("refund.failed", { ...refund, status: "failed" });
  assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "refund_pending");
  await paymentEvent("refund.updated", { ...retry, status: "succeeded" });
  await paymentEvent("refund.failed", { ...refund, status: "failed" });
  assert.equal(withCommerce(db => findOrder(db, "payment")).paymentStatus, "refunded");

  seed("paused");
  await assert.rejects(staffRequest(["orders", "paused", "status"], "PATCH", { stage: "rejected", reason: "   " }, "alpha", "kitchen"),
    { status: 400, message: "Enter a reason." });
  await assert.rejects(staffRequest(["restaurant"], "PATCH", { accepting: false }, "alpha", "kitchen"), { status: 403 });
  await staffRequest(["restaurant"], "PATCH", { accepting: false }, "alpha", "manager");
  const updatedWhilePaused = await staffRequest(["restaurant"], "PATCH", { fee: 250 }, "alpha", "manager");
  assert.equal(updatedWhilePaused.accepting, false);
  assert.equal(updatedWhilePaused.fee, 250);
  assert.deepEqual(slots("alpha", "1010"), []);
  assert.throws(() => delivery("alpha", "1010"), { status: 409 });
  await accept("paused", "alpha");
  const acceptedWhilePaused = withCommerce(db => findOrder(db, "paused"));
  assert.equal(acceptedWhilePaused.owner, "alpha");
  assert.equal(acceptedWhilePaused.stage, "preparing");
  await staffRequest(["restaurant"], "PATCH", { accepting: true }, "alpha", "manager");
  assert.ok(slots("alpha", "1010").length > 0);
  assert.equal(delivery("alpha", "1010").fee, 250);
  await assert.rejects(staffRequest(["restaurant"], "PATCH", { closedDates: ["2027-02-29"] }, "alpha", "manager"), { status: 400 });
  await staffRequest(["restaurant"], "PATCH", { opening: {} }, "alpha", "manager");
  assert.deepEqual(slots("alpha", "1010"), []);
  await staffRequest(["restaurant"], "PATCH", { opening: null }, "alpha", "manager");
  assert.ok(slots("alpha", "1010").length > 0);
  seed("race");
  const outcome = await Promise.allSettled(shops.map(({ owner }) => accept("race", owner)));
  assert.equal(outcome.filter(result => result.status === "fulfilled").length, 1);
  const claimed = withCommerce(db => findOrder(db, "race"));
  assert.ok(shops.some(shop => shop.owner === claimed.owner));
  assert.equal(claimed.stage, "preparing");

  seed("stock", false, customizedQuote.lines[0].baseAllergens);
  await staffRequest(["menu-items", "2"], "PATCH", { allergens: ["Updated test allergen"] });
  writeRecord("alpha", "menu-items", "2", { available: false });
  await assert.rejects(accept("stock", "alpha"), { status: 409 });
  assert.equal(withCommerce(db => findOrder(db, "stock")).owner, "yespizz");
  await accept("stock", "beta");
  assert.equal(withCommerce(db => findOrder(db, "stock")).owner, "beta");
  await staffRequest(["orders", "stock", "status"], "PATCH", { stage: "ready" }, "beta", "kitchen");
  writeRecord("beta", "couriers", "rider", { name: "Test rider" });
  const replacedShiftCode = shiftCode("beta", "rider");
  const currentShiftCode = shiftCode("beta", "rider");
  assert.throws(() => activateShift(replacedShiftCode), { status: 401 });
  const token = activateShift(currentShiftCode.toUpperCase());
  assert.throws(() => activateShift(currentShiftCode), { status: 401 });
  const suggested = plan("beta", "rider").batch.map(order => order.reference);
  assert.deepEqual(suggested, ["stock"]);
  plan("beta", "rider", suggested);
  assert.deepEqual(jobs("beta", "rider").map(order => order.reference), ["stock"]);
  assert.equal(jobs("beta", "rider")[0].total, withCommerce(db => findOrder(db, "stock")).total);
  assert.deepEqual(jobs("beta", "other-rider"), []);
  await assert.rejects(handoff("beta", "other-rider", "stock", false), { status: 409 });
  await handoff("beta", "rider", "stock", false);
  await updateCourierLocation(token, "stock", 48.2, 16.3);
  assert.equal(withCommerce(db => findOrder(db, "stock")).courierLocation.lat, 48.2);
  withCommerce(db => {
    const order = findOrder(db, "stock");
    order.address.point = { lat: 48.25, lng: 16.35 };
    saveOrder(db, order);
  }, true);
  const routingFetch = globalThis.fetch;
  const routingOrigin = process.env.OSRM_API_URL;
  process.env.OSRM_API_URL = "https://routing.example.invalid";
  const response = Promise.withResolvers();
  try {
    globalThis.fetch = async () => new Response(null, { status: 503 });
    await updateCourierLocation(token, "stock", 48.21, 16.31);
    assert.equal(withCommerce(db => findOrder(db, "stock")).courierLocation.routingAvailable, false);

    globalThis.fetch = async () => Response.json({ routes: [{ duration: 300 }] });
    await updateCourierLocation(token, "stock", 48.22, 16.32);
    const recovered = withCommerce(db => findOrder(db, "stock"));
    assert.equal(recovered.courierLocation.routingAvailable, true);
    assert.equal(jobs("beta", "rider")[0].locationUpdatedAt, recovered.courierLocation.at);
    assert.equal(jobs("beta", "rider")[0].routingAvailable, true);
    assert.deepEqual(jobs("beta", "other-rider"), []);
    assert.ok(Date.parse(recovered.estimatedAt) > Date.now());

    globalThis.fetch = () => response.promise;
    const inFlight = updateCourierLocation(token, "stock", 48.3, 16.4);
    endShift(token);
    response.resolve(Response.json({ routes: [{ duration: 300 }] }));
    await assert.rejects(inFlight, { status: 409 });
    assert.deepEqual(withCommerce(db => findOrder(db, "stock")).courierLocation, recovered.courierLocation);

    const newShift = activateShift(shiftCode("beta", "rider"));
    const delayedRoute = Promise.withResolvers();
    globalThis.fetch = () => delayedRoute.promise;
    const duringDelivery = updateCourierLocation(newShift, "stock", 48.31, 16.41);
    globalThis.fetch = routingFetch;
    await Promise.all([
      handoff("beta", "rider", "stock", true),
      handoff("beta", "rider", "stock", true),
    ]);
    delayedRoute.resolve(Response.json({ routes: [{ duration: 300 }] }));
    await assert.rejects(duringDelivery, { status: 409 });
    assert.deepEqual(jobs("beta", "rider"), []);
  } finally {
    globalThis.fetch = routingFetch;
    if (routingOrigin === undefined) delete process.env.OSRM_API_URL;
    else process.env.OSRM_API_URL = routingOrigin;
  }
  await handoff("beta", "rider", "stock", true);
  await assert.rejects(handoff("beta", "other-rider", "stock", true), { status: 409 });
  assert.equal(withCommerce(db => findOrder(db, "stock")).events.filter(event => event.stage === "delivered").length, 1);
  const completedDelivery = withCommerce(db => findOrder(db, "stock"));
  assert.equal(completedDelivery.stage, "delivered");
  assert.equal(completedDelivery.courierLocation, undefined);
  const legacyLocation = { lat: 48.2, lng: 16.3, at: completedDelivery.date };
  assert.equal(Object.hasOwn(publicOrder({ ...completedDelivery, courierLocation: legacyLocation }), "courierLocation"), false);
  assert.deepEqual(publicOrder({ ...completedDelivery, stage: "out_for_delivery", courierLocation: legacyLocation }).courierLocation, legacyLocation);
  const receiptRecord = getRecord("system", "order-receipts", "payment");
  writeRecord("system", "order-receipts", "stock", receiptRecord);
  const adminOrder = await staffRequest(["orders", "stock"], "GET");
  const restaurantOrder = await staffRequest(["orders", "stock"], "GET", undefined, "beta");
  assert.deepEqual(restaurantOrder.lines[0].baseAllergens, ["Test allergen"]);
  assert.deepEqual(adminOrder.lines[0].baseAllergens, ["Test allergen"]);
  assert.deepEqual(adminOrder.receipt, { sentAt: receiptRecord.sentAt, providerMessageId: receiptRecord.providerMessageId });
  assert.equal(Object.hasOwn(restaurantOrder, "receipt"), false);
  const adminOrders = await staffRequest(["orders"], "GET");
  assert.equal(adminOrders.some(order => Object.hasOwn(order, "receipt")), false);
  assert.deepEqual(jobs("beta", "rider"), []);
  await assert.rejects(updateCourierLocation(token, "stock", 48.2, 16.3), { status: 401 });

  addSupportMessage({ id: "handoff-question", reference: "stock", scope: "customer:test", owner: "beta", text: "Delivery question", create: true });
  await staffRequest(["support", "handoff-question"], "PATCH", { status: "resolved", text: "Resolved" });
  const ticket = ticketFor("handoff-question", "customer:test");
  assert.equal(ticket.status, "resolved");
  assert.equal(ticket.messages.at(-1).text, "Resolved");
  assert.equal(ticketFor("handoff-question", "customer:other"), null);
  const reportArgs = [
    fileURLToPath(new URL("./pilot-order-report.mjs", import.meta.url)),
    new Date(Date.now() - 3_600_000).toISOString(),
    new Date(Date.now() + 3_600_000).toISOString(),
  ];
  const report = spawnSync(process.execPath, reportArgs, {
    encoding: "utf8", env: { ...process.env, PILOT_EXCLUDE_ORDER_REFERENCES: "" },
  });
  assert.equal(report.status, 0, report.stderr);
  const metrics = JSON.parse(report.stdout);
  assert.equal(metrics.delivered, 1);
  assert.equal(metrics.deliveriesWithTarget, 1);
  assert.equal(metrics.deliveredByOriginalTarget, 1);
  assert.equal(metrics.deliveryByOriginalTargetRate, 1);
  assert.equal(metrics.created - metrics.paymentConfirmed, 1);
  assert.ok(metrics.meanMinutesToAccept >= 0);
  const filteredReport = spawnSync(process.execPath, reportArgs, {
    encoding: "utf8", env: { ...process.env, PILOT_EXCLUDE_ORDER_REFERENCES: "stock, stock" },
  });
  assert.equal(filteredReport.status, 0, filteredReport.stderr);
  const filtered = JSON.parse(filteredReport.stdout);
  assert.equal(filtered.excludedReferenceCount, 1);
  assert.equal(filtered.created, metrics.created - 1);
  assert.equal(filtered.delivered, 0);
  assert.equal(filtered.deliveryByOriginalTargetRate, null);
  const delivered = withCommerce(db => findOrder(db, "stock"));
  const payable = { ...delivered, sharedPayout: true, paymentIntent: "pi_settlement" };
  withCommerce(db => saveOrder(db, payable), true);
  await assert.rejects(settleDelivery(payable), { status: 409 });
  writeRecord("beta", "stripe-connect", "account", { accountId: "acct_local", ready: true });
  let transfers = 0;
  let transferAttempts = 0;
  const refundOperations = [];
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.stripe.com");
    if (url.pathname === "/v1/payment_intents/pi_settlement") return Response.json({ latest_charge: "ch_local" });
    if (url.pathname === "/v1/transfers/tr_local/reversals") {
      assert.equal(new Headers(options.headers).get("idempotency-key"), "reverse-stock");
      refundOperations.push("reverse");
      return Response.json({ id: "trr_local" });
    }
    if (url.pathname === "/v1/refunds") {
      assert.equal(new Headers(options.headers).get("idempotency-key"), "refund-stock-first");
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("payment_intent"), "pi_settlement");
      assert.equal(params.get("amount"), "1700");
      refundOperations.push("refund");
      if (refundOperations.filter(operation => operation === "refund").length === 1) {
        return Response.json({ error: { message: "Temporary outage" } }, { status: 503 });
      }
      return Response.json({ id: "re_local", amount: 1700, currency: "eur", payment_intent: "pi_settlement", status: "succeeded", metadata: { reference: "stock" } });
    }
    assert.equal(url.pathname, "/v1/transfers");
    assert.equal(new Headers(options.headers).get("idempotency-key"), "delivery-stock");
    const params = new URLSearchParams(options.body);
    assert.equal(params.get("amount"), "1530");
    assert.equal(params.get("destination"), "acct_local");
    assert.equal(params.get("source_transaction"), "ch_local");
    if (++transferAttempts === 1) return Response.json({ error: { message: "Temporary outage" } }, { status: 503 });
    transfers++;
    return Response.json({ id: "tr_local" });
  };
  try {
    await assert.rejects(settleDelivery(payable));
    await settleDelivery(payable);
    await settleDelivery(payable);
    assert.equal(transfers, 1);
    assert.equal(transferAttempts, 2);
    await assert.rejects(refundPayment(payable));
    const retryable = withCommerce(db => findOrder(db, "stock"));
    assert.equal(retryable.paymentStatus, "refund_failed");
    assert.ok(ordersNeedingAttention().some(order => order.reference === "stock"));
    await refundPayment(retryable);
    const refunded = withCommerce(db => findOrder(db, "stock"));
    assert.equal(refunded.paymentStatus, "refunded");
    await refundPayment(refunded);
    assert.deepEqual(refundOperations, ["reverse", "refund", "refund"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  writeRecord("customer:test", "devices", "pilot-android", { platform: "android", token: "local-device" });
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.FCM_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  process.env.FCM_PROJECT_ID = "local-fixture";
  process.env.FCM_CLIENT_EMAIL = "fcm@example.invalid";
  let sends = 0;
  let tokenRequests = 0;
  globalThis.fetch = async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      tokenRequests++;
      return Response.json({ access_token: "fixture", expires_in: 3600 });
    }
    const message = JSON.parse(options.body).message;
    if (url !== "https://fcm.googleapis.com/v1/projects/local-fixture/messages:send" ||
        message.token !== "local-device" || message.data.reference !== delivered.reference) return new Response(null, { status: 400 });
    sends++;
    return new Response(null, { status: sends === 1 ? 503 : 200 });
  };
  try {
    await sendOrderPush(delivered, "delivered");
    await sendOrderPush(delivered, "delivered");
    await sendOrderPush(delivered, "delivered");
    assert.equal(sends, 2);
    assert.equal(tokenRequests, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  delete process.env.FCM_PRIVATE_KEY;
  writeRecord("customer:test", "devices", "pilot-ios", { platform: "ios", token: "local-apple-device" });
  const appleKeys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  Object.assign(process.env, {
    APNS_PRIVATE_KEY: appleKeys.privateKey.export({ type: "pkcs8", format: "pem" }),
    APNS_TEAM_ID: "FIXTURE123", APNS_KEY_ID: "FIXTURE456", APNS_TOPIC: "com.yespiz.application", APNS_PRODUCTION: "0",
  });
  const appleRequests = [];
  const originalConnect = http2.connect;
  http2.connect = host => {
    const client = new EventEmitter();
    client.close = client.destroy = () => {};
    client.request = headers => {
      const stream = new EventEmitter();
      stream.resume = () => {};
      stream.end = body => {
        appleRequests.push({ host, headers, body: JSON.parse(body) });
        stream.emit("response", { ":status": appleRequests.length === 1 ? 503 : 200 });
        stream.emit("end");
      };
      return stream;
    };
    return client;
  };
  syncBuiltinESMExports();
  try {
    await sendOrderPush(delivered, "delivered");
    await sendOrderPush(delivered, "delivered");
    await sendOrderPush(delivered, "delivered");
    process.env.APNS_PRODUCTION = "1";
    await sendOrderPush(delivered, "out_for_delivery");
    assert.deepEqual(appleRequests.map(request => request.host), [
      "https://api.sandbox.push.apple.com", "https://api.sandbox.push.apple.com", "https://api.push.apple.com",
    ]);
    for (const { headers, body } of appleRequests) {
      assert.equal(headers[":method"], "POST");
      assert.equal(headers[":path"], "/3/device/local-apple-device");
      assert.equal(headers["apns-topic"], "com.yespiz.application");
      assert.equal(headers["apns-push-type"], "alert");
      assert.equal(body.reference, delivered.reference);
      assert.equal(body.aps.alert.title, "Yespizz");
      const [header, claims, signature] = headers.authorization.replace(/^bearer /, "").split(".");
      assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "ES256", kid: "FIXTURE456" });
      assert.equal(JSON.parse(Buffer.from(claims, "base64url")).iss, "FIXTURE123");
      assert.ok(verify("sha256", Buffer.from(`${header}.${claims}`),
        { key: appleKeys.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
    }
  } finally {
    http2.connect = originalConnect;
    syncBuiltinESMExports();
    delete process.env.APNS_PRIVATE_KEY;
  }
  for (const name of ["ADMIN", "AUTH"]) {
    const path = join(directory, name.toLowerCase() + ".sqlite");
    process.env[`${name}_DATABASE_PATH`] = path;
    const fixture = new DatabaseSync(path);
    fixture.exec("CREATE TABLE rehearsal (id INTEGER PRIMARY KEY)");
    fixture.close();
  }
  const snapshot = join(directory, "backup");
  const restored = join(directory, "restored");
  const backupRelease = "a".repeat(40);
  for (const [script, ...args] of [
    ["backup-sqlite.mjs", snapshot],
    ["restore-sqlite.mjs", snapshot, restored],
  ]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
      encoding: "utf8", env: { ...process.env, YESPIZZ_RUNNING_RELEASE: backupRelease, YESPIZZ_EXPECTED_BACKUP_RELEASE: backupRelease },
    });
    assert.equal(result.status, 0, result.stderr);
  }
  const wrongRelease = spawnSync(process.execPath, [
    fileURLToPath(new URL("./restore-sqlite.mjs", import.meta.url)), snapshot, join(directory, "wrong-release"),
  ], { encoding: "utf8", env: { ...process.env, YESPIZZ_EXPECTED_BACKUP_RELEASE: "different-release" } });
  assert.equal(wrongRelease.status, 1);
  assert.match(wrongRelease.stderr, /different or unidentified release/);
  assert.equal(existsSync(join(directory, "wrong-release")), false);
  appendFileSync(join(snapshot, "order.sqlite"), Buffer.from([1]));
  assert.equal(JSON.parse(readFileSync(join(snapshot, "complete.json"), "utf8")).release, backupRelease);
  const corrupt = spawnSync(process.execPath, [
    fileURLToPath(new URL("./restore-sqlite.mjs", import.meta.url)), snapshot, join(directory, "corrupt-restore"),
  ], { encoding: "utf8" });
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /Checksum mismatch for order\.sqlite/);
  assert.equal(corrupt.stdout, "");
  const sourceOrders = process.env.ORDER_DATABASE_PATH;
  process.env.ORDER_DATABASE_PATH = join(restored, "order.sqlite");
  try {
    const recovered = withCommerce(db => findOrder(db, delivered.reference));
    assert.equal(recovered.stage, "delivered");
    assert.equal(recovered.paymentStatus, "refunded");
    assert.equal(recovered.total, delivered.total);
    assert.deepEqual(recovered.events, delivered.events);
    assert.deepEqual(ticketFor("handoff-question", "customer:test"), ticket);
    assert.equal(ticketFor("handoff-question", "customer:other"), null);
  } finally {
    process.env.ORDER_DATABASE_PATH = sourceOrders;
  }
  await staffRequest(["restaurant"], "PATCH", { slotCapacity: 1 }, "alpha", "manager");
  writeRecord("alpha", "menu-items", "2", { available: true });
  const [lastSlot] = slots("alpha", "1010");
  assert.ok(lastSlot);
  const slotOrders = ["last-slot-first", "last-slot-second"];
  for (const reference of slotOrders) {
    seed(reference);
    withCommerce(db => {
      const order = findOrder(db, reference);
      order.scheduledAt = lastSlot;
      saveOrder(db, order);
    }, true);
  }
  const claims = await Promise.allSettled(slotOrders.map(reference => accept(reference, "alpha")));
  assert.equal(claims.filter(result => result.status === "fulfilled").length, 1);
  const losingClaim = claims.find(result => result.status === "rejected");
  assert.equal(losingClaim.reason.status, 409);
  assert.match(losingClaim.reason.message, /slot is full/);
  const owners = withCommerce(db => slotOrders.map(reference => findOrder(db, reference).owner));
  assert.deepEqual(owners.sort(), ["alpha", "yespizz"]);
  assert.ok(!slots("alpha", "1010").includes(lastSlot));
  await staffRequest(["restaurant"], "PATCH", { slotCapacity: 1 }, "beta", "manager");
  await accept(slotOrders[claims.findIndex(result => result.status === "rejected")], "beta");
  assert.throws(() => quoteWithOffers({ ...basket, scheduledAt: lastSlot }), { status: 409, code: "DELIVERY_TIME_UNAVAILABLE" });
  assert.throws(() => delivery("yespizz", "1010", lastSlot), { status: 409, code: "DELIVERY_TIME_UNAVAILABLE" });

  const stream = await staffRequest(["orders", "stream"], "GET", undefined, "beta");
  const streamReader = stream.body.getReader();
  try {
    const decoder = new TextDecoder();
    assert.match(decoder.decode((await streamReader.read()).value), /^data: \[/);
    assert.equal(decoder.decode((await streamReader.read()).value), "event: heartbeat\ndata: {}\n\n");
  } finally {
    await streamReader.cancel();
  }
  console.log("Verified payment webhooks, order fulfillment, support, restore, and order stream heartbeat.");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
