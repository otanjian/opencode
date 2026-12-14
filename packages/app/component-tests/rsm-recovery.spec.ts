import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("./rsm-recovery.fixture.tsx", import.meta.url))

test("failed SAP saves retain the password for a retry and clear it after success", async ({ mount, page }) => {
  await mount("ui-line-comment--editor")
  await page.evaluate(async (url) => (await import(url)).mountRecovery("sap"), fixture)
  const view = page.getByTestId("rsm-recovery")
  const password = view.locator('input[type="password"]')
  await password.fill(" new password ")
  await view.locator('[data-action="settings-sap-save"]').click()
  await expect(view.locator(".settings-account-notice")).toBeVisible()
  await expect(password).toHaveValue(" new password ")
  await view.locator('[data-action="settings-sap-save"]').click()
  await expect(view.getByTestId("password-attempts")).toHaveText('[" new password "," new password "]')
  await expect(password).toHaveValue("")
})

for (const scenario of ["failed", "unavailable"] as const) {
  test(`catalog ${scenario} permissions show recovery instead of loading`, async ({ mount, page }) => {
    await mount("ui-line-comment--editor")
    await page.evaluate(async ({ url, scenario }) => (await import(url)).mountRecovery(scenario), {
      url: fixture,
      scenario,
    })
    const view = page.getByTestId("rsm-recovery")
    await expect(view.locator('p[role="status"]')).toBeVisible()
    await view.getByRole("button", { name: "Try again", exact: true }).click()
    await expect(view.getByText("No public skills are visible in this team.")).toBeVisible()
    await expect(view.getByRole("button", { name: "Refresh" })).toBeEnabled()
  })
}

test("catalog permission loading remains a loading state", async ({ mount, page }) => {
  await mount("ui-line-comment--editor")
  await page.evaluate(async (url) => (await import(url)).mountRecovery("loading"), fixture)
  const view = page.getByTestId("rsm-recovery")
  await expect(view.getByLabel("Loading catalog")).toBeVisible()
  await expect(view.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0)
})
