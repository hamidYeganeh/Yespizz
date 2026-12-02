import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const admin = "http://127.0.0.1:7032";
const customer = "http://127.0.0.1:7031";
const prefix = "/api/v1/admin";
const config = JSON.parse(await readFile(new URL("../.data/connected-local/access.json", import.meta.url), "utf8"));
const email = config.accounts.admin;
const password = config.password;

async function request(origin, path, method = "GET", body, cookie = "") {
  const response = await fetch(origin + path, {
    method, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { origin, cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
  return response;
}

const login = await request(admin, prefix + "/auth/sign-in", "POST", { email, password });
const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
assert.ok(cookie, "Admin session was not established.");
const examples = [
  ["content", "showcase-basil", { placement: "home", headline: "Basil Margherita",
    description: "Explore fresh basil and mozzarella in our sample menu.", destination: "/menu/5", published: true }, "content/home"],
  ["promotions", "showcase-five", { name: "Sample pizza night offer", code: "SAMPLE5", amount: 500,
    minimum: 2000, active: true }, "offers"],
];
for (const [collection, id, fields, publicPath] of examples) {
  await request(admin, prefix + "/" + collection + "/" + id, "PUT", fields, cookie);
  const records = await (await request(customer, "/api/v1/" + publicPath)).json();
  assert.ok(records.some(row => row.id === id), `Missing ${id} in customer response`);
  console.log("Verified", id, "through", publicPath);
}

const customerLogin = await request(customer, "/api/v1/auth/sign-in", "POST", {
  email: config.accounts.customer, password,
});
const customerCookie = customerLogin.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
assert.ok(customerCookie, "Customer session was not established.");
const api = async (path, method, body) =>
  (await request(customer, "/api/v1/" + path, method, body, customerCookie)).json();
const sampleAddress = { name: "Sample Vienna address", line: "Testgasse 5", city: "Vienna", postalCode: "1010" };
if (!(await api("me/addresses")).some(address => address.name === sampleAddress.name))
  await api("me/addresses", "POST", sampleAddress);
assert.ok((await api("me/addresses")).some(address => address.name === sampleAddress.name));
await api("me/favorites/5", "PUT", {});
assert.ok((await api("me/favorites")).some(item => item.id === "5"));
for (const path of ["orders", "me/cards", "me/notifications", "support/tickets"]) {
  const rows = await api(path);
  assert.ok(Array.isArray(rows));
  console.log(path, rows.length);
}
for (const path of ["/orders", "/profile/account", "/profile/address", "/profile/favorites", "/profile/payment", "/profile/security", "/profile/invite", "/notifications", "/profile/help/chat", "/payment", "/profile/offers/showcase-five"]) {
  const response = await request(customer, path, "GET", undefined, customerCookie);
  assert.match(response.headers.get("content-type") ?? "", /text\/html/);
  console.log(response.status, path);
}
console.log("Payment configuration", (await api("integrations/payments")).enabled);
