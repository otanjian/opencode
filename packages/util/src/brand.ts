export type BrandChannel = "local" | "dev" | "beta" | "prod"

type ChannelIdentity = {
  readonly displayName: string
  readonly appID: string
  readonly scheme: string
}

const CHANNELS = {
  prod: { displayName: "RDAI", appID: "cn.com.rsmxm.rongdaai", scheme: "rongdaai" },
  beta: { displayName: "RDAI Beta", appID: "cn.com.rsmxm.rongdaai.beta", scheme: "rongdaai-beta" },
  dev: { displayName: "RDAI Dev", appID: "cn.com.rsmxm.rongdaai.dev", scheme: "rongdaai-dev" },
  local: { displayName: "RDAI Dev", appID: "cn.com.rsmxm.rongdaai.local", scheme: "rongdaai-local" },
} as const satisfies Record<BrandChannel, ChannelIdentity>

export const Brand = {
  name: "RDAI",
  productToken: "{{product}}",
  channels: CHANNELS,
  account: "https://rd.rsmxm.com.cn/",
} as const

export function brandChannel(channel: string): ChannelIdentity {
  if (channel === "local" || channel === "dev" || channel === "beta" || channel === "prod") return CHANNELS[channel]

  return CHANNELS.prod
}
