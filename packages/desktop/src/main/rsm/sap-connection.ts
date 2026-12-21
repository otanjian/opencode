import { Schema } from "effect"
import http from "node:http"
import https from "node:https"
import type { RsmSapInput, RsmSapResult } from "../../shared/ipc-rpc/rsm"

export const SapProfile = Schema.Struct({
  host: Schema.String,
  port: Schema.Int,
  sysnr: Schema.String,
  client: Schema.String,
  user: Schema.String,
  https: Schema.Boolean,
  insecure: Schema.Boolean,
  language: Schema.String,
  passwordCipher: Schema.optional(Schema.String),
})

export type SapProfile = typeof SapProfile.Type

export function describe(gateway: RsmSapInput["gateway"], profile: SapProfile) {
  const scheme = profile.https ? "https://" : "http://"
  const suffix = profile.port === (profile.https ? 443 : 80) ? "" : ":" + profile.port

  return {
    gateway,
    address: gateway === "abap" && profile.host ? scheme + profile.host + suffix : profile.host,
    sysnr: profile.sysnr,
    client: profile.client,
    user: profile.user,
    language: profile.language,
    verifySSL: !profile.insecure,
    hasPassword: !!profile.passwordCipher?.startsWith("safe:"),
  }
}

export function parseConnection(input: RsmSapInput, previous: SapProfile): SapProfile | undefined {
  const address = input.address.trim()
  const client = input.client.trim()
  const user = input.user.trim()
  const language = input.language.trim().toUpperCase()
  const rfc = input.gateway === "pyrfc"
  const sysnr = rfc ? input.sysnr.trim() : previous.sysnr
  const url = URL.parse(rfc ? "https://" + address : address)

  if (
    !url ||
    (!rfc && !/^https?:\/\/[^/]+\/?$/i.test(address)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    /[?#@\\\s]/.test(address) ||
    (rfc && (!/^\d{2}$/.test(sysnr) || /[:/]/.test(address))) ||
    !/^\d{3}$/.test(client) ||
    !/^[A-Z]{2}$/.test(language) ||
    !user ||
    /[\0\r\n:]/.test(user) ||
    input.password?.includes("\0")
  )
    return

  // Older profiles can have a custom ADT fallback address. Preserve it when editing the same RFC destination.
  const host = url.hostname
  const legacy = rfc && host === previous.host.toLowerCase() && sysnr === previous.sysnr
  const secure = legacy ? previous.https : url.protocol === "https:"
  const port = legacy ? previous.port : rfc ? 44300 + Number(sysnr) : Number(url.port || (secure ? 443 : 80))
  const insecure = rfc ? legacy && previous.insecure : !input.verifySSL

  if (port < 1 || port > 65535) return

  // An empty password field may only reuse a secret for its original account and endpoint.
  if (
    !input.password &&
    (!previous.passwordCipher?.startsWith("safe:") ||
      host !== previous.host.toLowerCase() ||
      port !== previous.port ||
      secure !== previous.https ||
      (insecure && !previous.insecure) ||
      sysnr !== previous.sysnr ||
      client !== previous.client ||
      user !== previous.user)
  )
    return

  return { host, port, https: secure, insecure, sysnr, client, user, language, passwordCipher: previous.passwordCipher }
}

export function testAdt(profile: SapProfile, password: string, signal: AbortSignal) {
  const client = profile.https ? https : http
  const query = new URLSearchParams({ "sap-client": profile.client, "sap-language": profile.language })

  return new Promise<RsmSapResult>((resolve) => {
    // Do not follow redirects or mistake a 200 HTML sign-in page for a successful ADT response.
    client
      .get(
        {
          hostname: profile.host.replace(/^\[|\]$/g, ""),
          port: profile.port,
          path: "/sap/bc/adt/compatibility/graph?" + query,
          auth: profile.user + ":" + password,
          headers: { Accept: "application/*", "x-csrf-token": "Fetch", "X-sap-adt-sessiontype": "stateless" },
          rejectUnauthorized: !profile.insecure,
          signal,
        },
        (reply) => {
          const type = reply.headers["content-type"] ?? ""
          const csrf = reply.headers["x-csrf-token"]

          const adt =
            /application\/(?:[\w.-]+\+)?xml\b/i.test(type) || (csrf && csrf !== "Required" && !/text\/html/i.test(type))

          resolve(reply.statusCode === 200 && adt ? "adt" : "failed")
          reply.destroy()
        },
      )
      .on("error", () => resolve(signal.aborted ? "timeout" : "failed"))
  })
}
