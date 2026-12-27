import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { attachSocketServer } from "../src/socket.ts";
import { app, buy, hold, http, newUser, newVenue, type TestUser } from "./helpers.ts";

const range = "from=2026-12-01&to=2027-01-31";
const get = (path: string, user: TestUser) => http.get(path).auth(user.token, { type: "bearer" });

describe("REST", () => {
  test("TC-20: another customer's booking is 404 and a report is 403 for customers", async () => {
    const venue = await newVenue();
    const { bookingId } = await buy(venue, ["C-1", "C-2"]);
    const other = await newUser();
    expect((await get(`/bookings/${bookingId}`, other)).status).toBe(404);
    expect((await http.post(`/bookings/${bookingId}/cancel`).auth(other.token, { type: "bearer" }).send({ seatIds: [venue.seat["C-1"]] })).status).toBe(404);
    for (const report of ["revenue", "sections", "bookings"]) {
      expect((await get(`/organizer/events/${venue.eventId}/reports/${report}?${range}`, other)).status).toBe(403);
    }
  });

  test("an organizer cannot see another organizer's event", async () => {
    const [mine, theirs] = [await newVenue(), await newVenue()];
    expect((await get(`/organizer/events/${theirs.eventId}/reports/revenue?${range}`, mine.organizer)).status).toBe(404);
    expect((await get(`/events/${theirs.eventId}/seats`, mine.organizer)).status).toBe(404);
    expect((await get(`/organizer/events/${mine.eventId}/reports/revenue?${range}`, mine.organizer)).status).toBe(200);
  });

  test("everything else needs a session", async () => {
    expect((await http.get("/bookings")).status).toBe(401);
    expect((await http.get("/organizer/events").set("Authorization", "Bearer nonsense")).status).toBe(401);
  });

  test("sign-up, cookies, refresh rotation and sign-out", async () => {
    const credentials = { email: `New.${Date.now()}@Test.dev`, password: "long enough" };
    const created = await http.post("/auth/register").send({ ...credentials, name: "New", role: "ORGANIZER" });
    expect(created.body.user.role).toBe("CUSTOMER");
    expect(created.get("Set-Cookie")!.every((c) => c.includes("HttpOnly") && c.includes("SameSite=Lax"))).toBe(true);
    const cookies = (r: { get(name: "Set-Cookie"): string[] | undefined }) => r.get("Set-Cookie")!.map((c) => c.split(";")[0]!).join("; ");
    expect((await http.get("/auth/me").set("Cookie", cookies(created))).body.user.email).toBe(credentials.email.toLowerCase());
    const refreshed = await http.post("/auth/refresh").set("Cookie", cookies(created));
    expect(refreshed.status).toBe(200);
    await http.post("/auth/logout").set("Cookie", cookies(refreshed));
    expect((await http.post("/auth/refresh").set("Cookie", cookies(refreshed))).status).toBe(401);
    expect((await http.post("/auth/login").send({ ...credentials, password: "wrong" })).status).toBe(401);
  });

  test("a request from another site is refused", async () => {
    expect((await http.post("/auth/login").set("Origin", "https://evil.example").send({ email: "a@b.co", password: "x" })).status).toBe(403);
  });
});

describe("WebSocket", () => {
  let server: Server;
  let sockets: ReturnType<typeof attachSocketServer>;
  let url: string;
  beforeAll(async () => {
    server = createServer(app);
    sockets = attachSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `ws://localhost:${(server.address() as AddressInfo).port}/ws`;
  });
  afterAll(async () => {
    await sockets.close();
    server.close();
  });

  const connect = (eventId: string, token?: string) =>
    new WebSocket(`${url}?eventId=${eventId}`, token ? { headers: { cookie: `access_token=${token}` } } : {});
  const refusal = (socket: WebSocket) =>
    new Promise<number>((resolve) => {
      socket.on("error", () => {});
      socket.on("unexpected-response", (_req, res) => resolve(res.statusCode!));
    });

  test("permissions are checked on connect", async () => {
    const [mine, theirs] = [await newVenue(), await newVenue()];
    expect(await refusal(connect(mine.eventId))).toBe(401);
    expect(await refusal(connect(theirs.eventId, mine.organizer.token))).toBe(404);
  });

  test("TC-21: every open map hears about a hold within a second, and a gap is visible", async () => {
    const venue = await newVenue();
    const viewer = await newUser();
    const before = (await get(`/events/${venue.eventId}/seats`, viewer)).body.version;
    const socket = connect(venue.eventId, viewer.token);
    await new Promise((resolve) => socket.on("open", resolve));
    const messages: { type: string; version: number; changes: { id: string; status: string }[] }[] = [];
    socket.on("message", (data) => messages.push(JSON.parse(data.toString())));

    const startedAt = Date.now();
    await hold(venue, await newUser(), ["C-1", "C-2"]);
    while (!messages.some((m) => m.type === "seats") && Date.now() - startedAt < 1_000) await new Promise((r) => setTimeout(r, 5));
    const update = messages.find((m) => m.type === "seats")!;
    expect(update.version).toBe(before + 1);
    expect(update.changes.map((c) => c.status)).toEqual(["HELD", "HELD"]);
    socket.close();

    // Offline now. Two more changes happen; the next version differs by more than one.
    await hold(venue, await newUser(), ["D-1", "D-2"]);
    await hold(venue, await newUser(), ["E-1", "E-2"]);
    const map = (await get(`/events/${venue.eventId}/seats`, viewer)).body;
    expect(map.version).toBe(before + 3);
    const held = map.sections.flatMap((s: { rows: { seats: { label: string; status: string }[] }[] }) => s.rows.flatMap((r) => r.seats)).filter((s: { status: string }) => s.status === "HELD");
    expect(held.map((s: { label: string }) => s.label)).toEqual(["C-1", "C-2", "D-1", "D-2", "E-1", "E-2"]);
  });
});
