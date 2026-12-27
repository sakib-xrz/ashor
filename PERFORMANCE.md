# Performance

**Data:** one event with 200,000 paid bookings, about 500,000 booked seats and 640,000 seats in total, created by `npm run bulk:create`.
**Machine:** 2 CPU cores, 8 GB memory, PostgreSQL 17 in Docker with default settings.
**Range:** 1 August to 31 December 2026, which covers every booking.

## Result

`npm run perf` runs each report 11 times. Median times:

| Report | Before | After |
| --- | ---: | ---: |
| Revenue per day | 31 ms | 20 ms |
| Seats per section | 41 ms | 26 ms |
| Booking list, first page | 43 ms | 2 ms |
| Booking list, page 5,000 | 35 ms | 2 ms |
| Search by a rare email | 33 ms | 5 ms |
| Search with no match | 29 ms | 1 ms |

The slowest single run after the change took 45 ms. Over HTTP, with sign-in and JSON, every report answered in 51 ms or less. The limit is 300 ms.

Reports were already below the limit before the change, but each one read a whole table with all available parallel workers. A few organizers at once would have multiplied that work.

## The slowest query: seats per section

```sql
SELECT section_id, count(*) FROM booking_seats
WHERE event_id = $1 AND active AND sold_on BETWEEN '2026-08-01' AND '2026-12-31'
GROUP BY section_id;
```

**Before**

```
Finalize GroupAggregate (actual time=51.079..53.434 rows=4 loops=1)
  Group Key: section_id
  Buffers: shared hit=1370 read=6838
  ->  Gather Merge (actual time=51.069..53.423 rows=12 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=1370 read=6838
        ->  Sort (actual time=45.306..45.307 rows=4 loops=3)
              Sort Key: section_id
              Sort Method: quicksort  Memory: 25kB
              Buffers: shared hit=1370 read=6838
              Worker 0:  Sort Method: quicksort  Memory: 25kB
              Worker 1:  Sort Method: quicksort  Memory: 25kB
              ->  Partial HashAggregate (actual time=45.280..45.282 rows=4 loops=3)
                    Group Key: section_id
                    Batches: 1  Memory Usage: 24kB
                    Buffers: shared hit=1356 read=6838
                    Worker 0:  Batches: 1  Memory Usage: 24kB
                    Worker 1:  Batches: 1  Memory Usage: 24kB
                    ->  Parallel Seq Scan on booking_seats (actual time=0.021..27.894 rows=161548 loops=3)
                          Filter: (active AND (sold_on >= '2026-08-01'::date) AND (sold_on <= '2026-12-31'::date) AND (event_id = '01a2b7a9-6a1f-72ef-ae67-c1ba833b4127'::uuid))
                          Rows Removed by Filter: 5027
                          Buffers: shared hit=1356 read=6838
Planning:
  Buffers: shared hit=83
Planning Time: 0.631 ms
Execution Time: 53.507 ms
```

**After**

```
Finalize GroupAggregate (actual time=39.415..39.493 rows=4 loops=1)
  Group Key: section_id
  Buffers: shared hit=462
  ->  Gather Merge (actual time=39.403..39.481 rows=12 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=462
        ->  Sort (actual time=33.482..33.484 rows=4 loops=3)
              Sort Key: section_id
              Sort Method: quicksort  Memory: 25kB
              Buffers: shared hit=462
              Worker 0:  Sort Method: quicksort  Memory: 25kB
              Worker 1:  Sort Method: quicksort  Memory: 25kB
              ->  Partial HashAggregate (actual time=33.454..33.456 rows=4 loops=3)
                    Group Key: section_id
                    Batches: 1  Memory Usage: 24kB
                    Buffers: shared hit=448
                    Worker 0:  Batches: 1  Memory Usage: 24kB
                    Worker 1:  Batches: 1  Memory Usage: 24kB
                    ->  Parallel Index Only Scan using booking_seats_event_sold_on on booking_seats (actual time=0.024..17.128 rows=161548 loops=3)
                          Index Cond: ((event_id = '01a2b7a9-6a1f-72ef-ae67-c1ba833b4127'::uuid) AND (sold_on >= '2026-08-01'::date) AND (sold_on <= '2026-12-31'::date))
                          Heap Fetches: 0
                          Buffers: shared hit=448
Planning:
  Buffers: shared hit=96
Planning Time: 0.431 ms
Execution Time: 39.540 ms
```

**What changed:** the index `booking_seats (event_id, sold_on, section_id) WHERE active` contains every column the query needs, so PostgreSQL never opens the table. It reads 462 pages instead of 8,208. The query still counts every sold seat, so it stays the slowest one. If one event grew to millions of seats, a small table of totals per day and section would be the next step.

## The biggest gain: first page of the booking list

**Before**

```
Limit (actual time=51.947..52.019 rows=21 loops=1)
  Buffers: shared hit=5973
  ->  Gather Merge (actual time=51.945..52.015 rows=21 loops=1)
        Workers Planned: 2
        Workers Launched: 2
        Buffers: shared hit=5973
        ->  Sort (actual time=42.228..42.230 rows=17 loops=3)
              Sort Key: paid_at DESC, id DESC
              Sort Method: top-N heapsort  Memory: 29kB
              Buffers: shared hit=5973
              Worker 0:  Sort Method: top-N heapsort  Memory: 29kB
              Worker 1:  Sort Method: top-N heapsort  Memory: 29kB
              ->  Parallel Seq Scan on bookings (actual time=0.014..24.926 rows=66667 loops=3)
                    Filter: ((paid_at >= '2026-07-31 18:00:00+00'::timestamp with time zone) AND (paid_at < '2026-12-31 18:00:00+00'::timestamp with time zone) AND (event_id = '01a2b7a9-6a1f-72ef-ae67-c1ba833b4127'::uuid))
                    Rows Removed by Filter: 2
                    Buffers: shared hit=5883
Planning:
  Buffers: shared hit=151
Planning Time: 0.794 ms
Execution Time: 52.091 ms
```

**After**

```
Limit (actual time=0.030..0.111 rows=21 loops=1)
  Buffers: shared hit=24
  ->  Index Scan using bookings_event_paid_at on bookings (actual time=0.028..0.109 rows=21 loops=1)
        Index Cond: ((event_id = '01a2b7a9-6a1f-72ef-ae67-c1ba833b4127'::uuid) AND (paid_at >= '2026-07-31 18:00:00+00'::timestamp with time zone) AND (paid_at < '2026-12-31 18:00:00+00'::timestamp with time zone))
        Buffers: shared hit=24
Planning:
  Buffers: shared hit=212
Planning Time: 0.998 ms
Execution Time: 0.155 ms
```

**What changed:**

- The index `bookings (event_id, paid_at DESC, id DESC)` is already in the order of the list. PostgreSQL reads 21 entries and stops, with no sort: 24 pages instead of 5,973.
- The date filter first used `paid_on`, which that index does not contain. It now compares `paid_at` with the first and last instant of the chosen days in the event's time zone, so one index serves both the filter and the order.

## Other changes

- **Email search:** a trigram index (`pg_trgm`) finds any part of an address. Fewer than three letters cannot use it. That case takes up to 31 ms.
- **Revenue:** `bookings (event_id, paid_on) INCLUDE (payable)` answers from the index alone.
- **Deep pages:** the list uses keyset pagination, not `OFFSET`. With `OFFSET 99980`, page 5,000 took 91 ms even with the new indexes, and the planner chose a full table scan. With keyset it takes 2 ms, like page 1.

## Number of queries

The booking list always runs two queries: one for the page and one for all its seats. A test checks that this is the same for 10 and 100 rows.
