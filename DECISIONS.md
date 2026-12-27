# Decisions

## Checkpoints

### C1. Two valid holds around E-3

Two customers could request E-1, E-2 and E-4, E-5 at the same time. Both requests look valid individually, but accepting both would leave E-3 alone. I lock the entire seat row using PostgreSQL's `FOR UPDATE` before checking availability. The second request waits for the first transaction to finish and then checks the updated row. TC-06 verifies that one request succeeds with 201 and the other receives 422.

### C2. Why money in `float` is risky, and the TC-11 rounding by hand

Floating-point numbers cannot represent every decimal value exactly, which can introduce rounding errors in financial calculations. I store money in integer poisha and use basis points for percentages. In TC-11, the subtotal is 448,800 poisha, which is below the coupon minimum, so the 8% group discount leaves 412,896 poisha. The 2.5% service fee is 10,322.4 poisha, rounded to 10,322. The 5% VAT on 423,218 is 21,160.9, rounded to 21,161 poisha. The final amount is 444,379 poisha, rounded to **BDT 4,444**.

### C3. The server crashes after committing the payment

I save the payment result, webhook delivery and ticket-generation job in the same database transaction. If the server crashes immediately after committing, the job remains in the outbox table. Once the worker is running again, it picks up the pending job and queues it. A repeated webhook is recognised as a duplicate, and a unique constraint prevents multiple tickets from being issued for the same booking seat.

### C4. Why page 5,000 can be slow even with an index

With offset pagination, PostgreSQL still has to work through the preceding rows before returning the requested page. For page 5,000 with 20 bookings per page, that means skipping 99,980 rows. I used cursor-based pagination with `paid_at` and `id` so the next query can continue from the last booking. In the benchmark, the deep-page query took 91 ms with offset pagination and 2 ms with cursor pagination. The trade-off is that jumping directly to an arbitrary page becomes less convenient.

## Decision points

### D1. What makes a double sale impossible

The database enforces seat ownership through a partial unique index on `seat_id` where `active` is true. This allows a seat to have historical bookings while keeping only one active owner. I also lock the affected seat rows in a consistent order before changing ownership. Even if two requests arrive simultaneously, PostgreSQL prevents them from creating conflicting active bookings.

### D2. The last two seats and a customer who wants one

Strictly enforcing the lonely-seat rule could make the last two available seats impossible to sell individually. I allow an exception when there is no other valid way to satisfy the customer's requested seat count within the same section. If another suitable selection exists, the normal rule still applies. This keeps better seating arrangements available while giving the organizer a chance to sell the remaining seats.

### D3. The payment succeeds one minute after the hold expired

When a late payment arrives, I check the original seats again while holding the relevant database locks. If all seats are still available, the customer gets the booking and tickets. If even one seat has been taken by someone else, the entire payment is marked for a full refund. The existing owner's booking remains untouched, and any remaining free seats stay available. The customer sees the refund amount and the organizer can review the issue.

### D4. Booking states and transitions

Every booking starts in `HELD` and can move to `PAID`, `EXPIRED` or `RELEASED`. An expired booking can become `PAID` if a late payment arrives and all seats remain available, or `REFUND_DUE` if any seat has been taken. The database also allows a released booking to move to `REFUND_DUE` when a payment arrives afterwards. A paid booking becomes `CANCELLED` once all its seats have been cancelled, while partial cancellations keep it paid. A PostgreSQL trigger rejects invalid state transitions.

### D5. The seat map design

I kept the stage at the top and displayed seats in rows so customers can understand their position before booking. The first mobile layout put the seat legend and live status above the map. I moved the legend below the seats on small screens to show more rows immediately while keeping the connection status visible. On mobile, the map scrolls horizontally while row labels remain visible and the booking summary stays at the bottom. Customers can also navigate with the keyboard or use the best-seat suggestion, which considers distance from the stage, proximity to the centre and whether the selection leaves a single seat behind. The server validates the final selection before creating a hold.

![Seat map on a phone](docs/seat-map-mobile.png)
![Seat map on a desktop](docs/seat-map-desktop.png)

### D6. A browser misses 20 messages

Every seat update carries an increasing version number. If a browser has version 100 and receives version 121, it knows that 20 updates are missing. The browser fetches a fresh seat map instead of applying an incomplete update. The server also sends a heartbeat every five seconds, which helps detect missed messages even when no further seats change. Reconnecting triggers another refresh so the customer can continue without manually reloading the page.

### D7. 20,000 people open one seat map in the same minute

Opening the same event 20,000 times in one minute would generate roughly 333 initial map requests per second on average, with potentially much higher peaks. I would cache the static venue layout and maintain a versioned snapshot of seat availability so every visitor does not trigger a full database read. I would distribute WebSocket connections across multiple servers and use Redis Pub/Sub to broadcast updates. The current implementation increments a shared event version on every seat change, which could become a bottleneck under heavy booking traffic. I would load-test that path and consider separate versions per section if contention becomes significant. PostgreSQL would remain responsible for validating holds and enforcing seat ownership.
