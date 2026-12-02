import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

if (!process.argv[2]) throw new Error("Usage: node scripts/verify-demo-http.mjs <demo.json>");
const config = JSON.parse(await readFile(process.argv[2], "utf8"));

function client(name) {
  const base = new URL(config.urls[name]);
  assert.equal(base.protocol, "http:");
  assert.equal(base.hostname, "127.0.0.1");
  const cookies = new Map();
  return async (path, method = "GET", body, accept = "application/json") => {
    const response = await fetch(new URL(path, base), {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: {
        origin: base.origin, "content-type": "application/json", accept,
        cookie: [...cookies.values()].join("; "),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      throw Object.assign(new Error(`${name} ${method} ${path} returned HTTP ${response.status}`),
        { status: response.status, code: details?.code, retryAfter: Number(response.headers.get("retry-after") ?? NaN) });
    }
    if (path === "/api/release" || path === "/api/v1/health" || path === "/api/v1/auth/providers") {
      assert.match(response.headers.get("cache-control") ?? "", /(?:^|,)\s*no-store\s*(?:,|$)/i,
        `${name} must serve ${path} without caching`);
    }
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";")[0];
      cookies.set(pair.split("=")[0], pair);
    }
    if (accept === "text/event-stream") return response;
    if (accept === "text/html") return response.text();
    return response.json();
  };
}

const customer = client("application");
const restaurant = client("business");
const courier = client("courier");
const admin = client("admin");
const business = "/api/v1/business";
const application = "/api/v1";
const login = (request, prefix, email) => request(prefix + "/auth/sign-in", "POST", { email, password: config.password });

assert.deepEqual(await customer(application + "/auth/providers"), { apple: false, google: false });

if (config.release) {
  const health = await customer(application + "/health");
  assert.equal(health.release, config.release);
  assert.equal(health.apiRelease, config.release);
  for (const request of [admin, restaurant, courier]) {
    assert.equal((await request("/api/release")).release, config.release);
  }
}
const shops = await customer(application + "/restaurants");
assert.ok(shops.some(shop => shop.demoPayment === true), "This runner requires demo payment mode.");
const deliveryPreview = application + "/delivery/availability?postalCode=";
const availableDelivery = await customer(deliveryPreview + "1010");
assert.equal(availableDelivery.minimum, 0);
assert.equal(availableDelivery.fee, 0);
assert.equal(availableDelivery.etaMinutes, 30);
assert.equal(availableDelivery.scheduledAt, null);
assert.deepEqual(await customer(deliveryPreview + "9999"), { unavailable: true });
await login(customer, application, config.customerEmail);
const addressPath = application + "/me/addresses";
const savedAddress = await customer(addressPath, "POST", {
  name: "Home", line: "Test 1", city: "Vienna", postalCode: "1010",
  unit: "2", deliveryNotes: "Ring the test bell",
});
const returningCustomer = client("application");
await login(returningCustomer, application, config.customerEmail);
assert.deepEqual(await returningCustomer(addressPath), [savedAddress]);
const cartPath = application + "/me/cart";
const purchasedCart = { simple: { "2": 1 }, configured: [] };
const newerCart = { simple: { "2": 2 }, configured: [] };
await customer(cartPath, "PUT", { value: newerCart });
assert.deepEqual(await customer(cartPath, "PATCH", { clearIfUnchanged: purchasedCart }), { cleared: false });
assert.deepEqual((await customer(cartPath)).value, newerCart);
assert.deepEqual(await customer(cartPath, "PATCH", { clearIfUnchanged: newerCart }), { cleared: true });
assert.equal(await customer(cartPath), null);
await login(restaurant, business, config.restaurants[0].email);
await login(admin, "/api/v1/admin", config.adminEmail);
for (const panel of [admin, restaurant]) {
  const html = await panel("/dashboard/commerce", "GET", undefined, "text/html");
  assert.match(html, /<h2[^>]*>Active orders<\/h2>/);
}
const reference = "FIT" + randomUUID();
const basket = {
  owner: "yespizz", address: { line: "Test 1", city: "Vienna", postalCode: "1010" },
  items: [{ id: "2", quantity: 1 }],
};
const quote = await customer(application + "/checkout/quote", "POST", basket);
const orderPath = "/orders/" + reference;
const orderInput = {
  ...basket, reference, expectedTotal: quote.total, name: "Test Customer", email: config.customerEmail, phone: "+431234567",
};
await assert.rejects(customer(application + "/orders", "POST", { ...orderInput, expectedTotal: quote.total + 1 }),
  { status: 409, code: "CHECKOUT_TOTAL_CHANGED" });
