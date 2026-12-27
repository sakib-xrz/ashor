import type { Metadata } from "next";
import { Dashboard } from "@/components/organizer/dashboard";

export const metadata: Metadata = { title: "Sales" };

export default function OrganizerPage() {
  return <Dashboard />;
}
