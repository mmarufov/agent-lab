import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { defaultScenario } from "../../src/verification/types";

test("exports the exact scenario, creates a trial, and connects ticket rows to real events", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page
    .getByRole("link", { name: "Scenario builder", exact: true })
    .click();
  const name = "Browser regression " + Date.now();
  await page.getByLabel("Scenario name", { exact: true }).fill(name);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("lost-confirmation.json");
  expect(JSON.parse(await readFile((await file.path())!, "utf8"))).toEqual({
    ...defaultScenario(),
    name,
  });
  await page.getByRole("button", { name: "Run scenario", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("2 tickets stored", { exact: true })).toBeVisible(
    { timeout: 45_000 },
  );
  await expect(
    page.getByRole("button", { name: /Inspect commit for ticket/ }),
  ).toHaveCount(2);
  const commits = page.getByRole("button", {
    name: /Inspect commit for ticket/,
  });
  const id = (await commits.last().getAttribute("aria-label"))!
    .split(" ")
    .pop()!;
  await commits.last().click();
  await expect(page.locator(".vf-event-body pre")).toContainText(id);
  await page
    .getByRole("combobox", { name: "Filter event type" })
    .selectOption("fault");
  await expect(page.locator(".vf-events > li")).toHaveCount(1);
  await page
    .getByRole("button", { name: /Confirmation lost after commit/i })
    .click();
  await expect(page.locator(".vf-event-body pre")).toContainText(
    "after-commit",
  );
  await page
    .getByRole("textbox", { name: "Search events" })
    .fill("no matching text");
  await expect(page.getByText("No events match these filters.")).toBeVisible();
  await page
    .getByRole("link", { name: "Repair workspace", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("button", { name: "Generate fx repair" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Review a repair" }),
  ).toBeVisible();
});

test("phone navigation and builder preserve a usable viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/verification/agent");
  await page.getByRole("link", { name: /Tool timeout/ }).click();
  await expect(page.getByRole("combobox", { name: "Fault type" })).toHaveValue(
    "timeout",
  );
  await page.getByLabel("Maximum attempts").fill("12");
  await expect(
    page.getByRole("button", { name: "Export JSON" }),
  ).toBeDisabled();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
