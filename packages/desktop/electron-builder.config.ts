import { copyFile, readdir, stat } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { Arch, type Configuration } from "electron-builder"
import { brandChannel, Brand, type BrandChannel } from "@opencode/util/brand"
import { NativeArch } from "../../script/native-arch"
import { DESKTOP_NATIVE_ENGLISH } from "@opencode/app/i18n/desktop-native"
import { CLI_BINARIES, getCurrentCli, nodePtyPackage } from "./script/utils"
import { updateConfig } from "./script/update-config"
import { previewBinding, verifyPreviewBinding } from "./script/preview-binding"
import { engineFiles } from "./src/shared/engine-files"

const packageDir = path.dirname(fileURLToPath(import.meta.url))

// rpmbuild adds /usr/lib/.build-id links for every ELF file. The bundled Electron
// binaries are byte-identical across apps on the same Electron version, so those
// links collide with other Electron RPMs (Slack, Unity Hub, ...) and rpm/zypper
// refuse to install or update. They only serve debuginfo lookup, so skip them.
// fpm only accepts flags before the first src=dest mapping, so keep this first.
const rpmNoBuildIdLinksFpm = "--rpm-rpmbuild-define=_build_id_links none"

const metainfoFpm = (appId: string) =>
  `${path.join(packageDir, "resources", `${appId}.metainfo.xml`)}=/usr/share/metainfo/${appId}.metainfo.xml`

// macOS reads these strings from Info.plist, outside the app's i18n runtime, so resolve the product token here.
const nativeMessage = (key: keyof typeof DESKTOP_NATIVE_ENGLISH) =>
  DESKTOP_NATIVE_ENGLISH[key].replaceAll(Brand.productToken, Brand.name)

// Dev and beta package every commit, so they trade about 5% (deb) and 17% (rpm) larger files for xz -1, which
// compresses the payload about 3x faster than the deb default (-3) and 5x faster than the rpm default (-9).
const previewCompressionFpm = (target: "deb" | "rpm") => [`--${target}-compression-level`, "1"]

function resolveChannel(): Exclude<BrandChannel, "local"> {
  const raw = process.env.OPENCODE_CHANNEL

  if (raw === "dev" || raw === "beta" || raw === "prod") return raw

  if (raw === "latest") return "prod"

  return "dev"
}

function artifactName(channel: Exclude<BrandChannel, "local">) {
  const prefix = channel === "prod" ? "rdai-desktop" : `rdai-desktop-${channel}`

  return `${prefix}-\${os}-\${arch}.\${ext}`
}

// libappimage (used by AppImageLauncher) resolves the .desktop entry inside an
// AppImage by globbing `*.desktop` at the squashfs root. If the main
// executable itself ends in `.desktop` (prod appId `cn.com.rsmxm.rongdaai`), the
// ELF binary matches the glob and is parsed as a desktop entry, so
// integration fails with `Malformed desktop entry: Unexpected char '\x7f' at 0`
// (0x7F is the first byte of the ELF magic).
// https://github.com/anomalyco/opencode/issues/51867
// Strip a trailing `.desktop` so the executable can never collide with the
// desktop-entry glob. Beta/dev appIds end in `.beta`/`.dev` and are unaffected.
function linuxExecutableName(appId: string): string {
  return appId.replace(/\.desktop$/, "")
}

