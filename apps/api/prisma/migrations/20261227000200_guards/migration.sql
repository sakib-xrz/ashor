-- Rules the Prisma schema language cannot express.

-- 1. A seat has at most one active owner. This makes a double sale impossible,
--    whatever the application code does.
CREATE UNIQUE INDEX booking_seats_one_active_owner ON booking_seats (seat_id) WHERE active;

-- 2. The worker looks for holds to expire.
CREATE INDEX bookings_live_holds ON bookings (hold_expires_at) WHERE status = 'HELD';

-- 3. The relay looks for jobs not queued yet.
CREATE INDEX outbox_jobs_pending ON outbox_jobs (id) WHERE processed_at IS NULL;

-- 4. Money and limits stay sane.
ALTER TABLE sections ADD CONSTRAINT sections_price_positive CHECK (price > 0 AND capacity >= 0);
ALTER TABLE events ADD CONSTRAINT events_limits_positive
  CHECK (max_seats_per_booking > 0 AND hold_seconds > 0 AND service_fee_min <= service_fee_max);
ALTER TABLE promotions ADD CONSTRAINT promotions_percent CHECK (percent_bps BETWEEN 0 AND 10000);
ALTER TABLE bookings ADD CONSTRAINT bookings_amounts CHECK (
  subtotal = gross - early_bird AND discount BETWEEN 0 AND subtotal AND payable >= 0 AND payable % 100 = 0
);
ALTER TABLE bookings ADD CONSTRAINT bookings_paid_has_date
  CHECK (status NOT IN ('PAID', 'CANCELLED') OR (paid_at IS NOT NULL AND paid_on IS NOT NULL));
ALTER TABLE refunds ADD CONSTRAINT refunds_amount CHECK (amount >= 0);

-- 5. One full refund per payment, however many times a webhook is delivered.
CREATE UNIQUE INDEX refunds_one_per_payment ON refunds (payment_id) WHERE payment_id IS NOT NULL;

-- 6. Booking state machine. An illegal transition fails in the database.
CREATE FUNCTION check_booking_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF (OLD.status, NEW.status) IN (
    ('HELD', 'PAID'), ('HELD', 'EXPIRED'), ('HELD', 'RELEASED'),
    ('EXPIRED', 'PAID'), ('EXPIRED', 'REFUND_DUE'),
    ('RELEASED', 'REFUND_DUE'),
    ('PAID', 'CANCELLED')
  ) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'illegal booking transition % -> %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER bookings_transition BEFORE UPDATE OF status ON bookings
  FOR EACH ROW EXECUTE FUNCTION check_booking_transition();

-- 7. Webhook deliveries are an audit trail: insert only.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER webhook_deliveries_append_only BEFORE UPDATE OR DELETE ON webhook_deliveries
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
