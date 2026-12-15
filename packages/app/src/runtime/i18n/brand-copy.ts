import { Brand } from "@opencode/util/brand"

/**
 * Keys whose English source describes this product rather than an upstream service, provider or
 * CLI command. Translations keep their own grammar; only the product self-reference is replaced so
 * every locale shows one brand spelling (`{{product}}`).
 */
const PRODUCT_KEYS: ReadonlySet<string> = new Set([
  "voice.assistant",
  "home.providerTip",
  "toast.permissions.autoaccept.project.description",
  "dialog.provider.description",
  "dialog.model.unpaid.freeModels.title",
  "provider.connect.chatgptWelcome.description",
  "provider.connect.chatgptUsageLimit.request",
  "provider.connect.apiKey.description",
  "provider.connect.oauth.paste.description",
  "dialog.mcp.signIn.description",
  "error.page.report.prefix",
  "error.chain.mcpFailed",
  "tips.browse.description",
  "settings.about.description",
  "settings.tab.about",
  "settings.about.notices.description",
  "project.settings.name.description",
  "project.settings.extensions.empty.mcps.title",
  "project.settings.extensions.empty.plugins.title",
  "project.settings.extensions.empty.skills.title",
  "project.settings.extensions.empty.mcps.description",
  "project.settings.extensions.empty.plugins.description",
  "project.settings.extensions.empty.skills.description",
  "settings.general.row.language.description",
  "settings.general.row.colorScheme.description",
  "settings.general.row.theme.description",
  "settings.general.row.smoothScrolling.description",
  "settings.general.row.keepServiceRunning.description",
  "settings.workspaces.empty.description",
  "deepLink.open.description",
  "desktop.microphoneUsage",
  "desktop.cameraUsage",
  "desktop.documentsFolderUsage",
  "desktop.desktopFolderUsage",
  "desktop.downloadsFolderUsage",
  "desktop.networkVolumesUsage",
  "desktop.removableVolumesUsage",
  "desktop.menu.app",
  "desktop.menu.documentation",
  "desktop.menu.ariaLabel",
  "desktop.recovery.loadFailed",
  "desktop.recovery.terminated",
  "desktop.recovery.unresponsive",
  "desktop.backgroundNotice.message",
])

export function brandProductValue(key: string, value: string) {
  if (key === "error.chain.checkConfig") return value.replace(/ ?[（(]opencode\.json[）)]/i, "")

  // A few translations name the pairing app in lowercase. Preserve the real command verbatim.
  if (key === "server.connect.scan.description" || key === "server.connect.scan.invalid")
    return value.replace(/\bopencode\b(?! pair\b)/gi, Brand.productToken)

  // These versions refer to the server's CLI, not the desktop release or its update channel.
  if (
    key === "server.row.incompatible" ||
    key === "session.error.incompatible.description" ||
    key === "server.connect.link.legacy"
  )
    return value.replace(/\bOpenCode\b/g, "CLI")

  if (!PRODUCT_KEYS.has(key)) return value

  return value.replace(/\bOpenCode\b/g, Brand.productToken)
}

export function brandProductCopy<T extends Record<string, string>>(messages: T): T {
  // SAFETY: Object.fromEntries keeps every key and replaces only string values, so the result has T's shape.
  return Object.fromEntries(Object.entries(messages).map(([key, value]) => [key, brandProductValue(key, value)])) as T
}

// WSL installs a command-line component inside the distro, not another desktop application.
const CLI_KEYS = new Set([
  "onboarding.updatingOpencode",
  "onboarding.updateOpencode",
  "onboarding.installOpencode",
  "onboarding.distroStatus.opencodeMissing",
  "error.installOpencode",
  "error.opencodeMissing",
  "error.opencodeCannotRun",
  "error.opencodeNotInstalled",
  "error.updateVersion",
])

// Apply only to built-in templates, before interpolating filenames, user content or command output.
export function brandPluginCopy<T extends Record<string, string>>(messages: T): T {
  // SAFETY: Object.fromEntries keeps every key and replaces only string values, so the result has T's shape.
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => {
      if (CLI_KEYS.has(key)) return [key, value.replace(/\bopencode\b/gi, "CLI")]

      return [key, value.replace(/\bOpenCode\b/g, Brand.productToken)]
    }),
  ) as T
}
