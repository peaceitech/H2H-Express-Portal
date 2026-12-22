import { BookingDetail } from "@/components/admin/booking-detail";

// Booking codes are only known when the page is opened, so this page renders on request.
export const instant = false;

export const metadata = {
  title: "Airline booking | H2H Express",
};

export default async function BookingPage({ params }) {
  const { code } = await params;
  const bookingCode = decodeURIComponent(code).toUpperCase();
  return (
    <main className="flex flex-1 flex-col gap-5 p-4 md:p-6">
      <BookingDetail key={bookingCode} code={bookingCode} />
    </main>
  );
}
