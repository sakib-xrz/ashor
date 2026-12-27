import type { Metadata } from "next";
import { GatewayPage } from "./gateway-page";

export const metadata: Metadata = { title: "Test payment" };

export default async function PayPage({ params }: { params: Promise<{ ref: string }> }) {
  return (
    <div className="page grid min-h-[calc(100dvh-4.25rem)] place-items-center py-6">
      <div className="w-full max-w-lg">
        <GatewayPage paymentRef={(await params).ref} />
      </div>
    </div>
  );
}
