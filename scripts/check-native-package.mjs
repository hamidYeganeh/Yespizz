let config;
try {
  config = JSON.parse(await new Response(process.stdin).text());
} catch {
  throw new Error("The package is missing a readable Capacitor configuration.");
}
const expected = new URL(process.env.CAPACITOR_SERVER_URL);
if (expected.protocol !== "https:" || expected.href !== expected.origin + "/" ||
    typeof config?.server?.url !== "string" || new URL(config.server.url).href !== expected.href ||
    config.server.cleartext === true) {
  throw new Error("The package does not point to the requested HTTPS origin.");
}
console.log("Verified the packaged Capacitor HTTPS origin.");
