import { expect, test, type Browser, type Page } from "@playwright/test";

/** Every test signs up its own customers and picks free seats, so it can run again on the same data. */
async function customer(browser: Browser, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  const created = await page.request.post("/api/auth/register", { data: { email, name: "E2E", password: "password123" } });
  expect(created.status()).toBe(201);
  return page;
}

async function openMap(page: Page): Promise<string> {
  await page.goto("/");
  await page.getByRole("link", { name: "Choose seats for Dhaka Winter Concert" }).click();
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  return page.url().split("/").pop()!;
}

/** Holds seats through the API, as another customer would. */
async function holdElsewhere(page: Page, eventId: string, labels: string[]): Promise<string> {
  const map = await (await page.request.get(`/api/events/${eventId}/seats`)).json();
  const seats = map.sections.flatMap((s: { rows: { seats: { id: string; label: string }[] }[] }) => s.rows.flatMap((r) => r.seats));
  const response = await page.request.post("/api/holds", {
    headers: { "Idempotency-Key": crypto.randomUUID() },
    data: { eventId, seatIds: labels.map((l) => seats.find((s: { label: string }) => s.label === l).id) },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}
const release = (page: Page, id: string) => page.request.post(`/api/bookings/${id}/release`);
const seat = (page: Page, label: string) => page.getByRole("button", { name: new RegExp(`^${label},`) });

test("buy, get tickets, cancel one seat", async ({ browser }) => {
  const page = await customer(browser);
  await openMap(page);
  await page.getByText("SILVER").first().click();
  await page.getByRole("button", { name: "Pick the best 2" }).click();
  await page.getByRole("button", { name: "Hold 2 seats" }).click();
  await expect(page.getByRole("timer")).toHaveText(/^[78]:\d\d$/);
  const before = await page.getByRole("timer").textContent();
  await page.waitForTimeout(2_500);
  await page.reload();
  await expect(page.getByRole("timer")).not.toHaveText(before!); // The countdown survives a refresh.
  await page.getByLabel("Coupon").fill("stage15");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Your seats cost less than this coupon needs.")).toBeVisible();
  await page.getByRole("button", { name: "Go to payment" }).click();
  await page.getByRole("button", { name: "Fail" }).click();
  await expect(page.getByRole("heading", { name: "The payment failed" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Try again" }).click();
  await page.getByRole("button", { name: "Go to payment" }).click();
  await page.getByRole("button", { name: "webhook twice" }).click();
  await expect(page.getByRole("heading", { name: "Your seats are booked" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^([0-9A-F]{4} ){3}[0-9A-F]{4}$/)).toHaveCount(2, { timeout: 15_000 });
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: /^Cancel 2 seats, get/ }).click();
  await page.getByRole("button", { name: "Cancel 2 seats", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Booking cancelled" })).toBeVisible();
});

test("TC-21: an offline browser is correct again after reconnecting, without a reload", async ({ browser }) => {
  const [watching, offline, buyer] = [await customer(browser), await customer(browser), await customer(browser)];
  const eventId = await openMap(watching);
  await openMap(offline);
  await offline.evaluate(() => Object.assign(window, { notReloaded: true }));
  test.setTimeout(90_000);
  await offline.context().setOffline(true);
  const offlineAt = Date.now();
  await expect(offline.getByText("Reconnecting")).toBeVisible({ timeout: 20_000 });

  const startedAt = Date.now();
  const booking = await holdElsewhere(buyer, eventId, ["M-1", "M-2"]);
  await expect(seat(watching, "M-1")).toHaveAttribute("data-state", "HELD", { timeout: 1_000 });
  console.log(`the other browser showed the change after ${Date.now() - startedAt} ms, request included`);
  await expect(seat(offline, "M-1")).toHaveAttribute("data-state", "FREE");

  // TC-21 requires a full 30 seconds offline, including missed heartbeats.
  await offline.waitForTimeout(Math.max(0, 30_000 - (Date.now() - offlineAt)));
  await offline.context().setOffline(false);
  await expect(seat(offline, "M-1")).toHaveAttribute("data-state", "HELD", { timeout: 15_000 });
  await expect(offline.getByText("Live", { exact: true })).toBeVisible();
  expect(await offline.evaluate(() => "notReloaded" in window)).toBe(true);
  await release(buyer, booking);
  await expect(seat(watching, "M-1")).toHaveAttribute("data-state", "FREE", { timeout: 1_000 });
});

test("a chosen seat taken by someone else is named and the rest stays", async ({ browser }) => {
  const [page, buyer] = [await customer(browser), await customer(browser)];
  const eventId = await openMap(page);
  for (const label of ["L-1", "L-2", "L-3"]) await seat(page, label).click();
  const booking = await holdElsewhere(buyer, eventId, ["L-1"]);
  await expect(page.getByText("L-1 was just taken by someone else.")).toBeVisible();
  await expect(page.getByText("Your other 2 seats are still selected.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Hold 2 seats" })).toBeEnabled();
  await release(buyer, booking);
});

test("the map works with the keyboard only, and names the lonely seat", async ({ browser }) => {
  const page = await customer(browser);
  await openMap(page);
  await seat(page, "K-2").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(seat(page, "K-3")).toBeFocused();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Hold 2 seats" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").getByText("This would leave K-1 alone.")).toBeVisible();
  await expect(seat(page, "K-1")).toHaveAttribute("data-alone", "true");
});

test("nothing scrolls sideways at 360 px", async ({ browser }) => {
  const page = await customer(browser, { width: 360, height: 740 });
  await openMap(page);
  for (const path of ["/", "/bookings", page.url()]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(360);
  }
  await page.request.post("/api/auth/login", { data: { email: "organizer@example.com", password: "password123" } });
  await page.goto("/organizer");
  await expect(page.getByRole("heading", { name: "Revenue by day" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => document.documentElement.scrollWidth), "/organizer").toBe(360);
});

test("released seats stay released when a pending payment succeeds", async ({ browser }) => {
  const page = await customer(browser);
  const eventId = await openMap(page);
  const id = await holdElsewhere(page, eventId, ["M-1", "M-2"]);
  const payment = await page.request.post(`/api/bookings/${id}/payments`);
  expect(payment.status()).toBe(201);
  const { ref } = await payment.json();
  expect((await release(page, id)).ok()).toBe(true);
  await page.goto(`/bookings/${id}`);
  await expect(page.getByText(/Your payment is still pending/)).toBeVisible();
  const result = await page.request.post(`/api/gateway/payments/${ref}`, { data: { action: "succeed_twice" } });
  expect(result.status()).toBe(202);
  await expect(page.getByRole("heading", { name: "Full refund due" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/you were not charged/)).toHaveCount(0);
});
