---
applyTo: "app/**/*.tsx,app/**/*.css"
---

# KuboFun page implementation requirements

For every new page or page-level change:

1. Use the existing `app/components/ThemeProvider.tsx` / `useKuboTheme` and shared AppShell. Never create a page-local theme system or a second toggle.
2. Reuse shared components and semantic theme tokens: `--background`, `--foreground`, `--surface`, `--border`, `--muted`, and `--accent`.
3. Do not leave fixed dark backgrounds, white/pale text, dark input fills, borders, dropdowns, dialogs, or tables in light mode. Define both theme appearances for any page-specific styling.
4. Theme switching must update the page immediately through the existing `html[data-theme]` attribute, without reload.
5. Review the actual rendered page in both light and dark modes. Toggle themes and inspect forms, buttons, dropdowns, popovers, dialogs, validation/error states, empty states, tables, disabled controls, and success states.
6. Do not call a page complete or visually verified based only on source review or a successful build. Record the actual two-theme inspection in the PR checklist.
7. No production build/deployment without the user's explicit approval.
