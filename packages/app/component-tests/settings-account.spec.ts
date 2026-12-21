import { expect, test } from "../../lab/playwright/test"

test("offers the system-browser sign-in while signed out", async ({ mount }) => {
  const component = await mount("app-dialog-settings--enterprise-account-signed-out")

  await expect(component.getByRole("heading", { name: "Enterprise account" })).toBeVisible()
  await expect(component.locator('[data-action="settings-rsm-sign-in"]')).toBeVisible()
  await expect(component.locator('[data-action="settings-rsm-sign-in"]')).toHaveText("Sign in with browser")
})

test("shows the selected tenant and its role permission items", async ({ mount }) => {
  const component = await mount("app-dialog-settings--enterprise-account-member")

  await expect(component.getByText("@member")).toBeVisible()
  await expect(component.getByText(/SAP MCP|rsmCode/)).toHaveCount(0)
  await expect(component.locator('[data-action="settings-rsm-tenant"]')).toBeVisible()
  await expect(component.locator(".settings-account-permission")).toHaveText(["project.read", "session.write"])
  await expect(component.getByText("2 role permission items in this tenant.")).toBeVisible()
  await expect(component.locator('[data-action="settings-rsm-revalidate"]')).toBeVisible()
  await expect(component.locator('[data-action="settings-rsm-sign-out"]')).toBeVisible()
  await expect(component.getByText("Chat and usage sync", { exact: true })).toBeVisible()
  await expect(component.getByText("2 sessions pending", { exact: true })).toBeVisible()
  await expect(component.getByText(/^Last successful upload:/)).toBeVisible()
  await expect(component.getByRole("button", { name: "Retry", exact: true })).toBeEnabled()
  await expect(component.getByText(/A chat exceeds/)).toBeVisible()
})

test("shows a platform administrator whose tenant returned no role permission items", async ({ mount }) => {
  const component = await mount("app-dialog-settings--enterprise-account-admin")

  await expect(component.locator(".settings-account-identity .settings-account-tag")).toHaveText(
    "Platform administrator",
  )
  await expect(component.getByText("Every permission is effective for a platform administrator.")).toBeVisible()
  await expect(component.locator(".settings-account-permission")).toHaveCount(0)
})

test("shows the managed default model as it loads and after it is ready", async ({ mount }) => {
  const loading = await mount("app-dialog-settings--enterprise-account-model-loading")

  await expect(loading.getByText("Reading the default model…")).toBeVisible()
  await expect(loading.locator('[data-action="settings-rsm-model-refresh"]')).toBeDisabled()

  const ready = await mount("app-dialog-settings--enterprise-account-model-ready")

  await expect(
    ready.getByText("Using Synthetic DeepSeek / Synthetic DeepSeek Chat from the enterprise account."),
  ).toBeVisible()
  await expect(ready.locator('[data-action="settings-rsm-model-refresh"]')).toHaveText("Refresh")
})

test("keeps the account signed in when the model distribution is refused", async ({ mount }) => {
  const component = await mount("app-dialog-settings--enterprise-account-model-failed")

  await expect(component.getByText("@member")).toBeVisible()
  await expect(
    component.getByText("The managed default model is unavailable. Configured manual models still work."),
  ).toBeVisible()
  await expect(
    component.getByText("The server does not allow distributing this model's key to the desktop."),
  ).toBeVisible()
  await expect(component.locator('[data-action="settings-rsm-model-refresh"]')).toHaveText("Retry")
})

test("shows the password change that blocks the tenant read", async ({ mount }) => {
  const component = await mount("app-dialog-settings--enterprise-account-restricted")

  await expect(component.getByText("Change the password before this account can use its tenants.")).toBeVisible()
  await expect(component.getByText("No role permissions are read while the password must be changed.")).toBeVisible()
})
