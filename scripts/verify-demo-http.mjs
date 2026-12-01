import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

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
    assert.ok(response.ok, `${name} ${method} ${path} returned HTTP ${response.status}`);
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";")[0];
      cookies.set(pair.split("=")[0], pair);
    }
    return accept === "text/event-stream" ? response : response.json();
  };
}

const customer = client("application");
const restaurant = client("business");
const courier = client("courier");
const admin = client("admin");
const business = "/api/v1/business";
const application = "/api/v1";
const login = (request, prefix, email) => request(prefix + "/auth/sign-in", "POST", { email, password: config.password });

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
await login(customer, application, config.customerEmail);
await login(restaurant, business, config.restaurants[0].email);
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
const attempts = await Promise.all([
  customer(application + "/orders", "POST", orderInput),
  customer(application + "/orders", "POST", orderInput),
]);
assert.ok(attempts.every(order => order.reference === reference && order.total === quote.total));
assert.equal((await customer(application + "/orders")).filter(order => order.reference === reference).length, 1);
await customer(application + orderPath + "/payment", "POST", {});
const paid = await customer(application + orderPath + "/tracking");
assert.equal(paid.paymentStatus, "paid");
assert.equal(paid.total, quote.total);
const receipt = await customer(application + orderPath + "/receipt");
assert.equal(receipt.reference, reference);
assert.equal(receipt.total, quote.total);

const anonymous = client("application");
const otherCustomer = client("application");
await login(otherCustomer, application, config.otherCustomerEmail);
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

for (const stage of ["accepted", "ready"]) await restaurant(business + orderPath + "/status", "PATCH", { stage });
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
await courier("/api/courier", "POST", { action: "pickup", reference });
await courier("/api/courier", "POST", { action: "location", reference, lat: 48.21, lng: 16.37 });
const tracked = await customer(application + orderPath + "/tracking");
const travelling = (await courier("/api/courier")).find(order => order.reference === reference);
assert.equal(tracked.stage, "out_for_delivery");
assert.equal(tracked.courierLocation.routingAvailable, false);
assert.ok(Number.isFinite(Date.parse(tracked.courierLocation.at)));
assert.equal(travelling?.locationUpdatedAt, tracked.courierLocation.at);
assert.equal(travelling?.routingAvailable, false);

await Promise.all([
  courier("/api/courier", "POST", { action: "deliver", reference }),
  courier("/api/courier", "POST", { action: "deliver", reference }),
]);
assert.ok(!(await courier("/api/courier")).some(order => order.reference === reference));
await courier("/api/courier", "POST", { action: "logout" });
await assert.rejects(courier("/api/courier"), /HTTP 401/);
await courier("/api/courier", "POST", { action: "logout" });

await login(admin, "/api/v1/admin", config.adminEmail);
for (const order of [await customer(application + orderPath + "/tracking"), await admin("/api/v1/admin" + orderPath)]) {
  assert.equal(order.stage, "delivered");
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

const branches = await admin("/api/v1/admin/restaurants");
assert.ok(branches.length > 0);
const stockPaths = branches.map(({ owner }) => "/api/v1/admin/menu-items/2?restaurant=" + encodeURIComponent(owner));
const originalAvailability = await Promise.all(stockPaths.map(path => admin(path)));
try {
  for (const path of stockPaths) await admin(path, "PATCH", { available: false });
  const menu = await customer(application + "/restaurants/yespizz/menu");
  assert.equal(menu.find(item => item.id === "2")?.available, false);
  await assert.rejects(customer(application + "/checkout/quote", "POST", basket), /HTTP 409/);
} finally {
  for (const [index, path] of stockPaths.entries()) {
    await admin(path, "PATCH", { available: originalAvailability[index].available !== false });
  }
}
assert.equal((await customer(application + "/checkout/quote", "POST", basket)).total, quote.total);
console.log("Verified HTTP checkout, deduplication, demo payment, delivery, refund and shared inventory.");