assert.ok(!(await customer(application + "/orders")).some(order => order.reference === reference),
  "A stale total must not create an order");
const attempts = await Promise.all([
  customer(application + "/orders", "POST", { ...orderInput, expectedQuote: quote.revision }),
  customer(application + "/orders", "POST", { ...orderInput, expectedQuote: quote.revision }),
]);
assert.ok(attempts.every(order => order.reference === reference && order.total === quote.total));
assert.equal((await customer(application + "/orders")).filter(order => order.reference === reference).length, 1);
assert.equal((await customer(application + orderPath + "/payment-status", "POST", {})).paymentStatus, "pending");
assert.equal((await admin("/api/v1/admin" + orderPath)).receipt, null);
assert.ok(!(await restaurant(business + "/orders")).some(order => order.reference === reference));
await customer(application + orderPath + "/payment", "POST", {});
const paid = await customer(application + orderPath + "/tracking");
assert.equal(paid.paymentStatus, "paid");
assert.equal(paid.total, quote.total);
assert.deepEqual(await customer(application + orderPath + "/payment", "POST", {}), { url: null });
const paidAgain = await customer(application + orderPath + "/tracking");
assert.deepEqual(paidAgain.events, paid.events);
assert.equal(paidAgain.total, quote.total);
assert.deepEqual((await customer(application + orderPath + "/payment-status", "POST", {})).events, paid.events);
const receipt = await customer(application + orderPath + "/receipt");
assert.equal(receipt.reference, reference);
assert.equal(receipt.total, quote.total);

const anonymous = client("application");
const otherCustomer = client("application");
await login(otherCustomer, application, config.otherCustomerEmail);
assert.deepEqual(await otherCustomer(addressPath), []);
await assert.rejects(otherCustomer(application + orderPath + "/payment-status", "POST", {}), { status: 404 });
for (const endpoint of ["/tracking", "/receipt"]) {
  await assert.rejects(anonymous(application + orderPath + endpoint), /HTTP 404/);
  await assert.rejects(otherCustomer(application + orderPath + endpoint), /HTTP 404/);
}


const stream = await restaurant(business + "/orders/stream", "GET", undefined, "text/event-stream");
assert.match(stream.headers.get("content-type") ?? "", /^text\/event-stream/);
const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
try {
  let buffer = "";
  while (!buffer.includes("event: heartbeat\ndata: {}\n\n")) {
    const { value, done } = await reader.read();
    assert.equal(done, false, "The restaurant stream ended before its heartbeat.");
    buffer += value;
  }
  const initial = buffer.split("\n\n")[0];
  assert.ok(initial.startsWith("data: "));
  assert.ok(JSON.parse(initial.slice(6)).some(order => order.reference === reference));
} finally {
  await reader.cancel();
}

const pendingReference = "FIT" + randomUUID();
await customer(application + "/orders", "POST", { ...orderInput, reference: pendingReference });
const branches = await admin("/api/v1/admin/restaurants");
assert.ok(branches.length > 0);
const intakeStates = branches.map(({ owner, accepting }) => ({
  path: `/api/v1/admin/restaurants/${encodeURIComponent(owner)}`, accepting,
}));
try {
  for (const { path } of intakeStates) assert.equal((await admin(path, "PATCH", { accepting: false })).accepting, false);
  assert.ok((await admin("/api/v1/admin/restaurants")).every(branch => branch.accepting === false));
  assert.deepEqual(await customer(deliveryPreview + "1010"), { unavailable: true });
  await assert.rejects(customer(application + "/checkout/quote", "POST", basket), { status: 409 });
  await assert.rejects(customer(application + `/orders/${pendingReference}/payment`, "POST", {}), { status: 409 });
  assert.equal((await customer(application + `/orders/${pendingReference}/tracking`)).paymentStatus, "pending");
  await restaurant(business + orderPath + "/status", "PATCH", { stage: "accepted", etaMinutes: 42 });
  assert.equal((await restaurant(business + orderPath)).stage, "preparing");
} finally {
  for (const { path, accepting } of intakeStates) await admin(path, "PATCH", { accepting });
}
assert.deepEqual((await admin("/api/v1/admin/restaurants")).map(({ owner, accepting }) => [owner, accepting]).sort(),
  branches.map(({ owner, accepting }) => [owner, accepting]).sort());