const getBase = (channel: Exclude<BrandChannel, "local">): Configuration => {
  const identity = brandChannel(channel)
  const appId = identity.appID
  const target = getCurrentCli()
  const files = engineFiles(target.os)
  const binding = previewBinding(target.os, target.cpu)
  const update = updateConfig(channel, target.os, process.env)
  const desktopName = `${appId}.desktop`
  const extraMetadata: NonNullable<Configuration["extraMetadata"]> = { desktopName }

  if (process.env.OPENCODE_VERSION) extraMetadata.version = process.env.OPENCODE_VERSION

  // NSIS uses the author for Publisher and the homepage for four uninstall links.
  // Clear both inherited contacts on these targets. Linux FPM still requires its package metadata.
  if (target.os !== "linux") {
    extraMetadata.name = update?.name ?? `rdai-desktop-${channel}`
    extraMetadata.description = identity.displayName
    extraMetadata.author = { name: Brand.name, email: null }
    extraMetadata.homepage = null
  }

  return {
    artifactName: artifactName(channel),
    buildNumber: update?.buildNumber,
    buildVersion: update?.buildVersion,
    directories: {
      output: "dist",
      buildResources: "resources",
    },
    // Linux launchers are .desktop files, so this is the desktop file name,
    // not just the app id. For prod, app id "cn.com.rsmxm.rongdaai" becomes
    // "cn.com.rsmxm.rongdaai.desktop".
    // https://developer.gnome.org/documentation/guidelines/maintainer/integrating.html
    // https://www.electron.build/docs/linux/
    // Release builds take their version from OPENCODE_VERSION instead of rewriting package.json.
    publish: update?.publish,
    // NSIS saves the old installer under <package name>-updater. The feed must name that same cache.
    extraMetadata,
    files: [
      "out/**/*",
      "resources/**/*",
      "!resources/opencode-cli*",
      "!resources/RDAI-Engine*",
      "!resources/RDAI-PTY*",
      `!resources/${files.identity}`,
      `!**/node_modules/@yuuang/ffi-rs-!(${binding}){,/**/*}`,
      // Keep only the target platform's node-pty prebuild when cross-packaging with --cpu=*.
      ...CLI_BINARIES.filter((item) => item.os !== target.os || item.cpu !== target.cpu).map(
        (item) => `!**/node_modules/@lydell/node-pty-${item.os}-${item.cpu}{,/**/*}`,
      ),
      // Log export imports Zip.js as ESM. Keep index.js and lib, including its inline worker.
      "!**/node_modules/@zip.js/zip.js/dist{,/**/*}",
      "!**/node_modules/@zip.js/zip.js/{index.cjs,index.min.js,index-fflate.js,deno.json,eslint.config.mjs}",
      // Nothing executes type declarations or source maps, and every entry costs startup time: the
      // main process parses the whole asar header before it runs any JavaScript.
      "!**/node_modules/**/*.d.{ts,cts,mts}",
      "!**/node_modules/**/*.d.{ts,cts,mts}.map",
      "!**/node_modules/**/*.{js,cjs,mjs}.map",
      // These packages execute compiled JavaScript, not their sources.
      "!**/node_modules/ajv/lib{,/**/*}",
      "!**/node_modules/ajv-formats/src{,/**/*}",
      // Keep js-yaml's CommonJS sources and dist/js-yaml.mjs ESM entry, not browser bundles or its CLI.
      "!**/node_modules/js-yaml/dist/{js-yaml.js,js-yaml.min.js,*.map}",
      "!**/node_modules/js-yaml/bin{,/**/*}",
    ],
    asarUnpack: ["**/node_modules/ffi-rs/**/*", `**/node_modules/@yuuang/ffi-rs-${binding}/**/*`],
    extraResources: [
      {
        from: "resources/",
        to: "",
        filter: [files.engine, files.version, files.pty, files.identity],
      },
    ],
    // Electron stores cookies in plain text by default. The browser pane keeps sign-ins, so encrypt them with the OS
    // key store (Keychain, DPAPI, libsecret or kwallet). This is one-way: turning it off again loses every cookie.
    // https://www.electronjs.org/docs/latest/tutorial/fuses#cookieencryption
    // Flipping a fuse breaks the macOS signature. A build without a signing identity is not signed again, so re-sign it
    // ad hoc or Apple Silicon refuses to launch it. A signed build is signed again after the fuses anyway.
    electronFuses: {
      enableCookieEncryption: true,
      // Started as plain Node (ELECTRON_RUN_AS_NODE) or with an inspector, the signed binary would run any code under
      // the app's identity, which macOS lets read the app's Keychain key and so every cookie. Nothing runs the app as
      // Node: the CLI is its own executable. Beta keeps --inspect, as it keeps its on-request debugging port, for the
      // startup benchmark's Node timings (perf/startup.bench.ts).
      runAsNode: false,
      enableNodeCliInspectArguments: resolveChannel() === "beta",
      // NODE_OPTIONS stays: a packaged app already ignores every option but --http-parser and --max-http-header-size,
      // and turning the fuse off would also strip NODE_EXTRA_CA_CERTS from the environment the CLI and its terminals get.
      resetAdHocDarwinSignature: true,
    },
    afterPack: async (context) => {
      const arch = Arch[context.arch]

      // The --arm64 flag picks Electron while OPENCODE_TARGET picks the CLI and node-pty, so they can disagree.
      if (arch !== "x64" && arch !== "arm64") throw new Error(`Unsupported desktop architecture: ${arch}`)

      if (arch !== target.cpu) throw new Error(`Packaging ${arch} Electron with the ${target.target} CLI`)
      const resources = context.packager.getResourcesDir(context.appOutDir)
      await verifyPreviewBinding(resources, context.electronPlatformName, arch)

      for (const name of [files.engine, files.pty, files.version, files.identity]) {
        const file = path.join(resources, name)
        const info = await stat(file)

        if (!info.isFile() || info.size === 0) throw new Error(`Empty desktop resource: ${file}`)

        if (name === files.engine || name === files.pty) await NativeArch.verify(file, arch)
      }

      // With an Icon Composer mac.icon, electron-builder bundles the ICNS that actool generates as the pre-macOS 26
      // fallback. That one tops out at 256px and draws a light ring around the squircle, so ship ours instead.
      if (context.electronPlatformName === "darwin")
        await copyFile(path.join(packageDir, "resources/icons/icon.icns"), path.join(resources, "icon.icns"))

      if (context.electronPlatformName !== "win32") return

      const prebuilds = path.join(
        resources,
        "app.asar.unpacked/node_modules",
        nodePtyPackage(target.target),
        "prebuilds",
        `${target.os}-${target.cpu}`,
      )

      const addon = path.join(prebuilds, "conpty.node")

      if ((await stat(addon)).size === 0) throw new Error(`Bundled node-pty must be a non-empty file: ${addon}`)
      const entries = await readdir(prebuilds, { recursive: true, withFileTypes: true })

      await Promise.all(
        entries
          .filter((entry) => entry.isFile())
          .map(async (entry) => {
            const file = path.join(entry.parentPath, entry.name)

            if (await NativeArch.isNative(file)) await NativeArch.verify(file, arch)
          }),
      )
    },
    mac: {
      category: "public.app-category.developer-tools",
      icon: `resources/icons/icon.icns`,
      extendInfo: {
        NSMicrophoneUsageDescription: nativeMessage("desktop.microphoneUsage"),
        // Sites in the browser pane may ask for the camera; without this key macOS ends the app when it asks.
        NSCameraUsageDescription: nativeMessage("desktop.cameraUsage"),
        // The CLI server and its terminals run as children of the app, so macOS asks for their access to
        // these protected locations in the app's name. The prompt shows the description (#56479).
        NSDocumentsFolderUsageDescription: nativeMessage("desktop.documentsFolderUsage"),
        NSDesktopFolderUsageDescription: nativeMessage("desktop.desktopFolderUsage"),
        NSDownloadsFolderUsageDescription: nativeMessage("desktop.downloadsFolderUsage"),
        NSNetworkVolumesUsageDescription: nativeMessage("desktop.networkVolumesUsage"),
        NSRemovableVolumesUsageDescription: nativeMessage("desktop.removableVolumesUsage"),
        NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac: true,
      },
      target: ["dmg", "zip"],
    },
    dmg: {
      icon: "resources/icons/icon.icns",
    },
    protocols: {
      name: identity.displayName,
      schemes: [identity.scheme],
    },
    win: {
      icon: `resources/icons/icon.ico`,
      target: ["nsis"],
      verifyUpdateCodeSignature: true,
      forceCodeSigning: !!update?.publisherName,
      signtoolOptions: update?.publisherName
        ? {
            publisherName: update.publisherName,
            certificateSha1: process.env.RDAI_WINDOWS_CERT_SHA1,
            signingHashAlgorithms: ["sha256"],
          }
        : undefined,
    },
    nsis: {
      include: path.join(packageDir, "resources", "windows", "installer.nsh"),
      oneClick: true,
      perMachine: false,
      installerIcon: `resources/icons/icon.ico`,
      installerHeaderIcon: `resources/icons/icon.ico`,
    },
    linux: {
      icon: `resources/icons`,
      category: "Development",
      executableName: linuxExecutableName(appId),
      // Derive the installed `.desktop` filename from `desktopName`
      // (`cn.com.rsmxm.rongdaai.desktop` for prod) instead of `executableName`,
      // so window association is unaffected by the executable rename above.
      syncDesktopName: true,
      desktop: {
        entry: {
          // Match the installed .desktop file and hicolor icon basename so
          // Linux shells can associate the running Electron window with its launcher.
          StartupWMClass: appId,
        },
      },
      target: ["AppImage", "deb", "rpm"],
    },
  }
}

