export async function commerceApi<T>(path: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/v1/${path}`, {
    method, cache: "no-store", signal, ...(data !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new CommerceRequestError(result?.error || "The request could not be completed.", response.status);
  return result as T;
}
export class CommerceRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
