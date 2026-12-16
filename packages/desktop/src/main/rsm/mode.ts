import { rsmClientID, rsmDefaultOrigin } from "../../shared/ipc-rpc/rsm"

/** The Schema flag that opts the desktop into the enterprise account. */
export const enterpriseFlag = "rsm_desktop"

/**
 * Whether enterprise settings were enabled by this build or explicitly at runtime.
 *
 * Ordinary builds keep the opt-in-only flag off, including with `OPENCODE_FLAGS=all`. Enterprise builds carry their
 * own default; a runtime `-rsm_desktop` always turns it off, even when the positive flag is also present.
 * Desktop sign-in is independent of the optional enterprise settings.
 */
export function enterpriseEnabled(flags: string | undefined, bundledDefault = false) {
  const tokens = (flags ?? "")
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean)

  return !tokens.includes(`-${enterpriseFlag}`) && (bundledDefault || tokens.includes(enterpriseFlag))
}

/**
 * The enterprise origin the build points at by default. The default is the production environment; a build or a
 * test environment can point `OPENCODE_RSM_DESKTOP_ORIGIN` at another one, and the sign-in screen can enter one.
 */
export function resolveEnterpriseOrigin(env: NodeJS.ProcessEnv) {
  const raw = (env.OPENCODE_RSM_DESKTOP_ORIGIN ?? import.meta.env.OPENCODE_RSM_DESKTOP_ORIGIN)?.trim()

  if (!raw) return rsmDefaultOrigin

  return parseEnterpriseOrigin(raw) ?? rsmDefaultOrigin
}

/**
 * The client identity this build presents to the server. Deployments register client IDs themselves, so an
 * environment whose registration names another ID can point the build at it instead of re-registering.
 */
export function resolveEnterpriseClientID(env: NodeJS.ProcessEnv) {
  const raw = env.OPENCODE_RSM_DESKTOP_CLIENT_ID?.trim()

  return raw && /^[A-Za-z0-9-]{1,64}$/.test(raw) ? raw : rsmClientID
}

/**
 * Normalize an origin the user entered or the environment named.
 *
 * An http origin is kept exactly as written: the reference client stores the user's own remote address that way,
 * and silently upgrading it to https would point at a server that does not answer. What is refused is anything
 * that could send the authorization elsewhere: embedded credentials, a query, a fragment, or a path.
 */
export function parseEnterpriseOrigin(raw: string): string | undefined {
  const trimmed = raw.trim()

  if (!trimmed) return undefined

  try {
    const url = new URL(trimmed)
    const protocol = url.protocol === "https:" || url.protocol === "http:"

    const bare =
      !url.username && !url.password && !url.search && !url.hash && (url.pathname === "" || url.pathname === "/")

    return protocol && bare ? `${url.protocol}//${url.host}` : undefined
  } catch {
    return undefined
  }
}
