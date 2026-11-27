---
version: alpha
name: Pazo Design System
description: Monochrome light/dark visual system with adaptive channel themes (WhatsApp emerald and Instagram deep raspberry) for Pazo, built on SSR TypeScript, Tailwind CSS 3.4, and semantic --pazo-* CSS custom properties.
omitted:
  - section: spacing
    reason: Spacing is defined per component in public/css/pazo.css and Tailwind default utilities without a named shared spacing token scale.
  - section: rounded
    reason: Border radii are declared directly on selectors in public/css/pazo.css without named radius tokens.
colors:
  primary: "#141415"
  bg: "#f7f7f8"
  panel: "#ffffff"
  soft: "#f0f0f2"
  text: "#141415"
  muted: "#595960"
  line: "#d4d4d8"
  control-line: "#8c8c94"
  accent: "#141415"
  accent-soft: "#ebebee"
  accent-line: "#8c8c94"
  on-accent: "#ffffff"
  danger: "#b42334"
  danger-line: "#c9606d"
  success-line: "#3c7a5c"
  warning: "#7c4f08"
  warning-line: "#b07d24"
  warning-soft: "#fff5d9"
  whatsapp-accent: "#1f6b4b"
  whatsapp-accent-soft: "#dff0e7"
  whatsapp-accent-line: "#64967d"
  instagram-accent: "#a6245b"
  instagram-accent-soft: "#f6e1ea"
  instagram-accent-line: "#c47697"
typography:
  sans:
    fontFamily: Plus Jakarta Sans
  hero:
    fontFamily: Plus Jakarta Sans
    fontSize: 48px
    fontWeight: 650
    lineHeight: 1.13
    letterSpacing: -0.04em
  heading-page:
    fontFamily: Plus Jakarta Sans
    fontSize: 25px
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: -0.03em
  heading-section:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: 650
    lineHeight: 1.4
  heading-card:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: 650
    lineHeight: 1.5
  body:
    fontFamily: Plus Jakarta Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.75
  label:
    fontFamily: Plus Jakarta Sans
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.5
  hint:
    fontFamily: Plus Jakarta Sans
    fontSize: 11px
    fontWeight: 400
    lineHeight: 1.6
---

# Pazo Design System

## Overview

Pazo is a multi-business WhatsApp and Instagram AI operations platform. Its aesthetic direction is clean, precise, and corporate-technical: a strict monochrome black-and-white foundation (in both light and dark modes) that dynamically adapts to subtle tinted neutrals and mature solid accents whenever the user enters a specific communication channel context.

## Colors

Semantic tokens in `public/css/pazo.css` govern every surface, border, text role, and feedback state, mirrored into Tailwind via `pazo-*` utilities in `tailwind.config.cjs`.

- Keep the default canvas and neutral surfaces strictly monochrome (`bg`, `panel`, `soft`, `text`, `muted`, `line`, `control-line`) outside channel contexts.
- Apply adaptive channel palettes via `[data-channel="<channel>"]` (scoped to `<main>` content, page-level overlays, framing borders of the sidebar/header/support panel, and active/channel sidebar navigation items on dedicated channel views such as Conversas, Conexões, and active Atendimento por IA tabs — while keeping the sidebar, header, support panel/launcher, and global shell modals strictly neutral) and `[data-channel-theme="<channel>"]` (scoped locally on mixed-channel surfaces such as the Simulator, channel badges, tabs, and connection rows).
- Keep channel tints subtle on surfaces (`bg`, `panel`, `soft`, `line`) and express brand recognition through mature solid accents—never background gradients or neon fills.
- Preserve WCAG contrast across all six combinations (Neutral, WhatsApp, and Instagram in both light and dark modes): body text and muted copy >= 4.5:1, primary button labels >= 4.5:1, and interactive control borders (`--pazo-control-line`) >= 3:1 against `--pazo-panel`.
- Reserve `danger`, `warning`, and `success-line` strictly for semantic status feedback paired with explicit text or icons.

## Themes

The default YAML tokens represent the monochrome light theme (`:root`). Dark mode is controlled exclusively via `.dark` on `<html>` (`:root.dark`). Channel contexts override the same semantic `--pazo-*` tokens without changing the light/dark polarity.

