if (process.env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1" || process.env.YESPIZZ_LOCAL_DEMO === "1") {
  throw new Error("Disable offline and demo modes for a connected native package.");
}

const value = process.env.CAPACITOR_SERVER_URL;
let origin;
try { origin = new URL(value); } catch {}
if (!origin || origin.protocol !== "https:" || origin.username || origin.password ||
    origin.href !== origin.origin + "/" ||
    /^(localhost|127\.|0\.|\[::|.*\.localhost$)/i.test(origin.hostname)) {
  throw new Error("Set CAPACITOR_SERVER_URL to the staging or release HTTPS origin.");
}
