# CRM Design Kit (Tailwind)

Source style: **Dub** (dub.co), via Refero Styles: light theme, neutral greys, hairline borders, one blue accent.

## Files
| File | What it is |
|---|---|
| `theme.css` | Tailwind **v4** `@theme` tokens: colour, type scale, radius, shadows, container |
| `tailwind.config.js` | Tailwind **v3** config with the **same token names** |
| `components.css` | `@layer components` (`.btn`, `.input`, `.card`, `.status`, `.table`, `.kanban`, `.embed`…). Works with v3 and v4 |
| `vertical.config.js` | Nouns, stages, KPIs, health labels and sample records for 5 verticals |
| `kit.html` | Standalone showcase: foundations, every component (with Copy HTML), and a live CRM shell |
| `kit.src.html` | Showcase source (pre-build) |

## Install
**v4**
```css
@import "tailwindcss";
@import "./crm-kit/theme.css";
@import "./crm-kit/components.css";
```
**v3**: use `tailwind.config.js`, then add `@import "./crm-kit/components.css";` after `@tailwind utilities`.

Fonts: Inter (body/UI), Satoshi 500 (36–48px headings only, from Fontshare), Geist Mono (code/IDs).

## Token cheatsheet
- Surfaces: `bg-surface` #fff · `bg-surface-alt` #f5f5f5 · `bg-surface-muted` #fafafa
- Lines: `border-line` #e5e5e5 · `border-line-strong` #d4d4d4 · `border-line-control` #c8c8c8
- Text: `text-fg` #171717 · `text-fg-2` · `text-fg-3` · `text-fg-muted` #525252 · `text-fg-subtle` #737373 · `text-fg-disabled`
- Brand: `text-brand` #2563eb (links/active) · `bg-brand-strong` #1e40af (one CTA per surface) · `bg-brand-tint` #dbeaff (active nav)
- Status: `{success|pending|danger|info|violet}` + `-tint` (wash) / `-ink` (text)
- Type: `text-caption` 11 · `text-label` 12 · `text-ui` 13 · `text-body` 14 · `text-body-lg` 16 · `text-subheading` 20 · `text-heading-sm` 24 · `text-heading` 30 · `text-heading-lg` 36 · `text-display` 48
- Radius: `rounded-input` 6 · `rounded-btn` 8 · `rounded-card` 12 · `rounded-card-lg` 16 · `rounded-pill`
- Shadow: `shadow-subtle` · `shadow-ring` · `shadow-raise` · `shadow-float` · `shadow-overlay` · `shadow-inset-soft` · `shadow-focus`
- Layout: `max-w-app` 1200 · sidebar `w-60` · card `p-4` · element `gap-2` · section `py-16`

## Assumptions (not in the source)
- Danger colours (#dc2626 / #fee2e2 / #b91c1c), the pending yellow (#fef9c3 / #854d0e / #ca8a04), violet/orange tints, the CTA hover (#1e3a8a) and the motion easing are additions. They're marked `[assumed]` in theme.css.
- Status text uses darker `-ink` shades so 11px badge text passes AA. The source's vivid green on mint doesn't.
- `.input` keeps the source's deliberate 1px black border. `.input-quiet` (grey border) is added for dense filters and in-table editing.
- Sidebar items are 36px tall (`h-9`). The source's 12px vertical padding is too loose for a CRM nav.
- No dark mode. The source is light-only.

## Adding a vertical
Copy a block in `vertical.config.js`, then edit `nouns`, `nav`, `stages`, `health`, `kpis`, `detailFields` and `records`. The screens don't hard-code any vertical terms.
