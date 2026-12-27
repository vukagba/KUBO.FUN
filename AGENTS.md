<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->


## Mandatory KuboFun page theme standard

This is a release requirement for every new page and every page-level feature change. Do not treat theme support as optional polish or a follow-up task.

- Use the existing shared theme system in `app/components/ThemeProvider.tsx` and `useKuboTheme`; do not add a second theme provider, page-local theme state, or a separate theme toggle.
- Build on the existing shared application shell, navigation, and reusable controls. Reuse existing components before creating page-specific equivalents.
- Use the shared CSS theme tokens (`--background`, `--foreground`, `--surface`, `--border`, `--muted`, and `--accent`) or semantic shared component classes for theme-dependent surfaces, text, borders, inputs, dropdowns, dialogs, tables, and buttons.
- Do not hardcode dark-only backgrounds, white text, pale text, or dark input fills in a way that remains fixed in light mode. Avoid page-wide CSS overrides that fight the active theme. If a page needs custom styling, scope it under a named page class and define both themes.
- Theme changes must apply immediately when the existing theme toggle changes `html[data-theme]`; do not require a reload.
- Check all visible states in both themes: initial page, forms, validation/errors, disabled controls, dropdowns/popovers, dialogs, tables, empty states, and success/status messages. Preserve intentional semantic status colours and gold primary actions while maintaining readable contrast.
- Before marking a page complete, run the available checks and inspect the actual rendered page in both light and dark themes. Toggle between themes on the page and verify that every element updates. Do not claim visual verification if only source code or a build was inspected.
- Include the two-theme review in the page's acceptance checklist and PR description. A page is not complete while either theme has unreadable text, invisible borders, mismatched controls, or leftover styling from the other theme.
- Do not build or deploy to production without the user's explicit approval.
