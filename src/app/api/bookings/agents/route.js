import { requireAccess } from "@/lib/server/auth";
import { bookingErrorResponse, createAgent, listAgents } from "@/lib/server/bookings";
import { getDb } from "@/lib/server/mongodb";

// GET /api/bookings/agents: every cargo agent (Settings).
export async function GET() {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  try {
    return Response.json({ success: true, agents: await listAgents(await getDb()) });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't load cargo agents");
  }
}

// POST /api/bookings/agents: { name, to, cc, airports } adds a cargo agent.
export async function POST(request) {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  const body = await request.json().catch(() => null);
  try {
    return Response.json({ success: true, agent: await createAgent(await getDb(), access.user, body) }, { status: 201 });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't save the agent");
  }
}
