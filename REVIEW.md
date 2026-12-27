# Review of Appendix D

**Do not merge.** Anyone can take over holds for other users, change the database through the report, and sell a seat twice. Most serious problems first. Lines count from the first `@api_view` as line 1, blank lines included.

| # | Line | Function | Problem |
| --- | --- | --- | --- |
| 1 | 31-32 | `sales_report` | SQL injection |
| 2 | 27-28 | `sales_report` | No sign-in or permission check |
| 3 | 3 | `create_hold` | The caller chooses who they are |
| 4 | 6-8 | `create_hold` | Two customers can hold the same seat |
| 5 | 21 | `payment_webhook` | A late "failed" event undoes a payment |
| 6 | 20-22 | `payment_webhook` | The amount is never checked |
| 7 | 21 | `payment_webhook` | Pays an expired hold whose seats are sold |
| 8 | 5-10 | `create_hold` | Holds some of the seats and then fails |
| 9 | 18 | `payment_webhook` | The signature is checked over the wrong bytes |
| 10 | 18-19 | `payment_webhook` | Old webhooks can be replayed |
| 11 | 22-23 | `payment_webhook` | Tickets sent twice, or never |
| 12 | 19, 24 | `payment_webhook` | Rejected webhooks answer "ok" |
| 13 | 4 | `create_hold` | Seats are not checked against the event or the rules |
| 14 | 32 | `sales_report` | Sales land on the wrong day |
| 15 | 35-37 | `sales_report` | Queries grow with the number of bookings |
| 16 | 11-12 | `create_hold` | Money in `float`, and the wrong price |

## 1. SQL injection (lines 31-32)

`day` comes from the URL and goes straight into the SQL text.
**Example:** `?date=2027-01-01' OR '1'='1` returns the bookings of every event. With a stacked statement an attacker may change data.
**Fix:** pass values as parameters: `cur.execute("... WHERE event_id = %s AND ...", [event_id, day])`, and parse the date first.

## 2. The report is open to everyone (lines 27-28)

**Example:** a visitor calls the URL with event 1, 2, 3... and collects customer emails and sales figures.
**Fix:** require sign-in and the organizer role, and load the event with `organizer=request.user`, answering 404 otherwise.

## 3. The caller chooses who they are (line 3)

The user comes from the request body.
**Example:** Karim sends `user_id` of Rahim, and the hold is Rahim's. A script can also block the whole hall in other people's names.
**Fix:** use `request.user` and require authentication.

## 4. Two customers can hold the same seat (lines 6-8)

The code checks first and inserts later, with nothing in between to stop a second request.
**Example:** A and B both ask for C-1. Both see no hold, both insert, and both can pay.
**Fix:** do it in one transaction that locks the rows of the hall with `select_for_update()` in a fixed order, and add a unique constraint so the database refuses a second active owner.

## 5. A late "failed" event undoes a payment (line 21)

Webhooks can arrive in the wrong order.
**Example:** `payment.succeeded` makes the booking PAID. A delayed `payment.failed` for the same payment then makes it FAILED. The customer paid and has no booking.
**Fix:** lock the booking, allow only legal transitions, and ignore a failure after a success.

## 6. The amount is never checked (lines 20-22)

**Example:** 7,220 BDT is payable, the gateway reports 72, and the booking becomes PAID.
**Fix:** compare `body["amount"]` with the payable. If they differ, do not confirm, and show the reason to the organizer.

## 7. Pays an expired hold whose seats are sold (line 21)

The status is set without looking at the hold or the seats.
**Example:** A's hold ends, B buys the seats, then A's payment arrives. Now both bookings are PAID for the same seats.
**Fix:** in the same transaction, check that the seats are still free. If not, mark the payment for refund.

## 8. Holds some of the seats and then fails (lines 5-10)

Each seat is inserted and announced on its own.
**Example:** the customer asks for C-1, C-2, C-3, and C-3 is taken. The answer is an error, but C-1 and C-2 stay blocked for 8 minutes, and every open map already shows them as held.
**Fix:** check all seats first, insert them in one transaction, and broadcast only after commit with `transaction.on_commit`.

## 9. The signature is checked over the wrong bytes (line 18)

The body is parsed and written again before hashing.
**Example:** the gateway sends `{"amount":7220}`. `json.dumps` produces `{"amount": 7220}` with a space, so a genuine webhook is rejected and the customer's payment is never confirmed.
**Fix:** compute the HMAC over `request.body`, before parsing.

## 10. Old webhooks can be replayed (lines 18-19)

The timestamp is neither signed nor checked, and `==` leaks timing information.
**Example:** someone who captured one valid request can send it again months later, and it is accepted.
**Fix:** sign `{timestamp}.{raw body}`, reject timestamps more than 5 minutes away, and compare with `hmac.compare_digest`.

## 11. Tickets sent twice, or never (lines 22-23)

**Example:** the gateway delivers the same event three times, and the customer gets three ticket emails. Or the server stops between `save()` and the email: the booking is PAID, but no ticket ever comes. A slow mail server also makes the gateway time out and retry.
**Fix:** store a job in the same transaction as the payment, send from a background worker, and make the job safe to repeat with a unique key per ticket.

## 12. Rejected webhooks answer "ok" (lines 19 and 24)

A wrong signature skips the `if` and still returns 200.
**Example:** after a secret is changed on one side only, every payment is dropped, and the gateway never retries because it was told "ok".
**Fix:** return 401 for a bad signature, and log it.

## 13. Seats are not checked against the event or the rules (line 4)

**Example:** a request to event 1 with seats of event 2 holds them. Unknown ids are ignored, so asking for `[C-1, 99999]` holds one seat and reports success. Fifty seats in one request also work.
**Fix:** filter by `event_id`, require that every id was found, and apply the six-seat and lonely-seat rules.

## 14. Sales land on the wrong day (line 32)

`created_at::date` uses the time zone of the database session, usually UTC, and the time of creation instead of payment.
**Example:** a sale at 00:15 on 31 December in Dhaka is reported on 30 December. Unpaid and failed bookings are listed as sales too.
**Fix:** filter on `paid_at` between the first and last instant of the day in Asia/Dhaka, and on the PAID status. A range on the plain column can also use an index, which `::date` prevents.

## 15. Queries grow with the number of bookings (lines 35-37)

**Example:** 5,000 bookings with 3 seats mean 1 query for the ids, 1 for the bookings, 5,000 for users and 5,000 for seats, all in one response without pages. If `label` reads the row or section, there are more.
**Fix:** `select_related("user")`, `prefetch_related("seats")`, and pagination.

## 16. Money in `float`, and the wrong price (lines 11-12)

**Example:** `round(2.675, 2)` gives 2.67, not 2.68, because the number is stored as 2.67499... The total also leaves out the discounts and the service fee, so the customer sees one price and pays another.
**Fix:** use integer poisha and one shared pricing function, and store the price with the hold.

## Smaller problems

- **Lines 6 and 9:** `datetime.now()` has no time zone. With `USE_TZ` on, Django warns and uses the server's local setting. Use `timezone.now()`.
- **Line 7:** "Seat taken" is returned with status 200, so clients treat it as success. Use 409 and name the seats.
- **Line 1:** without an idempotency key, a double click makes a second request that fails on the customer's own hold.
