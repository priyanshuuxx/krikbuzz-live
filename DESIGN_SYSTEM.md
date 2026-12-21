# Krikbuzz Live design system

## Product direction

Krikbuzz Live uses a light editorial sports-media language: a navy masthead, paper-coloured canvas, white score surfaces, strong condensed score typography, and restrained green live-state cues. The interface is intentionally closer to a match-day desk than a generic analytics dashboard.

## Palette

| Role | Value |
| --- | --- |
| Navy masthead and primary headings | `#14283F` |
| Cricket green / live state | `#087F5B` |
| Green hover / action emphasis | `#066649` |
| Page canvas | `#F5F6F2` |
| Surface | `#FFFFFF` |
| Body text | `#182230` |
| Secondary text | `#64748B` |
| Borders | `#E2E6E3` |
| Wicket / urgent state | `#C93636` |
| Warning / extras | `#B7791F` |
| Boundary / four and six | `#2563EB` |

## Type and layout

- `Barlow Condensed` carries score numerals and section headlines.
- `Inter` carries navigation, body copy, controls, and labels.
- Monospaced numerals are used for sequence IDs, over values, and compact stats.
- The primary grid collapses at 850px; the score strip, tabs, tables, chat, and assistant remain usable at 320px.
- Motion is deliberately quiet and is disabled for users who prefer reduced motion.

## Component decisions

- The score hero prioritizes teams, total, wickets, overs, current run rate, and the current-over ball sequence.
- Commentary uses a timeline with outcome colours: neutral delivery, blue boundary, and red wicket.
- Scorecard details use semantic batting and bowling tables populated from the persisted match snapshot.
- Analysis is limited to values available from live state: run rate, boundaries, wickets, and extras.
- Predictions, fan chat, and Ask the Match retain the existing API and authentication flows.
- The original SVG mark combines a typographic K, cricket seam, and ball/wicket cue; it is reused in the nav, PWA manifest, and favicon surface.

## Accessibility

Interactive controls have visible focus rings, tabs expose `role="tab"` and `aria-selected`, the account button has an accessible label, tables use header cells, and reduced-motion preferences are respected. Colour is supported by labels and structure rather than being the sole signal.

## Visual review

Baseline and post-change browser reviews were captured at 390px and 1440px, with responsive overflow checks across 320, 375, 390, 430, 768, 1024, and 1440px. The final review checks document width against viewport width and keeps the mobile layout within the viewport.