assert.deepEqual(await customer(deliveryPreview + "1010"), availableDelivery);
assert.equal((await customer(application + "/checkout/quote", "POST", basket)).total, quote.total);
await restaurant(business + orderPath + "/status", "PATCH", { stage: "ready" });
for (const order of [await restaurant(business + orderPath), await admin("/api/v1/admin" + orderPath)]) {
  assert.equal(order.stage, "ready");
  assert.equal(order.courierId, null);
}
const rider = { courier: "demo-rider" };
const { code } = await restaurant(business + "/courier-dispatch/code", "POST", rider);
await courier("/api/courier", "POST", { action: "login", code });
const { batch } = await restaurant(business + "/courier-dispatch?courier=demo-rider");
const references = batch.map(order => order.reference);
assert.ok(references.includes(reference), "The test order was not suggested to the demo rider. Use a fresh demo database.");
await restaurant(business + "/courier-dispatch/assign", "POST", { ...rider, references });
const assigned = (await courier("/api/courier")).find(order => order.reference === reference);
assert.ok(assigned, "The assigned order is visible to the courier.");
assert.equal(assigned.stage, "ready");
assert.equal(assigned.total, quote.total);
assert.equal(assigned.currency, quote.currency);
const restaurantOrder = await restaurant(business + orderPath);
assert.equal(restaurantOrder.reference, reference);
assert.equal(restaurantOrder.stage, "ready");
assert.equal(restaurantOrder.paymentStatus, "paid");
assert.equal(restaurantOrder.total, quote.total);
const locationUpdate = { action: "location", reference, lat: 48.21, lng: 16.37 };
await assert.rejects(courier("/api/courier", "POST", locationUpdate), { status: 409 });
await courier("/api/courier", "POST", { action: "pickup", reference });
await courier("/api/courier", "POST", locationUpdate);
const tracked = await customer(application + orderPath + "/tracking");
const travelling = (await courier("/api/courier")).find(order => order.reference === reference);
assert.equal(tracked.stage, "out_for_delivery");
const adminOrderInTransit = await admin("/api/v1/admin" + orderPath);
assert.ok(Number.isFinite(Date.parse(tracked.estimatedAt)));
assert.equal(tracked.estimatedAt, restaurantOrder.estimatedAt);
assert.equal(tracked.estimatedAt, adminOrderInTransit.estimatedAt);
assert.equal(tracked.estimatedAt, travelling?.deliveryEstimate);
assert.equal(tracked.courierLocation.routingAvailable, false);
assert.ok(Number.isFinite(Date.parse(tracked.courierLocation.at)));
assert.equal(travelling?.locationUpdatedAt, tracked.courierLocation.at);
assert.equal(travelling?.routingAvailable, false);

await Promise.all([
  courier("/api/courier", "POST", { action: "deliver", reference }),
  courier("/api/courier", "POST", { action: "deliver", reference }),
]);
assert.ok(!(await courier("/api/courier")).some(order => order.reference === reference));
await assert.rejects(courier("/api/courier", "POST", locationUpdate), { status: 409 });
await courier("/api/courier", "POST", { action: "logout" });
await assert.rejects(courier("/api/courier"), /HTTP 401/);
await assert.rejects(courier("/api/courier", "POST", locationUpdate), { status: 401 });
await courier("/api/courier", "POST", { action: "logout" });

