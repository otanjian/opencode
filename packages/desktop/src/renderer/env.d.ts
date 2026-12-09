import type { ElectronNative } from "../preload/types"

declare global {
  interface ImportMetaEnv {
    readonly OPENCODE_TEST_ONBOARDING: boolean
    readonly VITE_OPENCODE_CHANNEL: string
  }

  interface Window {
    electron: ElectronNative
  }
}
