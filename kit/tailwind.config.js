/**
 * CRM Design Kit — Tailwind CSS v3 config (same token names as theme.css for v4).
 * components.css works unchanged with this config:
 *   @tailwind base; @tailwind components; @tailwind utilities;
 *   @import "./crm-kit/components.css";   (or paste its @layer block)
 */
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{html,js,jsx,ts,tsx,vue,svelte}", "./crm-kit/**/*.{html,js}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "Inter Variable", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Satoshi", "General Sans", "Inter", "ui-sans-serif", "sans-serif"],
        mono: ["Geist Mono", "JetBrains Mono", "IBM Plex Mono", "ui-monospace", "monospace"],
      },
      colors: {
        surface: { DEFAULT: "#ffffff", alt: "#f5f5f5", muted: "#fafafa" },
        line: { DEFAULT: "#e5e5e5", strong: "#d4d4d4", control: "#c8c8c8" },
        ink: "#0a0a0a",
        fg: {
          DEFAULT: "#171717", 2: "#262626", 3: "#404040",
          muted: "#525252", subtle: "#737373", disabled: "#a3a3a3",
        },
        input: "#111827",
        brand: { DEFAULT: "#2563eb", strong: "#1e40af", deep: "#1e3a8a", tint: "#dbeaff" },
        success: { DEFAULT: "#16a34a", ink: "#15803d", tint: "#dcfce7" },
        pending: { DEFAULT: "#ca8a04", ink: "#854d0e", tint: "#fef9c3" },
        danger: { DEFAULT: "#dc2626", ink: "#b91c1c", tint: "#fee2e2" },
        info: { DEFAULT: "#2563eb", ink: "#1e40af", tint: "#dbeaff" },
        orange: { DEFAULT: "#ea580c", tint: "#ffedd5" },
        violet: { DEFAULT: "#7c3aed", ink: "#6d28d9", tint: "#ede9fe" },
      },
      fontSize: {
        micro: ["10px", { lineHeight: "1.4" }],
        caption: ["11px", { lineHeight: "1.5" }],
        label: ["12px", { lineHeight: "1.33" }],
        ui: ["13px", { lineHeight: "1.38" }],
        body: ["14px", { lineHeight: "1.43" }],
        "body-lg": ["16px", { lineHeight: "1.5" }],
        "body-xl": ["18px", { lineHeight: "1.56" }],
        subheading: ["20px", { lineHeight: "1.4", fontWeight: "500" }],
        "heading-sm": ["24px", { lineHeight: "1.33" }],
        heading: ["30px", { lineHeight: "1.38", fontWeight: "400" }],
        "heading-lg": ["36px", { lineHeight: "1.11", fontWeight: "500" }],
        display: ["48px", { lineHeight: "1", fontWeight: "500" }],
      },
      borderRadius: { input: "6px", btn: "8px", card: "12px", "card-lg": "16px", pill: "9999px" },
      boxShadow: {
        subtle: "0 1px 2px 0 rgba(0,0,0,0.05)",
        raise: "0 4px 6px -1px rgba(0,0,0,0.1), 0 2px 4px -2px rgba(0,0,0,0.1)",
        "inset-soft": "inset 0 2px 6px 0 rgba(0,0,0,0.2)",
        ring: "0 0 0 4px rgba(0,0,0,0.1)",
        float: "0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1)",
        overlay: "0 20px 20px 0 rgba(0,0,0,0.09)",
        focus: "0 0 0 3px #ffffff, 0 0 0 4px #000000",
      },
      maxWidth: { app: "1200px" },
      transitionTimingFunction: { "out-soft": "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    },
  },
  plugins: [],
};
