import { readFile } from "node:fs/promises";
import { publicHttpsOrigin } from "./public-https-origin.mjs";

const roles = ["application", "admin", "business", "courier"];
const [role, target, publicTarget] = process.argv.slice(2);

function config(origin) {
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    rewrites: [{ source: "/:path*", destination: origin.origin + "/:path*" }],
  };
}

if (role === "--all" || role === "--caddy") {
  const input = JSON.parse(await readFile(target, "utf8"));
  const mappings = roles.map(name => ({
    name, host: publicHttpsOrigin(input[name]?.host), public: publicHttpsOrigin(input[name]?.public),
  }));
  const hosts = new Set(mappings.map(({ host }) => host.hostname));
  const publicHosts = new Set(mappings.map(mapping => mapping.public.hostname));
  if (hosts.size !== roles.length || publicHosts.size !== roles.length ||
      [...hosts].some(host => publicHosts.has(host))) {
    throw new Error("Each role needs distinct host and public domains, with no overlap between the two sets.");
  }
  if (role === "--caddy") {
    if (publicTarget && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(publicTarget)) {
      throw new Error("Use the full Git commit SHA for the Caddy release header.");
    }
    const release = publicTarget ?? "{$YESPIZZ_RELEASE_ID:unknown}";
    const ports = { application: 7031, admin: 7032, business: 7033, courier: 7034 };
    const sites = mappings.map(({ name, host, public: external }) => {
      return `${host.hostname} {
  header X-Yespizz-Release ${release}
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
  const origin = publicHttpsOrigin(target);
  if (publicTarget && publicHttpsOrigin(publicTarget).hostname === origin.hostname) {
    throw new Error("The persistent host and public Vercel hostname must differ.");
  }
  console.log(JSON.stringify(config(origin), null, 2));
}
