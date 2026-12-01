export async function commerceApi<T>(path: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/v1/${path}`, {
    method, cache: "no-store", signal, ...(data !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  const result = await response.json().catch(() => {
    if (signal?.aborted) throw signal.reason;
    if (response.ok) throw new CommerceRequestError("The server returned an incomplete response. Please try again.", 502);
    return null;
  });
  if (!response.ok) throw new CommerceRequestError(result?.error || "The request could not be completed.", response.status, result?.code);
  return result as T;
}
export class CommerceRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
