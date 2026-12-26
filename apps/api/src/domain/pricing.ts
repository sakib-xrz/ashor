/**
 * Pricing and refunds. Pure functions: no database, no clock, no hidden inputs.
 * All money is integer poisha (1 BDT = 100 poisha); all percentages are basis points.
 */

export interface PricedSeat {
  id: string;
  section: string;
  rowOrder: number;
  number: number;
  price: number;
}

export interface PromotionRule {
  code: string;
  kind: "SEAT_PERCENT" | "BOOKING_PERCENT";
  percentBps: number;
  /** Empty means every section. */
  sectionNames: string[];
  couponCode: string | null;
  minSeats: number;
  minSubtotal: number;
  maxDiscount: number | null;
  /** Exclusive end: the promotion applies while at < endsAt. */
  endsAt: Date | null;
  /** Lower wins a tie. */
  priority: number;
}

export interface FeePolicy {
  serviceFeeBps: number;
  serviceFeeMin: number;
  serviceFeeMax: number;
  vatBps: number;
}

export type CouponResult = "NONE" | "APPLIED" | "UNKNOWN" | "EXPIRED" | "BELOW_MINIMUM" | "OTHER_DISCOUNT_IS_BETTER";

export interface PriceBreakdown {
  gross: number;
  earlyBird: number;
  subtotal: number;
  discount: number;
  discountCode: string | null;
  serviceFee: number;
  vat: number;
  payable: number;
  coupon: CouponResult;
  seats: { id: string; price: number; netPrice: number }[];
}

/** bps% of amount, rounded half-up to the nearest poisha. Integer arithmetic only. */
export function percentOf(amount: number, bps: number): number {
  return Math.floor((amount * bps + 5_000) / 10_000);
}

export function roundToWholeBdt(poisha: number): number {
  return Math.floor((poisha + 50) / 100) * 100;
}

function isRunning(promotion: PromotionRule, at: Date): boolean {
  return promotion.endsAt === null || at.getTime() < promotion.endsAt.getTime();
}

function coversSection(promotion: PromotionRule, section: string): boolean {
  return promotion.sectionNames.length === 0 || promotion.sectionNames.includes(section);
}

/**
 * Splits `total` over `weights` with the largest-remainder method.
 * Ties go to the earlier position, so callers sort seats by row, then number.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => 0);
  const shares = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - shares.reduce((a, b) => a + b, 0);
  const byRemainder = weights
    .map((w, index) => ({ index, remainder: (total * w) % sum }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (left === 0) break;
    shares[index]! += 1;
    left -= 1;
  }
  return shares;
}

/**
 * @param at Server time when the hold was created. The price is fixed at that moment.
 * @param fees Service fee and VAT settings. They are data too, so they are passed in, not hardcoded.
 */
export function priceBooking(
  seats: PricedSeat[],
  promotions: PromotionRule[],
  coupon: string | null,
  at: Date,
  fees: FeePolicy,
): PriceBreakdown {
  const ordered = [...seats].sort((a, b) => a.rowOrder - b.rowOrder || a.number - b.number);
  const running = promotions.filter((p) => isRunning(p, at));

  // 1. Gross
  const gross = ordered.reduce((sum, seat) => sum + seat.price, 0);

  // 2. Per-seat promotion (early bird): the best one that covers the seat's section
  const seatPromotions = running.filter((p) => p.kind === "SEAT_PERCENT");
  const afterSeatDiscount = ordered.map((seat) => {
    const best = seatPromotions
      .filter((p) => coversSection(p, seat.section))
      .reduce((max, p) => Math.max(max, percentOf(seat.price, p.percentBps)), 0);
    return seat.price - best;
  });
  const subtotal = afterSeatDiscount.reduce((a, b) => a + b, 0);
  const earlyBird = gross - subtotal;

  // 3. Booking discount: only the largest one applies
  const entered = coupon?.trim().toUpperCase() || null;
  const winner = running
    .filter((p) => p.kind === "BOOKING_PERCENT")
    .filter((p) => p.couponCode === null || p.couponCode === entered)
    .filter((p) => ordered.length >= p.minSeats && subtotal >= p.minSubtotal)
    .map((p) => ({ promotion: p, amount: Math.min(percentOf(subtotal, p.percentBps), p.maxDiscount ?? Infinity) }))
    .sort((a, b) => b.amount - a.amount || a.promotion.priority - b.promotion.priority)[0];
  const discount = winner?.amount ?? 0;
  const discounted = subtotal - discount;

  // 4. Service fee, 5. VAT, 6. Payable
  const serviceFee = Math.min(
    Math.max(percentOf(discounted, fees.serviceFeeBps), fees.serviceFeeMin),
    fees.serviceFeeMax,
  );
  const vat = percentOf(discounted + serviceFee, fees.vatBps);
  const payable = roundToWholeBdt(discounted + serviceFee + vat);

  const shares = allocate(discount, afterSeatDiscount);
  return {
    gross,
    earlyBird,
    subtotal,
    discount,
    discountCode: winner?.promotion.code ?? null,
    serviceFee,
    vat,
    payable,
    coupon: explainCoupon(promotions, entered, at, subtotal, ordered.length, winner?.promotion ?? null),
    seats: ordered.map((seat, i) => ({
      id: seat.id,
      price: seat.price,
      netPrice: afterSeatDiscount[i]! - shares[i]!,
    })),
  };
}

function explainCoupon(
  promotions: PromotionRule[],
  entered: string | null,
  at: Date,
  subtotal: number,
  seatCount: number,
  winner: PromotionRule | null,
): CouponResult {
  if (!entered) return "NONE";
  const promotion = promotions.find((p) => p.couponCode === entered);
  if (!promotion) return "UNKNOWN";
  if (!isRunning(promotion, at)) return "EXPIRED";
  if (subtotal < promotion.minSubtotal || seatCount < promotion.minSeats) return "BELOW_MINIMUM";
  return winner === promotion ? "APPLIED" : "OTHER_DISCOUNT_IS_BETTER";
}

export interface RefundTier {
  minHoursBefore: number;
  percentBps: number;
}

/** The refund percentage for a cancellation at `at`. Exactly on the boundary still gets the better tier. */
export function refundPercentBps(tiers: RefundTier[], startsAt: Date, at: Date): number {
  const msBefore = startsAt.getTime() - at.getTime();
  const tier = [...tiers]
    .sort((a, b) => b.minHoursBefore - a.minHoursBefore)
    .find((t) => msBefore >= t.minHoursBefore * 3_600_000);
  return tier?.percentBps ?? 0;
}
