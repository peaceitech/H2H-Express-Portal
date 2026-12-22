import { requireAccess } from "@/lib/server/auth";
import { bookingErrorResponse, createBooking, listAgents, listBookings, waitingBoxes } from "@/lib/server/bookings";
import { getDb } from "@/lib/server/mongodb";

// GET /api/bookings: every airline booking, the closed boxes waiting for one, and the cargo agents.
export async function GET() {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  try {
    const db = await getDb();
    const [bookings, waiting, agents] = await Promise.all([listBookings(db), waitingBoxes(db), listAgents(db)]);
    return Response.json({ success: true, bookings, waiting, agents });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't load airline bookings");
  }
}

// POST /api/bookings: books closed boxes and (unless send is false) emails the request to the agent.
// Body: { agentId, boxes: [{ code, length, width, height }], departureDate, grossWeight, value,
//         currency, commodity, serviceLevel, notes, send }
export async function POST(request) {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  const body = await request.json().catch(() => null);
  try {
    const result = await createBooking(await getDb(), access.user, body);
    return Response.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't create the booking");
  }
}
