export function authRetryMessage(
  retryAfter: string | null,
  german = false,
): string {
  const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
  if (Number.isSafeInteger(seconds) && seconds > 0) {
    return german
      ? `Zu viele Versuche. Versuche es in ${seconds} ${seconds === 1 ? "Sekunde" : "Sekunden"} erneut.`
      : `Too many attempts. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
  }
  return german
    ? "Zu viele Versuche. Versuche es später erneut."
    : "Too many attempts. Try again later.";
}
