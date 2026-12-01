import { connectedOrigin } from "./native-origin.mjs";

let config;
try {
  config = JSON.parse(await new Response(process.stdin).text());
} catch {
  throw new Error("The package is missing a readable Capacitor configuration.");
}
if (typeof config?.server?.url !== "string" || new URL(config.server.url).href !== connectedOrigin.href ||
    (config.server.cleartext !== undefined && config.server.cleartext !== false)) {
  throw new Error("The package does not point to the requested HTTPS origin.");
}
console.log("Verified the packaged Capacitor HTTPS origin.");
