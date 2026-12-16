interface ImportMetaEnv {
  readonly OPENCODE_CHANNEL: string
  readonly OPENCODE_VERSION?: string
  readonly OPENCODE_RSM_DESKTOP?: boolean
  readonly OPENCODE_RSM_DESKTOP_ORIGIN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
