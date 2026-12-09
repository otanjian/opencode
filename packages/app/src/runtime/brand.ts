import { brandChannel, Brand } from "@opencode/util/brand"

/** The channel's product name, for window and document titles; UI copy keeps the unsuffixed brand. */
export const PRODUCT_NAME = brandChannel(import.meta.env.VITE_OPENCODE_CHANNEL ?? "prod").displayName

export { Brand }
