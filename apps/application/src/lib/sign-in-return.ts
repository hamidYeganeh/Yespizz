export function signInHref(destination: string) {
  return withSignInReturn("/auth/methods", destination);
}

export function withSignInReturn(path: string, destination: string) {
  return destination ? path + (path.includes("?") ? "&" : "?") +
    new URLSearchParams({ next: destination }) : path;
}

export function signInReturn(search = window.location.search) {
  const next = new URLSearchParams(search).get("next") ?? "";
  return /^\/(?:payment|menu(?:\/[\w-]+)?|orders(?:\/FIT[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\/cancel)?)?|profile\/(?:account|address|payment|security|favorites|invite))?(?:\?[^#\\\r\n]*)?$/i.test(next)
    ? next : "";
}
