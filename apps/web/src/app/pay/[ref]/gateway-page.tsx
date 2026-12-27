"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { LoadError } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRequiredUser } from "@/hooks/use-session";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

/** The fake gateway. Deliberately plain: in real life this page belongs to another company. */
export function GatewayPage({ paymentRef }: { paymentRef: string }) {
  const user = useRequiredUser("CUSTOMER");
  const router = useRouter();
  const { data, error, refetch } = useQuery({ queryKey: ["payment", paymentRef], queryFn: () => api.gatewayPayment(paymentRef), enabled: Boolean(user) });
  const pay = useMutation({
    mutationFn: (action: string) => api.gatewayPay(paymentRef, action),
    onSuccess: () => router.push(`/bookings/${data!.bookingId}`),
  });
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} what="payment" />;
  if (!data) return <Skeleton className="h-80" role="status" aria-label="Loading the payment" />;

  const late = data.lateSeconds % 60 === 0 ? `${data.lateSeconds / 60} minutes` : `${data.lateSeconds} seconds`;
  const actions = [
    ["succeed", "Succeed", "default"],
    ["fail", "Fail", "outline"],
    ["succeed_twice", "Succeed but send the webhook twice", "outline"],
    ["succeed_late", `Succeed but send the webhook after ${late}`, "outline"],
  ] as const;
  return (
    <div className="border-2 border-foreground bg-card p-6">
      <h1 className="text-5xl!">Test payment {money(data.amountBdt * 100)}</h1>
      <p className="mt-3 text-muted-foreground">This is a practice gateway. No real money moves. Choose what should happen.</p>
      <div className="mt-6 grid gap-2.5">
        {actions.map(([action, label, variant]) => (
          <Button key={action} variant={variant} className="h-auto min-h-11 justify-start py-2 text-left whitespace-normal" disabled={pay.isPending || pay.isSuccess} onClick={() => pay.mutate(action)}>
            {label}
          </Button>
        ))}
      </div>
      {pay.error && <p role="alert" className="mt-4 font-semibold text-destructive">{pay.error.message}</p>}
    </div>
  );
}
