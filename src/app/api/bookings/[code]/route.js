import { requireAccess } from "@/lib/server/auth";
import {
  bookingDetails,
  bookingErrorResponse,
  cancelBooking,
  dispatchBooking,
  resendRequest,
} from "@/lib/server/bookings";
import { getDb } from "@/lib/server/mongodb";

const codeOf = async (params) => decodeURIComponent((await params).code).toUpperCase();

// GET /api/bookings/:code: the booking and the current status of its boxes.
export async function GET(request, { params }) {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  try {
    return Response.json({ success: true, ...(await bookingDetails(await getDb(), await codeOf(params))) });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't load the booking");
  }
}

const ACTIONS = {
  "resend-request": (db, user, code) => resendRequest(db, user, code),
  dispatch: (db, user, code) => dispatchBooking(db, user, code),
  cancel: (db, user, code, body) => cancelBooking(db, user, code, body.reason),
};

// POST /api/bookings/:code: { action, ...details }
//   resend-request                                           emails the booking request again
//   dispatch                                                 dispatches every box still waiting
//   cancel  { reason }                                       frees the boxes
export async function POST(request, { params }) {
  const access = await requireAccess("bookings.manage");
  if (access.denied) return access.denied;
  const body = await request.json().catch(() => null);
  const action = ACTIONS[body?.action];
  if (!action) return Response.json({ success: false, error: "Unknown action" }, { status: 400 });
  try {
    const result = await action(await getDb(), access.user, await codeOf(params), body);
    return Response.json({ success: true, ...result });
  } catch (error) {
    return bookingErrorResponse(error, "Couldn't update the booking");
  }
}
