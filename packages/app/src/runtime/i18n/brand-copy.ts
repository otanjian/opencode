import { Brand } from "@opencode/util/brand"

/**
 * Keys whose English source describes this product rather than an upstream service, provider or
 * CLI command. Translations keep their own grammar; only the product self-reference is replaced so
 * every locale shows one brand spelling (`{{product}}`).
 */
const PRODUCT_KEYS: ReadonlySet<string> = new Set([
  "voice.assistant",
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
  "settings.about.notices.description",
  "project.settings.name.description",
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
  "desktop.menu.ariaLabel",
  "desktop.recovery.loadFailed",
  "desktop.recovery.terminated",
  "desktop.recovery.unresponsive",
  "desktop.backgroundNotice.message",
])

export function brandProductValue(key: string, value: string) {
  if (!PRODUCT_KEYS.has(key)) return value

  return value.replace(/\bOpenCode\b/g, Brand.productToken)
}

export function brandProductCopy<T extends Record<string, string>>(messages: T): T {
  // SAFETY: Object.fromEntries keeps every key and replaces only string values, so the result has T's shape.
  return Object.fromEntries(Object.entries(messages).map(([key, value]) => [key, brandProductValue(key, value)])) as T
}

/**
 * A plugin's catalog describes the app it belongs to rather than an upstream service, so every value is branded.
 * Providers, plans and upstream products stay untouched because plugins never name them.
 */
export function brandPluginCopy<T extends Record<string, string>>(messages: T): T {
  // SAFETY: Object.fromEntries keeps every key and replaces only string values, so the result has T's shape.
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [key, value.replace(/\bOpenCode\b/g, Brand.productToken)]),
  ) as T
}
