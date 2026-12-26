/** Loads any venue file: npm run venue:load -- venues/chattogram-jazz-night.json [organizer email] */
import { readFileSync } from "node:fs";
import { db } from "../lib/db.ts";
import { redis } from "../lib/redis.ts";
import { createVenue } from "../modules/venues/venues.service.ts";
import { venueFile } from "../modules/venues/venues.validation.ts";
import { DEMO_USERS, ensureUser } from "./seed-data.ts";

const [path, email = DEMO_USERS.organizer.email] = process.argv.slice(2);
if (!path) {
  console.error("Usage: npm run venue:load -- <file.json> [organizer email]");
  process.exit(1);
}
const venue = venueFile.parse(JSON.parse(readFileSync(path, "utf8")));
const organizer = await ensureUser({ ...DEMO_USERS.organizer, email });
const { id, created } = await createVenue(venue, organizer.id);
console.log(created ? `Loaded "${venue.name}" (${id}).` : `"${venue.slug}" already exists (${id}).`);
await db.$disconnect();
redis.disconnect();
