-- Indexes for the organizer reports. PERFORMANCE.md has the plans before and after.

-- Booking list: newest first, and keyset pages that continue from (paid_at, id).
CREATE INDEX bookings_event_paid_at ON bookings (event_id, paid_at DESC, id DESC) WHERE paid_at IS NOT NULL;

-- Search by any part of an email.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX bookings_email_trgm ON bookings USING gin (customer_email gin_trgm_ops);

-- Revenue per day and seats per section are answered from the index alone.
CREATE INDEX bookings_event_paid_on ON bookings (event_id, paid_on) INCLUDE (payable) WHERE paid_on IS NOT NULL;
CREATE INDEX booking_seats_event_sold_on ON booking_seats (event_id, sold_on, section_id) WHERE active;
CREATE INDEX refunds_event_day ON refunds (event_id, refund_on) INCLUDE (reason, amount);

-- Payments that need an organizer.
CREATE INDEX payments_problems ON payments (settled_at DESC) WHERE status IN ('AMOUNT_MISMATCH', 'REFUND_DUE');
