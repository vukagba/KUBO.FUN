# KuboFun Frontend Theme Standard

This standard applies to every new page and every page-level feature change.

## Shared system

- Use the existing `ThemeProvider` and `useKuboTheme` from `app/components/ThemeProvider.tsx`.
- Keep the existing `AppShell`, navigation, and shared controls. Do not create another theme provider or page-local theme toggle.
- Use the shared CSS variables `--background`, `--foreground`, `--surface`, `--border`, `--muted`, and `--accent` for theme-dependent styling.
- Prefer shared semantic component classes over one-off hardcoded colors.

## Required behavior

- Dark mode: correct navy backgrounds, readable text, visible borders, consistent controls.
- Light mode: light surfaces, dark readable text, visible borders, consistent controls, and no leftover dark-only styling.
- Theme switching: the page must update immediately when `html[data-theme]` changes; no reload.
- Reuse: use existing KuboFun components and theme tokens before writing page-specific styles.

## Required review before completion

Inspect the actual rendered page in both themes and switch themes while the page is open. Review the page shell, headings, body text, cards, form fields, buttons, dropdowns, popovers, dialogs, tables, empty states, validation/error states, disabled states, and success/status messages. Preserve semantic status colours and gold primary actions while maintaining contrast.

A page is not complete if either theme contains unreadable text, invisible borders, inconsistent controls, or styling left over from the other theme. A source review or successful build alone is not visual verification. Record the two-theme inspection in the PR checklist.

Production builds and deployments still require the user's explicit approval.
