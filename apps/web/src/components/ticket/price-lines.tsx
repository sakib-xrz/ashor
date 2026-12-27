import { money } from "@/lib/format";
import type { Booking } from "@/lib/types";

export function PriceLines({ price }: { price: Booking["price"] }) {
  const lines: [string, number, "minus"?][] = [
    ["Seats", price.gross],
    ["Early bird", price.earlyBird, "minus"],
    [price.discountName ?? "Discount", price.discount, "minus"],
    ["Service fee", price.serviceFee],
    ["VAT", price.vat],
  ];
  return (
    <dl className="grid gap-1.5">
      {lines.map(([label, amount, minus]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt>{label}</dt>
          <dd>{minus && amount > 0 && "−"}{money(amount)}</dd>
        </div>
      ))}
      <div className="mt-2 flex items-baseline justify-between gap-4 border-t-2 border-foreground pt-3">
        <dt className="text-lg font-bold">Total</dt>
        <dd className="text-4xl leading-none font-extrabold [font-stretch:75%]">{money(price.payable)}</dd>
      </div>
    </dl>
  );
}
