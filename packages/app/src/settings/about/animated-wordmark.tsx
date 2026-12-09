import { Logo } from "@opencode/ui/logo"

/**
 * About-page brand lockup. The former letter animation spelled the old product name, so the supplied
 * RDAI artwork replaces it; the logo itself is static in both themes.
 */
export function AnimatedWordmark(props: { active: boolean }) {
  return <Logo class="settings-about-wordmark" />
}
