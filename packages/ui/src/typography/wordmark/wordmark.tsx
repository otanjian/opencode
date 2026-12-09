import { Logo } from "../../components/logo"

/**
 * Wide brand lockup for onboarding, first-launch and connection screens. The supplied artwork is a
 * PNG because its CJK wordmark depends on fonts the build machines do not necessarily ship.
 */
export function Wordmark(props: { class?: string; muted?: boolean }) {
  return (
    <span
      data-component="wordmark"
      classList={{
        [props.class ?? ""]: !!props.class,
        "block opacity-60": props.muted !== false,
      }}
    >
      <Logo class="w-full" />
    </span>
  )
}
