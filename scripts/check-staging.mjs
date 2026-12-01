import { constants } from "node:fs";
import { access, lstat, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const issues = [];
const env = process.env;
const releaseDirectory = await realpath(fileURLToPath(new URL("../", import.meta.url)));
function insideRelease(path) {
  const location = relative(releaseDirectory, path);
  return location !== ".." && !location.startsWith(`..${sep}`) && !isAbsolute(location);
}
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
    const existing = await stat(file, { bigint: true }).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!existing) {
      const entry = await lstat(file).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (entry) {
        issues.push(`${key} must not point to a missing symlink target.`);
        return;
      }
    }
    const path = existing ? await realpath(file) : join(canonicalParent, basename(file));
    if (insideRelease(file) || insideRelease(path)) {
      issues.push(`${key} must point outside the release directory so data survives a release change.`);
      return;
    }
    if (!existing) return { path };
    if (!existing.isFile()) throw new Error("Expected a regular file");
    await access(file, constants.R_OK | constants.W_OK);
    return { path, identity: `${existing.dev}:${existing.ino}` };
  } catch {
    issues.push(`${key} needs a writable parent directory and, if present, a readable and writable SQLite file.`);
  }
}));
const resolvedPaths = paths.filter(Boolean);
const identities = resolvedPaths.flatMap(({ identity }) => identity === undefined ? [] : [identity]);
if (new Set(resolvedPaths.map(({ path }) => path)).size !== resolvedPaths.length ||
    new Set(identities).size !== identities.length) {
  issues.push("Use a separate SQLite file for each database.");
}

const origins = ["BETTER_AUTH_URL", "ADMIN_AUTH_URL", "BUSINESS_AUTH_URL", "COURIER_PUBLIC_URL"].map(key => {
  try {
    const url = new URL(env[key] ?? "");
    if (url.protocol === "https:" && url.href === url.origin + "/" && !url.port &&
        /^[a-z0-9.-]+$/.test(url.hostname) && url.hostname.includes(".") && !url.hostname.endsWith(".") &&
        !/^(?:127\.|0\.|.*\.localhost$|.*\.invalid$|(?:.*\.)?example\.com$)/i.test(url.hostname)) return url.origin;
  } catch {}
  issues.push(`${key} must be a public HTTPS origin.`);
});
if (origins.every(Boolean) && new Set(origins).size !== origins.length) {
  issues.push("Use a separate HTTPS origin for each app.");
}
if (env.YESPIZZ_API_URL !== "http://127.0.0.1:7038") issues.push("YESPIZZ_API_URL must use the staging loopback API on port 7038.");
if ((env.BETTER_AUTH_SECRET ?? "").length < 32) issues.push("BETTER_AUTH_SECRET must be set with at least 32 characters.");
if (!/^\S+@\S+\.\S+$/.test(env.ADMIN_EMAIL?.trim() ?? "")) issues.push("Set the staging administrator email.");
if (env.YESPIZZ_VERIFY_BUILT === "1" || env.YESPIZZ_LOCAL_DEMO === "1" || env.YESPIZZ_MOBILE_DEMO_ORIGIN ||
    env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1") issues.push("Disable demo checkout and offline mode.");
if (env.CUSTOMER_AUTH_DATABASE_URL || env.CUSTOMER_AUTH_DATABASE_DATABASE_URL_UNPOOLED) {
  issues.push("Unset the external customer authentication database on this shared SQLite host.");
}
if (env.COMMERCE_DATABASE_URL || env.COMMERCE_POSTGRES_URL) issues.push("Unset the separate public commerce database on this shared SQLite host.");
const stripeConfigured = Boolean(env.STRIPE_SECRET_KEY || env.STRIPE_WEBHOOK_SECRET);
const mailConfigured = Boolean(env.RESEND_API_KEY || env.AUTH_EMAIL_FROM);
if (stripeConfigured && !/^(?:sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? "")) issues.push("Set a Stripe Test secret key.");
if (stripeConfigured && !env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) issues.push("Set the Stripe webhook signing secret.");
if (mailConfigured && (!env.RESEND_API_KEY || !env.AUTH_EMAIL_FROM)) issues.push("Configure both the receipt sender and email API key.");

const optionalProviders = [
  ["FCM", ["FCM_PROJECT_ID", "FCM_CLIENT_EMAIL", "FCM_PRIVATE_KEY"]],
  ["APNs", ["APNS_TEAM_ID", "APNS_KEY_ID", "APNS_PRIVATE_KEY", "APNS_TOPIC"]],
  ["Apple sign-in", ["APPLE_CLIENT_ID", "APPLE_CLIENT_SECRET"]],
  ["Google sign-in", ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]],
];
for (const [provider, keys] of optionalProviders) {
  const configured = keys.some(key => Boolean(env[key]?.trim()));
  const missing = keys.filter(key => !env[key]?.trim());
  if (configured && missing.length) issues.push(`${provider} setup is incomplete. Set ${missing.join(", ")}.`);
}
if (env.APNS_PRODUCTION && !["0", "1"].includes(env.APNS_PRODUCTION)) {
  issues.push("APNS_PRODUCTION must be 0 or 1.");
}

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
  if (!stripeConfigured) console.log("Stripe Test is not configured. Checkout is unavailable until both Stripe settings are supplied.");
  if (!mailConfigured) console.log("Email is not configured. Enable it before the pilot email checks.");
}
