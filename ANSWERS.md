# Answers

Every value below is printed by `npm run answers` in `apps/api` ([source](apps/api/src/scripts/answers.ts)). It loads a fresh venue, creates the Appendix B bookings with the real engine, and removes them again.

## Q1. Payable of each booking

| Booking | Gross | Early bird | Subtotal | Discount | Fee | VAT | Payable (BDT) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B1 | 7,000.00 | 0.00 | 7,000.00 | 0.00 | 150.00 | 357.50 | **7,508** |
| B2 | 9,000.00 | 1,080.00 | 7,920.00 | 633.60 (group) | 150.00 | 371.82 | **7,808** |
| B3 | 3,825.00 | 459.00 | 3,366.00 | 0.00 | 84.15 | 172.51 | **3,623** |
| B4 | 3,825.00 | 0.00 | 3,825.00 | 0.00 | 95.63 | 196.03 | **4,117** |
| B5 | 8,025.00 | 0.00 | 8,025.00 | 642.00 (group) | 150.00 | 376.65 | **7,910** |
| B6 | 21,000.00 | 0.00 | 21,000.00 | 1,680.00 (group) | 150.00 | 973.50 | **20,444** |
| **Total** | | | | | | | **51,410** |

B2 entered STAGE15, but the coupon is capped at 600.00 and the group discount is 633.60, so the group discount wins.

## Q2. Revenue per business day in Asia/Dhaka

| Day | Bookings | Revenue (BDT) |
| --- | --- | ---: |
| 30 December 2026 | B1 | 7,508 |
| 31 December 2026 | B2, B3 | 11,431 |
| 1 January 2027 | B4 | 4,117 |
| 10 January 2027 | B5, B6 | 28,354 |

Grouping by UTC date would put **B2, B4 and B5** on the day before:

| Booking | UTC date | Dhaka date |
| --- | --- | --- |
| B2 | 30 December | 31 December, 00:15 |
| B4 | 31 December | 1 January, 00:00 |
| B5 | 9 January | 10 January, 00:00 |

## Q3. B5 step by step

Seats D-5, D-6, D-7 (GOLD) and H-8 (SILVER), held at 10 January 2027, 00:00:00 in Dhaka.

1. Gross: 3 × 2,250 + 1,275 = 8,025.00
2. Early bird ended on 1 January, so the subtotal is 8,025.00.
3. Group discount: 8% of 8,025.00 = 642.00 exactly. After discount: 7,383.00
4. Service fee: 2.5% of 7,383.00 = 184.575, which rounds half-up to 184.58, then the 150.00 maximum applies: 150.00
5. VAT: 5% of 7,533.00 = 376.65 exactly
6. 7,383.00 + 150.00 + 376.65 = 7,909.65, which rounds to **7,910**

**Why no STAGE15:** the coupon is valid only *before* 10 January 2027, 00:00 in Dhaka. The hold was made exactly at that moment, one second too late. The subtotal of 8,025 was high enough. In time, the coupon would have given 600.00 (the cap), and the group discount of 642.00 would still have won.

## Q4. B2 cancels C-3 and C-4

`2027-01-12T13:00:01Z` is 19:00:01 in Dhaka, which is 71 hours 59 minutes 59 seconds before the event. That is one second less than 72 hours, so the **50%** tier applies.

Each seat has a net price of 1,821.60, so each refund is 910.80. **Total refund: 1,821.60 BDT.**

## Q5. Occupancy after Q4

| Section | Sold | Seats | Occupancy |
| --- | ---: | ---: | ---: |
| VIP | 8 | 20 | **40.00%** |
| GOLD | 5 | 48 | **10.42%** |
| SILVER | 7 | 90 | **7.78%** |

## Q6. Fewest seats sold before no single seat can be booked

**4 seats**, for example C-1, C-4, C-7 and C-10. That leaves four pairs: 2-3, 5-6, 8-9 and 11-12.

**Why these pairs are stuck:** buying one seat of a pair leaves the other one alone.

**Why fewer is impossible:**

- A free group of three or more seats always allows a sale: take a seat at its end, and at least two stay together. So every free group must be smaller than three.
- A free group of one cannot appear. The rule forbids creating it, and the row starts empty.
- So every free group has exactly 2 seats. With *s* seats sold there are at most *s* + 1 groups, which is at most 2(*s* + 1) free seats.
- All 12 seats are sold or free: 12 ≤ *s* + 2(*s* + 1) = 3*s* + 2, so *s* ≥ 10/3, which means at least 4.

The script also checks this by going through all 615 arrangements that single sales can reach.

## Q7. Signature of the second example

```
122db64ebf4ce33508c07469890222bfa31bc97269f8592d17cc77e9f5589b88
```

The same function returns the published signature for the first example, and a test checks that.
