export function publicHttpsOrigin(value, { allowBuildFixture = false } = {}) {
  const url = new URL(value);
  const hostname = url.hostname;
  const labels = hostname.split(".");
  const suffix = labels.at(-1);
  const reserved = ["example", "invalid", "local", "localhost", "test"].includes(suffix) ||
    /(?:^|\.)example\.(?:com|org|net)$/.test(hostname);
  if (url.protocol !== "https:" || url.href !== url.origin + "/" || url.port ||
      labels.length < 2 || !/^[a-z]/.test(suffix) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      (reserved && !(allowBuildFixture && suffix === "invalid"))) {
    throw new Error("Expected a public HTTPS hostname with the default port and no path.");
  }
  return url;
}
