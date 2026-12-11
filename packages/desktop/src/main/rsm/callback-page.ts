import { DESKTOP_NATIVE_LOCALE_TAGS } from "@opencode/app/i18n/desktop-native"
import { Brand } from "@opencode/util/brand"
import logo from "../../../../ui/src/assets/brand/rongda-ai-logo.svg?raw"
import { nativeLocale, nativeT } from "../native/translations"

export function callbackPage(status: "complete" | "cancelled" | "mismatch", returnUrl?: string) {
  const title = nativeT(status === "complete" ? "desktop.rsm.callback.title" : "desktop.rsm.callback.failedTitle")

  // Embed the brand asset: the loopback listener closes when this sign-in finishes.
  return `<!doctype html>
<html lang="${DESKTOP_NATIVE_LOCALE_TAGS[nativeLocale()]}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(title)} · ${Brand.name}</title>
  <style>
    :root { font: menu; color: #17191c; background: #fff; }
    * { box-sizing: border-box; }
    body { margin: 0; font-size: 16px; }
    .page { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); min-height: 100svh; }
    .content { display: flex; align-items: center; justify-content: center; padding: 64px 40px; }
    .confirmation { width: 100%; max-width: 440px; text-align: center; }
    .logo { display: block; width: 260px; max-width: 80%; height: auto; margin: 0 auto 58px; }
    h1 { margin: 0; font-size: 30px; line-height: 1.4; font-weight: 500; }
    .message { margin: 22px 0 0; color: #73777d; font-size: 16px; line-height: 1.8; text-wrap: pretty; }
    .open-app { display: flex; justify-content: center; align-items: center; min-height: 56px; margin-top: 76px; padding: 16px 24px; border-radius: 14px; background: #17191c; color: #fff; font-size: 17px; font-weight: 600; line-height: 1.5; text-decoration: none; }
    .open-app:hover { background: #30343a; }
    .open-app:focus-visible { outline: 3px solid #079bd3; outline-offset: 4px; }
    .brand { display: flex; align-items: center; padding: 64px 48px; background: linear-gradient(155deg, #293d50 0%, #162331 48%, #0b1118 100%); color: #fff; }
    .brand-copy { width: 100%; max-width: 400px; margin: 0 auto; }
    .welcome { margin: 0; font-size: clamp(26px, 2.5vw, 40px); line-height: 1.6; font-weight: 400; letter-spacing: .04em; text-wrap: balance; }
    .tagline { margin: 24px 0 0; color: #c6d0db; font-size: clamp(20px, 2vw, 30px); line-height: 1.8; letter-spacing: .08em; text-wrap: balance; }
    @media (max-width: 760px) {
      .page { grid-template-columns: 1fr; grid-template-rows: 1fr auto; }
      .content { padding: 48px 24px 56px; }
      .logo { width: 220px; margin-bottom: 36px; }
      h1 { font-size: 27px; }
      .open-app { margin-top: 44px; }
      .brand { padding: 36px 28px; text-align: center; }
      .welcome { font-size: 24px; }
      .tagline { margin-top: 8px; font-size: 18px; }
    }
  </style>
</head>
<body>
  <div class="page">
    <main class="content">
      <div class="confirmation">
        <img class="logo" src="data:image/svg+xml,${encodeURIComponent(logo)}" alt="${Brand.name}" width="1100" height="460">
        <h1>${escapeHtml(title)}</h1>
        <p class="message">${escapeHtml(nativeT(`desktop.rsm.callback.${status}`))}</p>
        ${returnUrl ? `<a class="open-app" id="open-app" href="${escapeHtml(returnUrl)}">${escapeHtml(nativeT("desktop.rsm.callback.openApp"))}</a>` : ""}
      </div>
    </main>
    <aside class="brand">
      <div class="brand-copy">
        <p class="welcome">${escapeHtml(nativeT("desktop.rsm.callback.welcome"))}</p>
        <p class="tagline">${escapeHtml(nativeT("desktop.rsm.callback.tagline"))}</p>
      </div>
    </aside>
  </div>
  ${status === "complete" && returnUrl ? '<script>window.location.assign(document.getElementById("open-app").href)</script>' : ""}
</body>
</html>`
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)
}
