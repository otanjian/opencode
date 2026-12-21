import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("./rsm-recovery.fixture.tsx", import.meta.url))

test("failed SAP saves retain the password for a retry and clear it after success", async ({ mount, page }) => {
  await mount("ui-line-comment--editor")
  await page.evaluate(async (url) => (await import(url)).mountRecovery("sap"), fixture)
  const view = page.getByTestId("rsm-recovery")
  await view.getByRole("button", { name: "Config", exact: true }).click()
  const edit = view.getByRole("region", { name: "sap-abap" }).getByRole("button", { name: "Config", exact: true })
  await edit.click()
  const dialog = page.getByRole("dialog", { name: "Configure sap-abap" })
  const password = dialog.locator('input[type="password"]')
  await password.fill(" new password ")
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(dialog.getByRole("status")).toContainText("Check the SAP address")
  await expect(password).toHaveValue(" new password ")
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(view.getByTestId("password-attempts")).toHaveText('[" new password "," new password "]')
  await expect(dialog).toBeHidden()
  await edit.click()
  await expect(password).toHaveAttribute("placeholder", "Saved locally")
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
