import { connectedOrigin } from "./native-origin.mjs";

const role = process.argv[2] ?? "application";
if (role !== "application" && role !== "courier") throw new Error("Choose application or courier.");
const appId = `com.yespiz.${role}`;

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
if (config.appId !== appId) throw new Error(`The package does not contain the expected application ID ${appId}.`);
console.log(`Verified ${appId} and its packaged Capacitor HTTPS origin.`);
