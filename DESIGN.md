# Warm Paper Editorial

Chosen design for the QMS Recurring Agent public website and dashboard, selected 2026-12-27 as proposal C.

## Palette

- Paper `#F6F1E7`
- Ink `#1E1B16`
- Muted brown `#6B6254`
- Olive `#4F6B30`
- Deep olive `#253B1A`
- Sand `#C9B48A`

## Type

- Instrument Serif for headlines
- Instrument Sans for body
- IBM Plex Mono for labels, addresses, and figures

All three families are SIL Open Font License 1.1.

## Branding

The dashboard uses the same logo mark and favicon as the public website: a deep-olive rounded square with the recurring-cycle mark.

QMS and WQMS token icons use the official QMS Network mark from the verified `@QMSNetwork` profile, bundled locally as `apps/dashboard/public/qms-token.png`.

## Layout

Magazine layout with a ruled navbar, large serif headlines, a slightly tilted plan receipt, a ruled band of live figures, numbered steps, and a deep-olive closing call to action.

The dashboard uses the same paper, type, olive controls, ruled navbar, and ruled figure band. Plans and activity appear only for the connected wallet.

## Motion

Headline lines rise in sequence, the receipt settles, receipt ticks fill in, steps fade in on scroll, and buttons shift slightly on hover. `prefers-reduced-motion` disables these animations.

## Live figures

Homepage counters read QMS Testnet 2 through `/api/stats`. Chain ID 19480 is shown as a network fact. Receipt tick counts are an illustrative LMS model, not user totals.

Dashboard figures show the connected wallet’s active plans, due plans, keeper status, and QMS balance.
