import { Logo, Mark, Splash } from "./logo"

const docs = `### Overview
RDAI logo assets: mark, splash, and wordmark.

Use Mark for compact spaces, Logo for headers, Splash for hero sections.

### API
- \`Mark\` and \`Splash\` accept a CSS class for sizing; \`Splash\` also accepts a ref.
- \`Logo\` renders the supplied light and dark horizontal artwork as images.

### Variants and states
- Light and dark logo variants follow the active color scheme.

### Behavior
- Mark and Splash are SVG; Logo switches between the two supplied PNGs.

### Accessibility
- Each logo exposes the RDAI accessible name.

### Theming/tokens
- Uses theme color tokens via CSS variables.

`

export default {
  title: "UI/Logo",
  id: "components-logo",
  component: Logo,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component: docs,
      },
    },
  },
}

export const Basic = {
  render: () => (
    <div style={{ display: "grid", gap: "16px", "align-items": "start" }}>
      <div>
        <div style={{ color: "var(--text-weak)", "font-size": "12px" }}>Mark</div>
        <Mark />
      </div>
      <div>
        <div style={{ color: "var(--text-weak)", "font-size": "12px" }}>Splash</div>
        <Splash class="size-20" />
      </div>
      <div>
        <div style={{ color: "var(--text-weak)", "font-size": "12px" }}>Logo</div>
        <Logo class="w-[200px]" />
      </div>
    </div>
  ),
}

export const CompactMark = { render: () => <Mark /> }

export const SplashMark = { render: () => <Splash class="size-20" /> }

export const Wordmark = { render: () => <Logo class="w-[200px]" /> }
