import { BookingsView } from "@/components/admin/bookings-view";

export const metadata = {
  title: "Airline bookings | H2H Express",
};

export default function BookingsPage() {
  return (
    <main className="flex flex-1 flex-col gap-5 p-4 md:p-6">
      <BookingsView />
    </main>
  );
}
