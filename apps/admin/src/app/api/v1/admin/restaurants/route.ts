import { proxyAuth } from "../../../../../../../../packages/staff/api-client";
import { signedIn } from "../../../../admin-session";
import { businesses } from "../../../../../../../../packages/ui/src/order-store";
import { getRecord } from "../../../../../../../../packages/ui/src/commerce-store";
export async function GET() {
  if (!await signedIn()) return new Response(null, { status: 401 });
  const restaurants = businesses().map(shop => ({ ...shop,
    accepting: getRecord(shop.owner, "restaurant", "settings")?.accepting === true,
  }));
  return Response.json(restaurants, { headers: { "Cache-Control": "no-store" } });
}
async function forward(request: Request) { return proxyAuth(request); }
export { forward as POST };
