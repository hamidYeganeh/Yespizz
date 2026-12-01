import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { getAuth, handleCustomerAuth } from "../../../api/src/customer-auth.ts";
import { signInReturn, withSignInReturn } from "./sign-in-return.ts";

test("checkout and tracking return to the same order after sign-in", () => {
  const reference = "FIT00000000-0000-4000-8000-000000000000";
  const order = "/orders/" + reference;
  for (const destination of [order + "?payment=return", order + "/cancel", "/payment?resume=" + reference, "/orders"]) {
    const url = new URL(withSignInReturn("/auth/sign-in", destination), "https://yespizz.example");
    assert.equal(signInReturn(url.search), destination);
  }
  for (const destination of ["https://external.example", "//external.example", "/orders/%2f%2fexternal.example", "/orders/../payment"]) {
    assert.equal(signInReturn("?" + new URLSearchParams({ next: destination })), "");
  }
});

test("customer verifies email, sets password, logs in and resets password", async (t) => {
  Object.assign(process.env, {
    AUTH_DATABASE_PATH: join(
      mkdtempSync(join(tmpdir(), "yespiz-customer-")),
      "test.sqlite",
    ),
    BETTER_AUTH_URL: "http://localhost:7031",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    RESEND_API_KEY: "fixture",
    AUTH_EMAIL_FROM: "yespiz@example.test",
  });
  let code, message;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails");
    message = JSON.parse(init.body);
    assert.deepEqual(message.to, ["customer@example.test"]);
    code = message.text.match(/\b\d{5}\b/)?.[0];
    return new Response("{}");
  });
  const { api } = await getAuth(),
    email = "customer@example.test",
    password = "MyCustomerPass1";
  await api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const verified = await api.signInEmailOTP({
    body: { email, otp: code },
    asResponse: true,
  });
  const cookie = verified.headers
    .getSetCookie()
    .map((raw) => raw.split(";")[0])
    .join("; ");
  await api.setPassword({
    headers: { cookie },
    body: { newPassword: password },
  });
  await api.signInEmail({ body: { email, password } });
  await api.requestPasswordResetEmailOTP({ body: { email } });
  await api.resetPasswordEmailOTP({
    body: { email, otp: code, password: password + "2" },
  });
  await assert.rejects(api.signInEmail({ body: { email, password } }));
  const signedIn = await api.signInEmail({ body: { email, password: password + "2" }, asResponse: true });
  const freshCookie = signedIn.headers.getSetCookie().map(raw => raw.split(";")[0]).join("; ");
  await api.deleteUser({ headers: { cookie: freshCookie }, body: { callbackURL: "/" } });
  assert.equal(message.subject, "Confirm account deletion");
  assert.equal(new URL(message.text).pathname, "/api/auth/delete-user/callback");
  globalThis.fetch = async () => new Response(null, { status: 403 });
  const rejected = await handleCustomerAuth(new Request("http://localhost:7031/api/auth/email-otp/send-verification-otp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, type: "sign-in" }),
  }));
  assert.equal(rejected.status, 503);
});
