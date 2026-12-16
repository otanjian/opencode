import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { dialog } from "electron"
import { Effect, Exit, Schema, Scope } from "effect"
import { builtinMainContext } from "@opencode/plugin/gui/builtin"
import { MenubarItem, type Plugin } from "@opencode/plugin/gui/main"
import { Updater } from "@opencode/plugin/gui/updater"
import { UpdaterPreferences } from "./contract"
import { logContext } from "./log"
import { make } from "./machine"
import { updateFeed } from "./source"

const setup: Plugin.MainSetup = async (ctx) => {
  const builtin = builtinMainContext(ctx)
  const build = ctx.app
  const lifecycle = builtin.lifecycle
  const config = join(process.resourcesPath, "app-update.yml")

  const feed =
    build.packaged && existsSync(config)
      ? updateFeed(readFileSync(config, "utf8"), build.channel, process.platform)
      : undefined
  // Holds no resources, so it needs no cleanup.

  const context = logContext(ctx.log.write)
  const runPromise = Effect.runPromiseWith(context)
  const runFork = Effect.runForkWith(context)

  if (build.packaged && !feed) runFork(Effect.logInfo("auto updater disabled, app-update.yml is missing or invalid"))

  // The update main staged for the next start; stored before in the updater's settings file.
  const ready = builtin.storage.store("ready", {
    schema: Schema.NullOr(Schema.Struct({ version: Schema.String })),
    initial: null,
    from: { settings: "ready", file: "opencode.updater" },
  })

  // Periodic checks are opt-out. The menu and Settings can always request a check.
  const autoCheck = ctx.storage.store("autoCheck", {
    schema: Schema.Boolean,
    initial: true,
  })

  // Opt-in preference: install a downloaded update automatically when the app quits.
  const installOnQuit = ctx.storage.store("installOnQuit", {
    schema: Schema.Boolean,
    initial: false,
  })

  const publish = { changed: () => {}, percent: 0, quitting: false }
  const platform = await loadPlatform()

  async function loadPlatform() {
    if (!feed) return

    const progress = (percent: number) => {
      if (percent === publish.percent || ctx.signal.aborted) return
      publish.percent = percent
      publish.changed()
    }

    if (feed.manual) {
      const manual = await import("./manual")

      if (ctx.signal.aborted) return

      return manual.make(feed, build.version, ctx.signal, progress)
    }

    const module = await import("./platform")

    if (ctx.signal.aborted) return

    return runPromise(
      module.make(feed, {
        signal: ctx.signal,
        runAfter: () => !publish.quitting,
        progress,
      }),
    )
  }

  if (ctx.signal.aborted) return
  const scope = Scope.makeUnsafe()
  ctx.onCleanup(() => runPromise(Scope.close(scope, Exit.void)))

  const preferences = ctx.provide(UpdaterPreferences, {
    state: () => ({
      autoCheck: autoCheck.value,
      manual: !!feed?.manual,
      installOnQuit: !feed?.manual && installOnQuit.value,
    }),
    setAutoCheck: (value) => {
      autoCheck.set(value)
      preferences.changed()
    },
    setInstallOnQuit: (value) => {
      if (feed?.manual) return
      installOnQuit.set(value)
      preferences.changed()
    },
  })

  const updater = await runPromise(
    make({
      currentVersion: build.version,
      platform,
      automaticChecks: () => autoCheck.value,
      // The updater stays active through the handoff, so a failed install returns to a state the user can retry.
      restart: (handoff) =>
        Effect.tryPromise({
          try: () => lifecycle.restart(() => runPromise(handoff)),
          catch: (error) => error,
        }),
      persistence: {
        get: Effect.sync(() => ready.value ?? undefined),
        set: (value) => Effect.sync(() => ready.set(value)),
        clear: Effect.sync(() => ready.set(null)),
      },
      changed: (state) => {
        if (feed?.manual && state.status === "installing") publish.percent = 0
        publish.changed()
      },
    }).pipe(Scope.provide(scope)),
  )

  if (ctx.signal.aborted) return

  const provider = ctx.provide(Updater, {
    state: () => {
      const state = updater.state()

      if (feed?.manual && state.status === "installing")
        return { status: "downloading", version: state.version, percent: publish.percent }

      return state.status === "downloading" ? { ...state, percent: publish.percent } : state
    },
    check: () => runPromise(updater.check),
    install: () => runPromise(updater.install),
  })

  publish.changed = () => provider.changed()

  const notifyFailure = (error: Error) => {
    publish.quitting = false
    runFork(Effect.logWarning("update install deferred", { message: error.message }))
    void dialog.showMessageBox({
      type: "warning",
      title: ctx.t("dialog.checkFailed.title"),
      message: error.message,
    })
  }

  ctx.onCleanup(
    lifecycle.onBeforeQuit(() => {
      if (feed?.manual) return false

      if (publish.quitting || updater.state().status === "installing") return true

      if (!installOnQuit.value || updater.state().status !== "ready") return false
      publish.quitting = true
      void runPromise(updater.install).catch(notifyFailure)

      return true
    }),
  )

  const show = Effect.gen(function* () {
    const state = yield* updater.check

    if (state.status === "error") {
      yield* promise(() =>
        dialog.showMessageBox({
          type: "error",
          message: ctx.t("dialog.checkFailed.message"),
          title: ctx.t("dialog.checkFailed.title"),
        }),
      )

      return
    }

    if (state.status === "up-to-date") {
      yield* promise(() =>
        dialog.showMessageBox({
          type: "info",
          message: ctx.t("dialog.upToDate.message"),
          title: ctx.t("dialog.upToDate.title"),
        }),
      )

      return
    }

    if (state.status !== "ready" && state.status !== "download-required") return
    const download = state.status === "download-required"

    const response = yield* promise(() =>
      dialog.showMessageBox({
        type: "info",
        message: download ? `RDAI ${state.version}` : ctx.t("dialog.ready.message", { version: state.version }),
        detail: feed?.manual ? ctx.t("manual.description") : undefined,
        title: ctx.t(download ? "check.title" : "dialog.ready.title"),
        buttons: [ctx.t(download ? "action.download" : "dialog.restart"), ctx.t("dialog.later")],
        defaultId: 0,
        cancelId: 1,
      }),
    )

    // A failed install returns the updater to ready, so the user can retry from the menu.
    if (response.response === 0)
      yield* updater.install.pipe(Effect.catch((error) => Effect.sync(() => notifyFailure(error))))
  })

  ctx.add(
    MenubarItem,
    (): MenubarItem => ({
      menu: "app",
      id: "check",
      label: ctx.t("menu.check"),
      after: "about",
      enabled: () => !!feed,
      // The enterprise login screen has no in-app toast host. Menu checks must answer there too.
      run: () => void runFork(show),
    }),
  )
}

function promise<A>(evaluate: () => Promise<A>) {
  return Effect.tryPromise(evaluate).pipe(Effect.orDie)
}

export default setup
