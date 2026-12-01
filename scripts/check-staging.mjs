import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const issues = [];
const env = process.env;
const paths = await Promise.all(["ORDER", "BUSINESS", "ADMIN", "AUTH"].map(async name => {
  const key = `${name}_DATABASE_PATH`;
  const value = env[key];
  if (!value || !isAbsolute(value)) {
    issues.push(`${key} must be an absolute path.`);
    return;
  }
  const file = resolve(value);
  const parent = dirname(file);
  try {
    await access(parent, constants.R_OK | constants.W_OK | constants.X_OK);
    if (!(await stat(parent)).isDirectory()) throw new Error("Expected a directory");
    const canonicalParent = await realpath(parent);
    const existing = await stat(file).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!existing) return join(canonicalParent, basename(file));
    if (!existing.isFile()) throw new Error("Expected a regular file");
    await access(file, constants.R_OK | constants.W_OK);
    return await realpath(file);
  } catch {
    issues.push(`${key} needs a writable parent directory and, if present, a readable and writable SQLite file.`);
  }
}));
if (paths.every(Boolean) && new Set(paths).size !== paths.length) {
  issues.push("Use a separate SQLite file for each database.");
}

const origins = ["BETTER_AUTH_URL", "ADMIN_AUTH_URL", "BUSINESS_AUTH_URL", "COURIER_PUBLIC_URL"].map(key => {
  try {
    const url = new URL(env[key] ?? "");
    if (url.protocol === "https:" && url.origin === url.href.slice(0, -1) &&
        !/^(?:localhost|127\.|0\.|\[::|.*\.localhost$|.*\.example\.com$)/i.test(url.hostname)) return url.origin;
  } catch {}
  issues.push(`${key} must be a public HTTPS origin.`);
});
if (origins.every(Boolean) && new Set(origins).size !== origins.length) {
  issues.push("Use a separate HTTPS origin for each app.");
}
if (env.YESPIZZ_API_URL !== "http://127.0.0.1:7038") issues.push("YESPIZZ_API_URL must use the staging loopback API on port 7038.");
if ((env.BETTER_AUTH_SECRET ?? "").length < 32) issues.push("BETTER_AUTH_SECRET must be set with at least 32 characters.");
if (!/^\S+@\S+\.\S+$/.test(env.ADMIN_EMAIL?.trim() ?? "")) issues.push("Set the staging administrator email.");
if (env.YESPIZZ_VERIFY_BUILT === "1" || env.YESPIZZ_LOCAL_DEMO === "1" || env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1") issues.push("Disable demo checkout and offline mode.");
if (env.CUSTOMER_AUTH_DATABASE_URL || env.CUSTOMER_AUTH_DATABASE_DATABASE_URL_UNPOOLED) {
  issues.push("Unset the external customer authentication database on this shared SQLite host.");
}
if (env.COMMERCE_DATABASE_URL || env.COMMERCE_POSTGRES_URL) issues.push("Unset the separate public commerce database on this shared SQLite host.");
if (!/^(?:sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? "")) issues.push("Set a Stripe Test secret key.");
if (!env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) issues.push("Set the Stripe webhook signing secret.");
if (!env.RESEND_API_KEY || !env.AUTH_EMAIL_FROM) issues.push("Configure the receipt sender and email API key.");

if (env.ORDER_ALERT_WEBHOOK) {
  try {
    const alert = new URL(env.ORDER_ALERT_WEBHOOK);
    if (alert.protocol !== "https:" || alert.username || alert.password || alert.hash) throw new Error();
  } catch {
    issues.push("ORDER_ALERT_WEBHOOK must be an HTTPS receiver URL without embedded credentials or a fragment.");
  }
}

if (issues.length) {
  console.error(issues.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Staging configuration passed local validation.");
}
