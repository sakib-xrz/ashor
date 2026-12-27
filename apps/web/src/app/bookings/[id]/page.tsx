import type { Metadata } from "next";
import { BookingDetails } from "./booking-details";

export const metadata: Metadata = { title: "Booking" };

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  return <BookingDetails bookingId={(await params).id} />;
}