const supportPath = application + "/support/tickets";
const ticket = await customer(supportPath, "POST", { reference, text: "Please confirm this delivery." });
const generalTicket = await customer(supportPath, "POST", { text: "General question." });
assert.equal(ticket.reference, reference);
const scopedSupportPath = `${supportPath}?order=${encodeURIComponent(reference)}`;
assert.deepEqual((await customer(scopedSupportPath)).map(item => item.id), [ticket.id]);
assert.deepEqual(await otherCustomer(scopedSupportPath), []);
assert.ok((await customer(supportPath)).some(item => item.id === generalTicket.id));
assert.ok((await admin("/api/v1/admin/support")).some(item => item.id === ticket.id && item.reference === reference));
assert.ok(!(await otherCustomer(supportPath)).some(item => item.id === ticket.id));
await assert.rejects(otherCustomer(supportPath, "POST", { reference, text: "Order belongs to another account." }), /HTTP 404/);
await admin(`/api/v1/admin/support/${ticket.id}`, "PATCH", { status: "resolved", text: "Delivery confirmed." });
const resolvedTicket = await customer(`${supportPath}/${ticket.id}`);
assert.equal(resolvedTicket.status, "resolved");
assert.deepEqual(resolvedTicket.messages.map(({ by, text }) => [by, text]), [
  ["customer", "Please confirm this delivery."], ["support", "Delivery confirmed."],
]);
for (const order of [await customer(application + orderPath + "/tracking"), await admin("/api/v1/admin" + orderPath)]) {
  assert.equal(order.stage, "delivered");
  assert.equal(Object.hasOwn(order, "courierLocation"), false);
  assert.equal(order.events.filter(event => event.stage === "delivered").length, 1);
  assert.equal(order.total, quote.total);
}
const cancelledReference = "FIT" + randomUUID();
const cancelledPath = "/orders/" + cancelledReference;
await customer(application + "/orders", "POST", { ...orderInput, reference: cancelledReference });
await customer(application + cancelledPath + "/payment", "POST", {});
const cancelled = await customer(application + cancelledPath + "/cancel", "POST", { reason: "Local regression test" });
assert.equal(cancelled.stage, "cancelled");
assert.equal(cancelled.paymentStatus, "refunded");
const auditedCancellation = await admin("/api/v1/admin" + cancelledPath);
assert.equal(auditedCancellation.paymentStatus, "refunded");
assert.equal(auditedCancellation.total, quote.total);

