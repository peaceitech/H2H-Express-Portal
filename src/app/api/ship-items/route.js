import { getConfig } from "@/lib/server/config";
import { getDb } from "@/lib/server/mongodb";
import { priceList } from "@/lib/pricing";

// GET /api/ship-items: the fixed-price items each route lists, for the public /ship form.
// Names only: prices are confirmed at the office, so they stay with staff.
export async function GET() {
  try {
    const { rates } = await getConfig(await getDb());
    const items = Object.fromEntries(
      Object.entries(rates).map(([route, routeRates]) => [
        route,
        priceList(routeRates).map(({ id, name }) => ({ id, name })),
      ]),
    );
    return Response.json({ success: true, items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Loading ship items failed", error);
    return Response.json({ success: false, error: "Couldn't load items" }, { status: 500 });
  }
}