| Token | Neutral Light | Neutral Dark | WhatsApp Light | WhatsApp Dark | Instagram Light | Instagram Dark |
| --- | --- | --- | --- | --- | --- | --- |
| `--pazo-bg` | `#f7f7f8` | `#0e0e10` | `#f3f7f5` | `#0c120f` | `#f8f4f6` | `#130d10` |
| `--pazo-panel` | `#ffffff` | `#161618` | `#fbfdfc` | `#121a16` | `#fdfbfc` | `#1a1216` |
| `--pazo-soft` | `#f0f0f2` | `#212124` | `#e7f0eb` | `#1b2721` | `#f2e8ed` | `#271b21` |
| `--pazo-text` | `#141415` | `#f4f4f5` | `#121916` | `#eef5f1` | `#1a1216` | `#f7eff3` |
| `--pazo-muted` | `#595960` | `#a1a1aa` | `#4b5e55` | `#9bb3a7` | `#634d57` | `#b89da9` |
| `--pazo-line` | `#d4d4d8` | `#2b2b30` | `#c8dad0` | `#25362d` | `#decad4` | `#38252f` |
| `--pazo-control-line` | `#8c8c94` | `#656570` | `#729182` | `#537765` | `#967585` | `#805a6e` |
| `--pazo-accent` | `#141415` | `#f4f4f5` | `#1f6b4b` | `#78cfa6` | `#a6245b` | `#ef87b4` |
| `--pazo-accent-soft` | `#ebebee` | `#26262b` | `#dff0e7` | `#1b3328` | `#f6e1ea` | `#361a27` |
| `--pazo-accent-line` | `#8c8c94` | `#45454d` | `#64967d` | `#3d6b56` | `#c47697` | `#7a405b` |
| `--pazo-on-accent` | `#ffffff` | `#141415` | `#ffffff` | `#0c1a14` | `#ffffff` | `#1f0b14` |

## Typography

All surfaces use the variable **Plus Jakarta Sans** (`wght@400..800`) with root font smoothing enabled on `<html>`.

- Apply `font-variant-numeric: tabular-nums` on prices, quotas, calendars, counters, and numeric tables.
- Enforce `font-size: 16px` on text inputs and textareas below `860px` to prevent involuntary iOS Safari page zoom.

## Layout

- **Dashboard shell:** Fixed collapsible left sidebar, top page header, scrollable main content container, and optional right-hand support drawer.
- **Chat workspace (`#viewChat`):** Full-bleed container-query layout (`container-type: inline-size`) adapting between 2-column and 3-column layouts without page padding.
- **Public pages:** Centered container layout collapsing cleanly at `1100px`, `860px`, and `600px`.

## Elevation & Depth

- Inside `.pazo-dashboard`, content cards and panels remain flat (`box-shadow: none`) and establish depth through crisp `1px` borders (`--pazo-line`) and subtle canvas/panel contrast.
- Reserve `--pazo-shadow` for floating overlays (`pazo-popover`, `pazo-account-menu`, `pazo-header-popover`, `pazo-support-launcher`, and hero product preview).

## Components

- **Buttons:** `.pazo-primary` for the single primary action per view, `.pazo-secondary` for peer actions, `.pazo-text-button` for inline actions, and `.pazo-icon-button` for square controls (with `aria-label`).
- **Channel Indicators:** `.pazo-channel-pill` combined with `data-channel-theme="<channel>"` renders compact, contrast-verified channel badges on mixed-channel views (Overview, CRM, connection lists).
- **Cards, Controls & Dialogs:** `.pazo-card`, `.pazo-section-head`, `.pazo-save-bar`, `.pazo-field`, `.pazo-control` / `.pazo-popover`, and native `<dialog>` elements (`.pazo-confirm-dialog`, `.pazo-tracking-dialog`).
- **Brand Assets:** `.pazo-brand-mark` and `.pazo-brand-name` render `currentColor` SVG masks so they adapt automatically to light, dark, and channel-tinted themes.

## Do's and Don'ts

- **Do** author UI using semantic `--pazo-*` custom properties or `pazo-*` Tailwind utilities so light, dark, and channel themes stay synchronized automatically.
- **Do** extend future channels by adding a new `[data-channel="<name>"], [data-channel-theme="<name>"]` light + `:root.dark` token block in `public/css/pazo.css`.
- **Do** preserve `prefers-reduced-motion: reduce` overrides and visible `:focus-visible` outlines on every interactive element.
- **Don't** use background gradients, neon glows, or decorative shadows inside dashboard panels.
- **Don't** hardcode raw colors (`bg-white`, `dark:bg-[#171717]`, hex literals) where a semantic `pazo-*` token exists.
- **Don't** mix `prefers-color-scheme` dark overrides alongside `.dark`; theme polarity is strictly class-based on `<html>`.
