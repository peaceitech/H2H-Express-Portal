import { requireAccess } from "@/lib/server/auth";
import { bookingErrorResponse, deleteAgent, updateAgent } from "@/lib/server/bookings";
import { getDb } from "@/lib/server/mongodb";

// PATCH /api/bookings/agents/:id: { name, to, cc, airports }
export async function PATCH(request, { params }) {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  const body = await request.json().catch(() => null);
  try {
    const { id } = await params;
    return Response.json({ success: true, agent: await updateAgent(await getDb(), access.user, id, body) });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't save the agent");
  }
}

// DELETE /api/bookings/agents/:id
export async function DELETE(request, { params }) {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  try {
    const { id } = await params;
    await deleteAgent(await getDb(), id);
    return Response.json({ success: true });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't remove the agent");
  }
}
