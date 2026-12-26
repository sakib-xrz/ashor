import { readFileSync } from "node:fs";
import { db } from "../lib/db.ts";
import { redis } from "../lib/redis.ts";
import { createVenue } from "../modules/venues/venues.service.ts";
import { venueFile } from "../modules/venues/venues.validation.ts";
import { createSeedBookings, DEMO_PASSWORD, DEMO_USERS, ensureUser } from "./seed-data.ts";

const venue = venueFile.parse(JSON.parse(readFileSync("venues/dhaka-winter-concert.json", "utf8")));
const organizer = await ensureUser(DEMO_USERS.organizer);
const customer = await ensureUser(DEMO_USERS.customer);
const event = await createVenue(venue, organizer.id);
if (event.created) await createSeedBookings(event.id, customer.id);

console.log(event.created ? `Seeded "${venue.name}" with six paid bookings.` : "Seed data is already there.");
console.log(`Sign in with ${customer.email} or ${organizer.email}, password "${DEMO_PASSWORD}".`);
await db.$disconnect();
redis.disconnect();
