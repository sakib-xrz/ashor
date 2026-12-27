import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  const login = await page.request.post("/api/auth/login", {
    data: { email: "organizer@example.com", password: "password123" },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/organizer");
});

test("Status leaves page scrolling enabled and filters bookings", async ({ page }) => {
  await page.locator("#status").click();
  const paid = page.getByRole("menuitemradio", { name: "Paid" });
  await expect(paid).toBeVisible();
  await expect(page.locator("body")).not.toHaveCSS("overflow-y", "hidden");
  const response = page.waitForResponse((r) => r.url().includes("/reports/bookings?") && r.url().includes("status=PAID"));
  await paid.click();
  expect((await response).ok()).toBe(true);
  await expect(page.locator("#status")).toHaveText("Paid");
});

test("report dates support a draft, a cross-month range and one day on mobile", async ({ page }) => {
  const trigger = page.locator("#report-dates");
  const calendar = page.getByRole("dialog", { name: "Choose report dates" });
  const day = (key: string) => calendar.locator(`td[data-day="${key}"] button`);
  await trigger.click();
  await expect(calendar.getByRole("grid")).toHaveCount(2);
  const cells = calendar.locator("td[data-day]:has(button)");
  const first = (await cells.first().getAttribute("data-day"))!;
  const last = (await cells.last().getAttribute("data-day"))!;
  const previous = await trigger.innerText();
  await day(first).click();
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveText(previous);
  await trigger.click();
  await day(first).click();
  const revenue = page.waitForResponse((r) => r.url().includes(`/reports/revenue?from=${first}&to=${last}`));
  await day(last).click();
  expect((await revenue).ok()).toBe(true);
  await expect(calendar).toBeHidden();

  await page.setViewportSize({ width: 360, height: 740 });
  await trigger.click();
  await expect(calendar.getByRole("grid")).toHaveCount(1);
  expect(await calendar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await day(first).click();
  const single = page.waitForResponse((r) => r.url().includes(`/reports/revenue?from=${first}&to=${first}`));
  await day(first).click();
  expect((await single).ok()).toBe(true);
});

test("hover affects available seat buttons but leaves the Free legend unchanged", async ({ page }) => {
  await page.getByRole("link", { name: "Watch the seat map" }).click();
  const legend = page.getByRole("list", { name: "What the seats mean" }).locator('[data-state="FREE"]');
  await expect(legend).toBeVisible();
  const initial = await legend.evaluate((el) => getComputedStyle(el).backgroundColor);
  await legend.hover();
  await expect(legend).toHaveCSS("background-color", initial);
  const seat = page.locator('button.seat[data-state="FREE"]').first();
  const color = await seat.evaluate((el) => getComputedStyle(el).backgroundColor);
  await seat.hover();
  await expect(seat).not.toHaveCSS("background-color", color);
});
