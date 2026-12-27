import type { Metadata } from "next";
import { SeatPicker } from "@/components/seat-map/seat-picker";

export const metadata: Metadata = { title: "Choose seats" };

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  return <SeatPicker eventId={(await params).id} />;
}
