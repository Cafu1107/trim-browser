# Trim site: design

The landing page in this folder (`index.html`, `site.css`, `site.js`), served by GitHub Pages from `/docs`. This file is the source of truth for its look; if the CSS drifts from it, this file wins.

## Discovery

- **Artifact:** product landing page for a desktop app. Primary action: download the Windows installer.
- **Audience:** Windows users who find their browser heavy or full of ads; developers curious about an Electron browser.
- **Positioning:** technical and plain-spoken. A spec sheet, not an ad.
- **Adjectives:** lean, precise, honest, unhurried.
- **Essence:** measured, not marketed.

## Aesthetic and signature move

A product datasheet: paper, ink, hairline rules, mono labels, numbered figures with captions, and spec rows instead of feature cards.

**Signature move:** every screenshot is framed by printer's **trim marks** (crop marks), a direct reading of the name. They are the only ornament on the page.

## Typography

| Role | Face | Notes |
|---|---|---|
| Display | Archivo (variable, width 62–125%) | `font-stretch: 125%`, weight 800 for the one-word title; 112% / 700 for section heads and buttons |
| Body | IBM Plex Sans 400 / 600 | 17px, line-height 1.6 |
| Labels, values, captions | IBM Plex Mono 400 / 500 | 13–15px, tabular numerals |

Scale: ratio 1.25 from 16px (13, 16, 20, 25, 31, 39); the title is a separate `clamp(84px, 13vw, 176px)`. All fonts are self-hosted with latin and latin-ext subsets (Turkish needs latin-ext). Licenses in `fonts/`.

## Color (OKLCH)

| Token | Value | Role |
|---|---|---|
| `--bg` | `oklch(0.972 0.004 240)` | cool paper (deliberately not cream) |
| `--surface` | `oklch(0.993 0.002 240)` | kbd keys |
| `--fg` | `oklch(0.21 0.012 255)` | ink: text, rules, trim marks, code block |
| `--muted` | `oklch(0.47 0.012 255)` | labels, captions, rail text |
| `--rule` | `oklch(0.85 0.006 250)` | row separators |
| `--accent` | `oklch(0.7 0.185 45)` | signal orange: the download button only |
| `--accent-ink` | `oklch(0.5 0.16 42)` | link underlines, focus ring |
| `--mark` | `oklch(0.6 0.19 285)` | the app logo's violet, used on the logo and nowhere else |

60-30-10: paper / ink / orange. The violet stays in the logo so the site does not read as the default AI palette. The theme table's swatches show the app's real hex values.

Light only (`color-scheme: light`): the screenshots are dark, and they read as photographs on paper.

## Tokens

Spacing base 8 (4, 8, 12, 16, 24, 32, 48, 72, 112). Radius: 3px (keys, toggles) and 4px (buttons, code). No shadows; edges come from 1px ink or rule lines. Motion: 120ms ease-out color/background changes and a 1px press on the button; nothing animates on scroll.

## Layout

- Masthead: logo, document id ("Product datasheet · Rev. 0.2.0"), EN/TR switch, GitHub.
- Intro: 7 columns of title, lede and actions against a 4-column spec table; Fig. 1 full width.
- Every section is a "sheet": a 1px ink rule on top, a 4-column rail (heading + one note) and an 8-column body (tables, spec rows, figures).
- Under 960px everything stacks; under 640px spec rows put the label above the value and the theme table drops the Scheme column.

## Components

- **Button:** one primary (orange, ink border, ink text). Hover darkens, active moves 1px, focus shows a 2px paper + 2px orange ring. The footer repeats it as a quiet outlined button.
- **Links:** ink text with an orange underline that thickens on hover.
- **Language switch:** two toggle buttons with `aria-pressed`; English is in the HTML, Turkish is swapped in by `site.js`, picked from `navigator.language` or the saved choice.
- **Tables:** text left, values in mono with tabular numerals, 2px ink header rule, 1px rule rows.

## Accessibility

Skip link, visible focus on every control, 30px+ targets, alt text in both languages, table captions for screen readers, `lang` updated on switch, AA contrast (muted text ≈ 6:1 on paper, ink on orange ≈ 7:1). Meaning is never color only.

## Privacy

`Content-Security-Policy: default-src 'none'` with `'self'` for images, styles, fonts and scripts. No third-party requests, no analytics, `no-referrer`.

## Slop audit (2026-12-09)

Passed: no violet accent, no gradient text, no cream background, no Inter/Space Grotesk/Geist, no hero + three cards, no eyebrow chips, no numbered section markers (figures are numbered because they are referenced), no glass, no glow, no blob radius, no scroll animations, real product screenshots only. Checked rendered at 1440×900 and 390×844: no overflow, captions clear of the trim marks.

## App audit (2026-12-10)

The browser itself now follows the same rules. Night/Day accent is the signal orange (text on it picks dark or white ink by contrast); Advanced mode is tinted with the accent, not violet. Setup screen: the drifting colour blobs became four static trim marks in the corners, cards and the default-browser row are flat (inset line, no glow). New tab: the "ambient light" layer is gone. App icon and setup logo: flat violet, no gradient. Violet is left only in the logo, the private-window colours and the user-selectable accent presets / wallpapers.

## Changelog

- 2026-12-09: first version (v0.2.0 release).
- 2026-12-10: app audit: orange accent in the browser UI, no blobs/glows/gradients in setup, new tab and icon.
