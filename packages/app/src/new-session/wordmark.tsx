import { Logo } from "@opencode/ui/logo"
import type { Accessor } from "solid-js"
import type { WordmarkEvent, WordmarkState } from "./wordmark-machine"

/** Kept for the pin-board and brick-breaker modules that still describe the retired lodger scene. */
export type LodgerBall = {
  radius: () => number
  at: () => { x: number; y: number }
  place: (
    x: number,
    y: number,
    pose: { look: number; lookAngle: number; stretch: number; angle: number; squint: number; curl: number },
  ) => void
  blink: () => void
  done: () => void
}

/**
 * Brand lockup above the new-session composer. The supplied RDAI artwork replaces the previous
 * letter-grid wordmark; the wide 1100 × 460 ratio needs a narrower container than the old 234 × 42 one.
 */
export function NewSessionWordmark(props: {
  ref: (element: HTMLDivElement) => void
  state: Accessor<WordmarkState>
  onEvent: (event: WordmarkEvent) => void
  play?: boolean
  sound?: () => boolean
}) {
  return (
    <div
      ref={props.ref}
      data-component="new-session-wordmark"
      class="pointer-events-none mx-auto w-4/5 max-w-[360px] text-v2-background-bg-inverse"
    >
      <Logo class="mx-auto w-full" />
    </div>
  )
}