export function getConfig() {
  const channel = resolveChannel()
  const identity = brandChannel(channel)
  const base = getBase(channel)

  switch (channel) {
    case "dev": {
      return {
        ...base,
        appId: identity.appID,
        productName: identity.displayName,
        deb: { fpm: [...previewCompressionFpm("deb"), metainfoFpm(identity.appID)] },
        rpm: {
          packageName: "rdai-dev",
          fpm: [rpmNoBuildIdLinksFpm, ...previewCompressionFpm("rpm"), metainfoFpm(identity.appID)],
        },
      }
    }

    case "beta": {
      return {
        ...base,
        appId: identity.appID,
        productName: identity.displayName,
        deb: { fpm: [...previewCompressionFpm("deb"), metainfoFpm(identity.appID)] },
        rpm: {
          packageName: "rdai-beta",
          fpm: [rpmNoBuildIdLinksFpm, ...previewCompressionFpm("rpm"), metainfoFpm(identity.appID)],
        },
      }
    }

    case "prod": {
      return {
        ...base,
        appId: identity.appID,
        productName: identity.displayName,
        deb: { fpm: [metainfoFpm(identity.appID)] },
        rpm: { packageName: "rdai", fpm: [rpmNoBuildIdLinksFpm, metainfoFpm(identity.appID)] },
      }
    }
  }
}

export default getConfig()