const stockPaths = branches.map(({ owner }) => "/api/v1/admin/menu-items/2?restaurant=" + encodeURIComponent(owner));
const originalAvailability = await Promise.all(stockPaths.map(path => admin(path)));
const sharedItemPath = "/api/v1/admin/menu-items/2";
const originalItem = await admin(sharedItemPath);
const updatedPrice = quote.lines[0].unitPrice + 125;
const updatedName = "Pilot catalog price change";
const updatedImage = "/menu/american.webp";
try {
  await admin(sharedItemPath, "PATCH", { name: updatedName, price: updatedPrice, image: updatedImage,
    sizes: [{ id: "large", price: updatedPrice + 400 }], allergens: ["Test allergen"] });
  const updatedMenu = await customer(application + "/restaurants/yespizz/menu");
  const updatedItem = updatedMenu.find(item => item.id === "2");
  assert.equal(updatedItem?.name, updatedName);
  assert.equal(updatedItem?.price, updatedPrice);
  assert.equal(updatedItem?.image, updatedImage);
  const servedImage = await fetch(new URL(updatedImage, config.urls.application), { signal: AbortSignal.timeout(8000) });
  assert.equal(servedImage.status, 200);
  assert.match(servedImage.headers.get("content-type") ?? "", /^image\/webp\b/);
  await servedImage.body?.cancel();
  const updatedQuote = await customer(application + "/checkout/quote", "POST", basket);
  assert.equal(updatedQuote.lines[0].unitPrice, updatedPrice);
  assert.equal(updatedQuote.total, quote.total + 125);
  const updatedReference = "FIT" + randomUUID();
  await assert.rejects(customer(application + "/orders", "POST", { ...orderInput, reference: updatedReference }),
    { status: 409, code: "CHECKOUT_TOTAL_CHANGED" });
  assert.ok(!(await customer(application + "/orders")).some(order => order.reference === updatedReference));
  const customBasket = { ...basket, items: [{ id: "2", quantity: 1 }, { id: "2", quantity: 1, size: "large" }] };
  const customQuote = await customer(application + "/checkout/quote", "POST", customBasket);
  const customReference = "FIT" + randomUUID();
  const customOrder = await customer(application + "/orders", "POST", {
    ...orderInput, ...customBasket, reference: customReference, expectedTotal: customQuote.total, expectedQuote: customQuote.revision,
  });
  assert.deepEqual(customOrder.lines.map(line => [line.size ?? null, line.unitPrice, line.baseAllergens]), [
    [null, updatedPrice, ["Test allergen"]], ["large", updatedPrice + 400, ["Test allergen"]],
  ]);
  await admin(sharedItemPath, "PATCH", { allergens: ["Updated test allergen"] });
  const refreshedQuote = await customer(application + "/checkout/quote", "POST", customBasket);
  assert.equal(refreshedQuote.total, customQuote.total);
  assert.notEqual(refreshedQuote.revision, customQuote.revision);
  const revisedReference = "FIT" + randomUUID();
  const revisedInput = { ...orderInput, ...customBasket, reference: revisedReference, expectedTotal: customQuote.total };
  await assert.rejects(customer(application + "/orders", "POST", { ...revisedInput, expectedQuote: customQuote.revision }),
    { status: 409, code: "CHECKOUT_QUOTE_CHANGED" });
  assert.ok(!(await customer(application + "/orders")).some(order => order.reference === revisedReference));
  const revisedOrder = await customer(application + "/orders", "POST", { ...revisedInput, expectedQuote: refreshedQuote.revision });
  assert.deepEqual(revisedOrder.lines, refreshedQuote.lines);
  assert.deepEqual(refreshedQuote.lines.map(line => line.baseAllergens), [
    ["Updated test allergen"], ["Updated test allergen"],
  ]);
  assert.deepEqual((await customer(application + `/orders/${customReference}/tracking`)).lines, customOrder.lines);
  assert.deepEqual((await admin(`/api/v1/admin/orders/${customReference}`)).lines, customOrder.lines);
  await customer(application + `/orders/${customReference}/payment`, "POST", {});
  const kitchenOrder = (await restaurant(business + "/orders")).find(order => order.reference === customReference);
  assert.equal(kitchenOrder?.stage, "received");
  assert.deepEqual(kitchenOrder.lines, customOrder.lines);
  const otherBranches = [];
  for (const { email } of config.restaurants.slice(1)) {
    const request = client("business");
    try { await login(request, business, email); }
    catch (error) {
      if (error.status !== 429 || !Number.isInteger(error.retryAfter) || error.retryAfter < 0 || error.retryAfter > 10) throw error;
      await delay((error.retryAfter + 1) * 1000);
      await login(request, business, email);
    }
    otherBranches.push(request);
  }
  let declines = 0;
  const declineReason = "Branch unavailable for this test order";
  for (const request of [restaurant, ...otherBranches]) {
    const offered = (await request(business + "/orders")).some(order => order.reference === customReference);
    if (!offered) continue;
    await request(business + `/orders/${customReference}/status`, "PATCH", { stage: "rejected", reason: declineReason });
    declines++;
  }
  assert.equal(declines, config.restaurants.length);
  const declined = await customer(application + `/orders/${customReference}/tracking`);
  assert.equal(declined.stage, "rejected");
  assert.equal(declined.paymentStatus, "refunded");
  assert.equal(declined.events.find(event => event.stage === "rejected")?.reason, declineReason);
  for (const path of stockPaths) await admin(path, "PATCH", { available: false });
  const menu = await customer(application + "/restaurants/yespizz/menu");
  assert.equal(menu.find(item => item.id === "2")?.available, false);
  await assert.rejects(customer(application + "/checkout/quote", "POST", basket), /HTTP 409/);
} finally {
  await admin(sharedItemPath, "PATCH", { name: originalItem.name, price: originalItem.price, image: originalItem.image ?? "",
    sizes: originalItem.sizes ?? [], allergens: originalItem.allergens ?? [] });
  for (const [index, path] of stockPaths.entries()) {
    await admin(path, "PATCH", { available: originalAvailability[index].available !== false });
  }
}
assert.equal((await customer(application + "/checkout/quote", "POST", basket)).total, quote.total);
console.log("Verified HTTP checkout, deduplication, demo payment, delivery, refund and shared inventory.");
