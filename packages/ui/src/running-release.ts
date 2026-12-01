import "server-only";

export function GET() {
  return Response.json({ release: process.env.YESPIZZ_RUNNING_RELEASE ?? null }, {
    headers: { "Cache-Control": "no-store" },
  });
}
