import { type ComponentProps } from "solid-js"
import { Brand } from "@opencode/util/brand"
import logoLight from "../assets/brand/rongda-ai-logo.png"
import logoDark from "../assets/brand/rongda-ai-logo-dark.png"
import "./logo.css"

/** Compact graphic mark for navigation, favicons, taskbar and tray artwork. */
export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 440 440"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={Brand.name}
    >
      <path
        d="M72 48v218c0 76 57 126 142 126s142-50 142-126v-54"
        fill="none"
        stroke="#079BD3"
        stroke-width="72"
        stroke-linecap="butt"
        stroke-linejoin="round"
      />
      <path d="M180 30h254v84H264v206h-84V30z" fill="#43A238" />
      <path d="M180 30h254" fill="none" stroke="#43A238" stroke-width="6" />
    </svg>
  )
}

/** Square mark used while the window boots. */
export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 440 440"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={Brand.name}
    >
      <path
        d="M72 48v218c0 76 57 126 142 126s142-50 142-126v-54"
        fill="none"
        stroke="#079BD3"
        stroke-width="72"
        stroke-linecap="butt"
        stroke-linejoin="round"
      />
      <path d="M180 30h254v84H264v206h-84V30z" fill="#43A238" />
      <path d="M180 30h254" fill="none" stroke="#43A238" stroke-width="6" />
    </svg>
  )
}

/** Horizontal logo for wide containers. The supplied PNG keeps the CJK wordmark identical everywhere. */
export const Logo = (props: { class?: string }) => {
  return (
    <span data-component="logo" classList={{ [props.class ?? ""]: !!props.class }} role="img" aria-label={Brand.name}>
      <img data-slot="logo-image" data-variant="light" src={logoLight} alt="" draggable={false} />
      <img data-slot="logo-image" data-variant="dark" src={logoDark} alt="" draggable={false} />
    </span>
  )
}
