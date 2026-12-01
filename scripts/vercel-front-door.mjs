import { readFile } from "node:fs/promises";

const roles = ["application", "admin", "business", "courier"];
const [role, target, publicTarget] = process.argv.slice(2);

function httpsOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.href !== url.origin + "/" ||
      /^(localhost|127\.|0\.|\[::|.*\.localhost$)/i.test(url.hostname)) {
    throw new Error("Provide a public HTTPS origin without a path.");
  }
  return url;
}

function config(origin) {
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    rewrites: [{ source: "/:path*", destination: origin.origin + "/:path*" }],
  };
}

if (role === "--all" || role === "--caddy") {
  const input = JSON.parse(await readFile(target, "utf8"));
  const mappings = roles.map(name => ({
    name, host: httpsOrigin(input[name]?.host), public: httpsOrigin(input[name]?.public),
  }));
  const hosts = new Set(mappings.map(({ host }) => host.hostname));
  const publicHosts = new Set(mappings.map(mapping => mapping.public.hostname));
  if (hosts.size !== roles.length || publicHosts.size !== roles.length ||
      [...hosts].some(host => publicHosts.has(host))) {
    throw new Error("Each role needs distinct host and public domains, with no overlap between the two sets.");
  }
  if (role === "--caddy") {
    const ports = { application: 7031, admin: 7032, business: 7033, courier: 7034 };
    const sites = mappings.map(({ name, host, public: external }) => {
      if (![host, external].every(url => /^[a-z0-9.-]+$/i.test(url.hostname) && !url.port)) {
        throw new Error("Caddy generation requires public DNS hostnames and the default HTTPS port.");
      }
      return `${host.hostname} {
  header X-Yespizz-Release {$YESPIZZ_RELEASE_ID:unknown}
  reverse_proxy 127.0.0.1:${ports[name]} {
    header_up Host ${external.hostname}
    header_up X-Forwarded-Host ${external.hostname}
    header_up X-Forwarded-Proto https
    flush_interval -1
  }
}
`;
    });
    console.log(sites.join("\n"));
  } else {
    console.log(JSON.stringify(Object.fromEntries(mappings.map(({ name, host }) => [name, config(host)])), null, 2));
  }
} else {
  if (!roles.includes(role)) throw new Error("Usage: node scripts/vercel-front-door.mjs <role> <host-origin> [public-origin] or --all <mapping.json>");
  const origin = httpsOrigin(target);
  if (publicTarget && httpsOrigin(publicTarget).hostname === origin.hostname) {
    throw new Error("The persistent host and public Vercel hostname must differ.");
  }
  console.log(JSON.stringify(config(origin), null, 2));
}
