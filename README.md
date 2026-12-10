# APEX QUANT | Triple-Lock Institutional Trading Office

A self-contained algorithmic trading dashboard with a 4-agent AI quant architecture.

## Quick Start

```bash
# Option 1: Python (built-in)
npm start                      # or: python -m http.server 8080

# Option 2: Node
npm run serve:node             # or: npx serve -l 8080 .
```

Then open: **http://localhost:8080/apex_quant_7_agent_constellation_institutional_office_v4_0.html**

> The app also works by double-clicking the HTML file directly — the local
> server is only needed for MT5 bridge CORS support.

## Project Structure

```
Apex Quant Folder/
├── apex_quant_7_agent_constellation_institutional_office_v4_0.html   # The entire application (UI + logic)
├── package.json                     # npm scripts for serving
├── README.md
├── vendor/js/                       # Vendored JS libraries (offline-capable)
│   ├── tailwind.3.4.17.js           # Tailwind CSS Play CDN build
│   └── chart.umd.4.4.1.min.js       # Chart.js
├── assets/
│   └── fonts/                       # Self-hosted Google Fonts (latin subset)
│       ├── fonts-local.css          # @font-face rules pointing at local woff2
│       ├── Inter-*.woff2            # Inter 400/500/600/700
│       └── JetBrainsMono-*.woff2    # JetBrains Mono 400/500/600/700
├── config/                          # (reserved for user configs)
├── docs/                            # (reserved for documentation)
├── tests/                           # (reserved for tests)
└── icons/                           # (reserved for icons)
```

## Architecture

**Triple-Lock quant pipeline** — 4 agents must agree before any trade fires:

| Agent       | Role                                        |
|-------------|---------------------------------------------|
| RegimeBot   | Market regime detection                     |
| FlowSpec    | Order-flow / liquidity analysis             |
| Sniper-X    | Entry timing & precision strikes            |
| CRO-Boss    | Chief Risk Officer — final veto authority   |

**Key systems:**
- **Data feeds**: Binance REST API (live), MT5/Exness bridge (configurable)
- **AI orchestrator**: 6 providers — Felo, OpenAI, Gemini, Anthropic, OpenRouter, Custom
- **Paper trading simulator**: kill switch at −1.5% daily drawdown, 0.5R breakeven lock
- **Execution**: VWAP-anchored post-only limit orders
- **Persistence**: localStorage (no backend required)

## Offline / Air-Gapped Use

All third-party assets are vendored locally (`vendor/`, `assets/fonts/`), so the
UI loads with zero internet. Only live market data and AI provider calls need
network access.
