
    (function () {
      'use strict';

      /* =====================================================
         1. DETERMINISTIC STORE & STATE MACHINE
         ===================================================== */
      const INITIAL_EQUITY = 100000;
      const KILL_SWITCH_PCT = -1.5; // -1.5% daily drawdown halt

      const AGENTS_DEF = [
        {
          id: 'regimebot',
          name: 'RegimeBot',
          role: 'Agent 1 • Multi-TF Regime',
          color: '#00f0ff',
          desk: { left: 16, top: 44 },
          center: { left: 34, top: 42 },
          desc: 'Classifies Trend, Mean-Revert, and Compression regimes across 1m/5m/1h structure using EMA(20) slope and Bayesian probability.'
        },
        {
          id: 'macropulse',
          name: 'MacroPulse',
          role: 'Agent 2 • Macro & Session',
          color: '#38bdf8',
          desk: { left: 50, top: 44 },
          center: { left: 45, top: 38 },
          desc: 'Monitors liquidity sessions, funding/rates skew, and news blackout windows before allowing directional exposure.'
        },
        {
          id: 'flowspec',
          name: 'FlowSpec',
          role: 'Agent 3 • LOB / CVD Flow',
          color: '#00ff9d',
          desk: { left: 84, top: 44 },
          center: { left: 66, top: 42 },
          desc: 'Evaluates order-book imbalance, bid/ask spread cap, and Cumulative Volume Delta (CVD) impulse alignment.'
        },
        {
          id: 'liqhunter',
          name: 'LiqHunter',
          role: 'Agent 4 • FVG & Liquidity',
          color: '#a855f7',
          desk: { left: 9, top: 136 },
          center: { left: 32, top: 122 },
          desc: 'Detects Fair Value Gaps (FVGs), equal-high/low liquidity sweeps, and RSI extreme reversion zones.'
        },
        {
          id: 'whalenet',
          name: 'WhaleNet',
          role: 'Agent 5 • Whale / Gamma IV',
          color: '#ff00e5',
          desk: { left: 91, top: 136 },
          center: { left: 68, top: 122 },
          desc: 'Tracks large notional prints, ATR(14) volatility expansion, and implied volatility / gamma regime shifts.'
        },
        {
          id: 'sniperx',
          name: 'Sniper-X',
          role: 'Agent 6 • VWAP Post-Only',
          color: '#ffb800',
          desk: { left: 30, top: 200 },
          center: { left: 42, top: 146 },
          desc: 'Verifies VWAP execution location, slippage/spread discipline, and clean maker/post-only entry timing.'
        },
        {
          id: 'croboss',
          name: 'CRO-Boss',
          role: 'Agent 7 • 0.5R Risk & Veto',
          color: '#ff3366',
          desk: { left: 70, top: 200 },
          center: { left: 58, top: 146 },
          desc: 'Enforces unanimous 7/7 confluence, 0.5R per-trade risk budget, news blackout lockouts, and the -1.5% daily kill switch.'
        }
      ];

      const PRESETS = {
        strict: { prob: 82, atr: 1.45, rsiLow: 26, rsiHigh: 74, spread: 0.02, ema: 21 },
        balanced: { prob: 72, atr: 1.25, rsiLow: 32, rsiHigh: 68, spread: 0.03, ema: 20 },
        scalper: { prob: 65, atr: 1.10, rsiLow: 36, rsiHigh: 64, spread: 0.05, ema: 14 }
      };

      // Seeded PRNG for deterministic simulation when offline or for XAUUSD
      function createSeededRng(seed) {
        let s = seed >>> 0;
        return function next() {
          s = (1664525 * s + 1013904223) >>> 0;
          return s / 4294967296;
        };
      }
      const rng = createSeededRng(20261204);

      const Store = {
        activeSymbol: 'BTCUSDT',
        selectedAgentId: 'regimebot',
        activePreset: 'balanced',
        thresholds: { ...PRESETS.balanced },
        newsBlackout: false,
        killSwitchTripped: false,
        autopilot: false,
        fxEnabled: true,
        chartOverlay: 'all', // 'all' | 'atr'
        auditFilter: 'ALL',  // 'ALL' | 'LONG' | 'SHORT' | 'BLOCKED'
        broker: {
          mode: 'paper', // 'paper' | 'webhook'
          feedMode: 'hybrid', // 'hybrid' | 'sim_only'
          webhookUrl: ''
        },
        ai: {
          provider: 'local', // 'local' | 'openai_compat'
          endpoint: '',
          model: 'gpt-4o-mini',
          apiKey: '' // kept strictly in session memory
        },
        portfolio: {
          equity: INITIAL_EQUITY,
          startOfDayEquity: INITIAL_EQUITY,
          realizedPnl: 0,
          wins: 0,
          losses: 0,
          grossProfit: 0,
          grossLoss: 0,
          trades: []
        },
        markets: {
          BTCUSDT: { price: 96420.5, prevPrice: 96380.0, spreadPct: 0.015, atrRatio: 1.34, rsi: 44, cvd: 18.4, fvgBias: 'BULL', ivRank: 58, liveWs: false, history: [] },
          XAUUSD:  { price: 2742.8,  prevPrice: 2741.2,  spreadPct: 0.022, atrRatio: 1.28, rsi: 51, cvd: 9.2,  fvgBias: 'BULL', ivRank: 46, liveWs: false, history: [] },
          XRPUSDT: { price: 2.3840,  prevPrice: 2.3790,  spreadPct: 0.024, atrRatio: 1.31, rsi: 31, cvd: 22.1, fvgBias: 'BULL', ivRank: 64, liveWs: false, history: [] },
          ETHUSDT: { price: 3645.2,  prevPrice: 3649.0,  spreadPct: 0.018, atrRatio: 1.29, rsi: 56, cvd: -6.4, fvgBias: 'BEAR', ivRank: 52, liveWs: false, history: [] }
        },
        lastEvaluation: null,
        auditLogs: [], // structured entries { id, timestamp, symbol, status, direction, consensusCount, votes[], reason, pnlDelta }
        chatHistory: [
          {
            sender: 'CRO-Boss',
            badge: 'RISK & VETO',
            text: 'Triple-Lock v3.0 online. Every trade requires 7/7 unanimous agent alignment, ATR(14) expansion, spread cap compliance, no news blackout, and respects 0.5R sizing + a -1.5% daily kill switch.'
          }
        ]
      };

      // Seed initial chart history per symbol
      Object.keys(Store.markets).forEach((sym) => {
        const m = Store.markets[sym];
        let p = m.price * (1 - (rng() - 0.5) * 0.006);
        for (let i = 0; i < 36; i++) {
          const step = (rng() - 0.48) * m.price * 0.0012;
          p = Math.max(0.0001, p + step);
          m.history.push({
            t: new Date(Date.now() - (36 - i) * 5000).toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' }),
            price: Number(p.toFixed(sym === 'XRPUSDT' ? 4 : 2)),
            atr: Number((m.price * 0.0015 * (0.85 + rng() * 0.5)).toFixed(sym === 'XRPUSDT' ? 5 : 2))
          });
        }
        m.price = m.history[m.history.length - 1].price;
        m.prevPrice = m.history[m.history.length - 2].price;
      });

      /* =====================================================
         2. MARKET FEED (BINANCE PUBLIC WS + SEEDED SIM)
         ===================================================== */
      let wsSocket = null;
      let wsReconnectTimer = null;

      function recordMarketTick(sym, newPrice, isLiveWs) {
        const m = Store.markets[sym];
        if (!m || !Number.isFinite(newPrice) || newPrice <= 0) return;

        m.prevPrice = m.price;
        m.price = Number(newPrice.toFixed(sym === 'XRPUSDT' ? 4 : 2));
        m.liveWs = Boolean(isLiveWs);

        const pctMove = m.prevPrice > 0 ? ((m.price - m.prevPrice) / m.prevPrice) * 100 : 0;
        // Update derived intraday telemetry deterministically + bounded noise
        m.rsi = Math.max(15, Math.min(85, Number((m.rsi + pctMove * 18 + (rng() - 0.5) * 2.2).toFixed(1))));
        m.cvd = Number(Math.max(-50, Math.min(50, m.cvd + pctMove * 45 + (rng() - 0.49) * 3.5)).toFixed(1));
        m.atrRatio = Number(Math.max(0.85, Math.min(2.1, m.atrRatio + Math.abs(pctMove) * 0.35 + (rng() - 0.5) * 0.04)).toFixed(2));
        if (!isLiveWs) {
          m.spreadPct = Number(Math.max(0.01, Math.min(0.09, m.spreadPct + (rng() - 0.5) * 0.006)).toFixed(3));
        }
        m.fvgBias = m.cvd >= 4 ? 'BULL' : m.cvd <= -4 ? 'BEAR' : 'NEUTRAL';

        const atrAbs = Number((m.price * 0.0014 * m.atrRatio).toFixed(sym === 'XRPUSDT' ? 5 : 2));
        m.history.push({
          t: new Date().toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' }),
          price: m.price,
          atr: atrAbs
        });
        if (m.history.length > 60) m.history.shift();
      }

      function connectBinanceWebSocket() {
        if (Store.broker.feedMode === 'sim_only') {
          Object.keys(Store.markets).forEach((k) => { Store.markets[k].liveWs = false; });
          updateFeedStatusBadge();
          return;
        }
        if (typeof WebSocket === 'undefined') return;
        if (wsSocket && (wsSocket.readyState === WebSocket.OPEN || wsSocket.readyState === WebSocket.CONNECTING)) {
          return;
        }

        try {
          // Combined stream for BTCUSDT, ETHUSDT, XRPUSDT miniTicker + bookTicker
          const streams = [
            'btcusdt@miniTicker',
            'ethusdt@miniTicker',
            'xrpusdt@miniTicker',
            'btcusdt@bookTicker',
            'ethusdt@bookTicker',
            'xrpusdt@bookTicker'
          ].join('/');

          wsSocket = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`);

          wsSocket.onopen = () => {
            updateFeedStatusBadge();
          };

          wsSocket.onmessage = (event) => {
            try {
              const payload = JSON.parse(event.data);
              const d = payload && payload.data;
              if (!d || !d.s) return;
              const sym = d.s.toUpperCase();
              if (!Store.markets[sym]) return;

              if (d.e === '24hrMiniTicker' && d.c) {
                recordMarketTick(sym, parseFloat(d.c), true);
                renderTickerStrip(sym, mDeltaDirection(sym));
                if (sym === Store.activeSymbol) {
                  updateChartAndEvaluation();
                }
              } else if (d.e === 'bookTicker' && d.b && d.a) {
                const bid = parseFloat(d.b);
                const ask = parseFloat(d.a);
                if (bid > 0 && ask >= bid) {
                  const mid = (bid + ask) / 2;
                  const spreadPct = ((ask - bid) / mid) * 100;
                  Store.markets[sym].spreadPct = Number(Math.max(0.005, spreadPct).toFixed(3));
                  if (sym === Store.activeSymbol) updateGateBadges();
                }
              }
            } catch (_) {
              // Ignore malformed frame
            }
          };

          wsSocket.onerror = () => {
            ['BTCUSDT', 'ETHUSDT', 'XRPUSDT'].forEach((s) => { Store.markets[s].liveWs = false; });
            updateFeedStatusBadge();
          };

          wsSocket.onclose = () => {
            ['BTCUSDT', 'ETHUSDT', 'XRPUSDT'].forEach((s) => { Store.markets[s].liveWs = false; });
            updateFeedStatusBadge();
            if (Store.broker.feedMode !== 'sim_only') {
              clearTimeout(wsReconnectTimer);
              wsReconnectTimer = setTimeout(connectBinanceWebSocket, 6000);
            }
          };
        } catch (_) {
          updateFeedStatusBadge();
        }
      }

      function mDeltaDirection(sym) {
        const m = Store.markets[sym];
        if (!m) return 0;
        return m.price >= m.prevPrice ? 1 : -1;
      }

      function runSimulatedTickCycle() {
        Object.keys(Store.markets).forEach((sym) => {
          const m = Store.markets[sym];
          if (Store.broker.feedMode === 'hybrid' && m.liveWs) return;
          const vol = sym === 'XAUUSD' ? 0.00055 : sym === 'XRPUSDT' ? 0.0016 : 0.00085;
          const drift = Math.sin(Date.now() / 17000 + sym.length) * vol * 0.25;
          const deltaPct = (rng() - 0.495) * vol * 2 + drift;
          recordMarketTick(sym, m.price * (1 + deltaPct), false);
          renderTickerStrip(sym, mDeltaDirection(sym));
        });
        updateChartAndEvaluation();
      }

      /* =====================================================
         3. 7-AGENT TRIPLE-LOCK CONSENSUS & RISK ENGINE
         ===================================================== */
      function computeEMA(values, period) {
        if (!values.length) return 0;
        const k = 2 / (period + 1);
        let ema = values[0];
        for (let i = 1; i < values.length; i++) {
          ema = values[i] * k + ema * (1 - k);
        }
        return ema;
      }

      function computeVWAP(history) {
        if (!history.length) return 0;
        let sumPV = 0;
        let sumV = 0;
        history.forEach((pt, idx) => {
          const volWeight = 1 + (idx % 5) * 0.25;
          sumPV += pt.price * volWeight;
          sumV += volWeight;
        });
        return sumV > 0 ? sumPV / sumV : history[history.length - 1].price;
      }

      function evaluateSevenAgents(symbol, executeTrade = false) {
        const m = Store.markets[symbol];
        const t = Store.thresholds;
        const prices = m.history.map((h) => h.price);
        const ema = computeEMA(prices, t.ema || 20);
        const vwap = computeVWAP(m.history);
        const priceAboveEma = m.price >= ema;
        const priceAboveVwap = m.price >= vwap;

        // Regime classification
        const atrPass = m.atrRatio >= t.atr;
        const spreadPass = m.spreadPct <= t.spread;
        const regimeName = atrPass
          ? (priceAboveEma ? 'TREND-EXPANSION' : 'BEAR-EXPANSION')
          : 'LOW-VOL-COMPRESSION';

        const rawProb = Math.min(
          96,
          Math.max(
            52,
            Math.round(
              64 +
              Math.abs(m.cvd) * 0.45 +
              (m.atrRatio - 1) * 22 +
              (m.rsi <= t.rsiLow || m.rsi >= t.rsiHigh ? 8 : 0)
            )
          )
        );
        const probPass = rawProb >= t.prob;

        // Candidate direction from structural + flow + RSI cues
        let candidateDir = 'FLAT';
        if (priceAboveEma && m.cvd > 1.5 && m.rsi < t.rsiHigh) {
          candidateDir = 'LONG';
        } else if (!priceAboveEma && m.cvd < -1.5 && m.rsi > t.rsiLow) {
          candidateDir = 'SHORT';
        } else if (m.rsi <= t.rsiLow && m.cvd >= 0) {
          candidateDir = 'LONG';
        } else if (m.rsi >= t.rsiHigh && m.cvd <= 0) {
          candidateDir = 'SHORT';
        }

        // Individual votes for all 7 agents
        const votes = AGENTS_DEF.map((agent) => {
          let vote = 'FLAT';
          let conf = rawProb;
          let pass = true;
          let reason = 'Aligned';

          if (agent.id === 'regimebot') {
            pass = probPass;
            vote = candidateDir;
            conf = rawProb;
            reason = pass
              ? `${regimeName} (${rawProb}% >= ${t.prob}%)`
              : `Regime prob ${rawProb}% < ${t.prob}%`;
          } else if (agent.id === 'macropulse') {
            pass = !Store.newsBlackout;
            vote = pass ? candidateDir : 'FLAT';
            conf = pass ? Math.min(94, rawProb - 2) : 0;
            reason = pass ? 'Session open • No macro blackout' : 'BLOCKED: News Blackout active';
          } else if (agent.id === 'flowspec') {
            const cvdAligned = (candidateDir === 'LONG' && m.cvd > 0) || (candidateDir === 'SHORT' && m.cvd < 0);
            pass = spreadPass && cvdAligned && candidateDir !== 'FLAT';
            vote = pass ? candidateDir : 'FLAT';
            conf = Math.min(95, Math.max(40, Math.round(62 + Math.abs(m.cvd) * 0.7)));
            if (!spreadPass) reason = `Spread ${m.spreadPct.toFixed(3)}% > ${t.spread.toFixed(3)}%`;
            else if (!cvdAligned) reason = `CVD ${m.cvd} not aligned with ${candidateDir}`;
            else reason = `CVD ${m.cvd > 0 ? '+' : ''}${m.cvd} • Spread OK`;
          } else if (agent.id === 'liqhunter') {
            const fvgAligned =
              (candidateDir === 'LONG' && (m.fvgBias === 'BULL' || m.rsi <= t.rsiLow)) ||
              (candidateDir === 'SHORT' && (m.fvgBias === 'BEAR' || m.rsi >= t.rsiHigh));
            pass = fvgAligned && candidateDir !== 'FLAT';
            vote = pass ? candidateDir : 'FLAT';
            conf = Math.min(92, Math.max(45, Math.round(65 + Math.abs(50 - m.rsi) * 0.8)));
            reason = pass
              ? `FVG ${m.fvgBias} • RSI ${m.rsi} (${t.rsiLow}/${t.rsiHigh})`
              : `No FVG/RSI trigger (RSI ${m.rsi})`;
          } else if (agent.id === 'whalenet') {
            pass = atrPass && candidateDir !== 'FLAT';
            vote = pass ? candidateDir : 'FLAT';
            conf = Math.min(95, Math.max(45, Math.round(60 + m.atrRatio * 18)));
            reason = pass
              ? `ATR(14) ${m.atrRatio.toFixed(2)}x >= ${t.atr.toFixed(2)}x • IV ${m.ivRank}%`
              : `ATR ${m.atrRatio.toFixed(2)}x < ${t.atr.toFixed(2)}x`;
          } else if (agent.id === 'sniperx') {
            const vwapAligned =
              (candidateDir === 'LONG' && priceAboveVwap) ||
              (candidateDir === 'SHORT' && !priceAboveVwap);
            pass = vwapAligned && spreadPass && candidateDir !== 'FLAT';
            vote = pass ? candidateDir : 'FLAT';
            conf = Math.min(93, Math.max(48, Math.round(68 + (vwapAligned ? 14 : -10))));
            reason = pass
              ? `Post-Only ${priceAboveVwap ? 'Above' : 'Below'} VWAP (${vwap.toFixed(2)})`
              : `VWAP location mismatch (${vwap.toFixed(2)})`;
          } else if (agent.id === 'croboss') {
            pass = !Store.killSwitchTripped && !Store.newsBlackout;
            vote = pass ? candidateDir : 'FLAT';
            conf = pass ? Math.min(96, Math.round((rawProb + 80) / 2)) : 0;
            if (Store.killSwitchTripped) reason = 'VETO: Daily -1.5% Kill Switch tripped';
            else if (Store.newsBlackout) reason = 'VETO: News Blackout enabled';
            else reason = '0.5R risk budget & kill-switch clear';
          }

          return {
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            color: agent.color,
            vote,
            conf,
            pass,
            reason
          };
        });

        const longCount = votes.filter((v) => v.vote === 'LONG' && v.pass).length;
        const shortCount = votes.filter((v) => v.vote === 'SHORT' && v.pass).length;
        const unanimousLong = longCount === 7;
        const unanimousShort = shortCount === 7;
        const unanimousDirection = unanimousLong ? 'LONG' : unanimousShort ? 'SHORT' : null;
        const consensusCount = Math.max(longCount, shortCount);

        let status = 'BLOCKED';
        let finalDirection = 'FLAT';
        let summaryReason = '';

        if (Store.killSwitchTripped) {
          status = 'BLOCKED';
          summaryReason = 'Kill Switch (-1.5% daily DD) active';
        } else if (Store.newsBlackout) {
          status = 'BLOCKED';
          summaryReason = 'News Blackout window active';
        } else if (unanimousDirection) {
          status = unanimousDirection;
          finalDirection = unanimousDirection;
          summaryReason = `7/7 UNANIMOUS ${unanimousDirection} • ${regimeName}`;
        } else {
          status = 'BLOCKED';
          const failed = votes.filter((v) => !v.pass).map((v) => `${v.agentName}: ${v.reason}`);
          summaryReason = `${consensusCount}/7 aligned — ${failed.slice(0, 2).join(' | ') || 'Awaiting full lock'}`;
        }

        let pnlDelta = 0;
        if (executeTrade && unanimousDirection) {
          // 0.5R risk per trade where 1R = 0.5% of current equity -> risk = 0.25% or 0.5R modeled cleanly
          const riskDollars = Store.portfolio.equity * 0.005; // 0.5% account risk unit
          const payoffR = (rng() - 0.42) * 2.2; // slight positive expectancy in sim/paper
          pnlDelta = Number((riskDollars * payoffR).toFixed(2));
          applyTradeResult(symbol, unanimousDirection, m.price, pnlDelta, summaryReason);
        }

        const evalRecord = {
          id: `${Date.now()}-${Math.floor(rng() * 10000)}`,
          timestamp: new Date().toLocaleTimeString([], { hour12: false }),
          symbol,
          regimeName,
          rawProb,
          status,
          direction: finalDirection,
          consensusCount,
          reason: summaryReason,
          pnlDelta,
          votes
        };

        Store.lastEvaluation = evalRecord;
        Store.auditLogs.unshift(evalRecord);
        if (Store.auditLogs.length > 120) Store.auditLogs.pop();

        return evalRecord;
      }

      function applyTradeResult(symbol, side, price, pnlDelta, note) {
        Store.portfolio.equity = Number(Math.max(1000, Store.portfolio.equity + pnlDelta).toFixed(2));
        Store.portfolio.realizedPnl = Number((Store.portfolio.equity - Store.portfolio.startOfDayEquity).toFixed(2));

        if (pnlDelta >= 0) {
          Store.portfolio.wins += 1;
          Store.portfolio.grossProfit = Number((Store.portfolio.grossProfit + pnlDelta).toFixed(2));
        } else {
          Store.portfolio.losses += 1;
          Store.portfolio.grossLoss = Number((Store.portfolio.grossLoss + Math.abs(pnlDelta)).toFixed(2));
        }

        Store.portfolio.trades.unshift({
          timestamp: new Date().toLocaleTimeString([], { hour12: false }),
          mode: Store.broker.mode,
          symbol,
          side,
          price,
          pnl: pnlDelta,
          note
        });
        if (Store.portfolio.trades.length > 100) Store.portfolio.trades.pop();

        const ddPct = (Store.portfolio.realizedPnl / Store.portfolio.startOfDayEquity) * 100;
        if (ddPct <= KILL_SWITCH_PCT) {
          Store.killSwitchTripped = true;
          Store.autopilot = false;
        }

        // Optional Webhook Bridge dispatch (only if user explicitly chose webhook mode + URL)
        if (Store.broker.mode === 'webhook' && Store.broker.webhookUrl) {
          dispatchWebhookSignal(Store.broker.webhookUrl, {
            source: 'APEX_QUANT_V3',
            symbol,
            side,
            price,
            pnlPaper: pnlDelta,
            ts: new Date().toISOString()
          });
        }
      }

      function dispatchWebhookSignal(url, payload) {
        try {
          fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).catch(() => {
            // Silently ignore network errors on local/unreachable bridge
          });
        } catch (_) {
          // Ignore invalid URL errors
        }
      }

      function runWalkForwardOptimization() {
        // Deterministic evaluation of candidate presets across current market metrics
        const candidates = ['strict', 'balanced', 'scalper'];
        let bestPreset = 'balanced';
        let bestScore = -Infinity;

        candidates.forEach((key) => {
          const p = PRESETS[key];
          let score = 0;
          Object.keys(Store.markets).forEach((sym) => {
            const m = Store.markets[sym];
            if (m.atrRatio >= p.atr) score += 2.0;
            if (m.spreadPct <= p.spread) score += 1.5;
            if (m.rsi <= p.rsiLow || m.rsi >= p.rsiHigh) score += 1.2;
          });
          if (key === 'strict') score += 0.4;
          if (score > bestScore) {
            bestScore = score;
            bestPreset = key;
          }
        });

        applyThresholdPreset(bestPreset);
        const ev = evaluateSevenAgents(Store.activeSymbol, false);
        renderAll(ev);
        appendChatMessage(
          'CRO-Boss',
          'WALK-FORWARD OPT',
          `Walk-Forward sweep selected <strong>${bestPreset.toUpperCase()}</strong> profile (score ${bestScore.toFixed(1)}) for ${Store.activeSymbol} with RSI ${Store.thresholds.rsiLow}/${Store.thresholds.rsiHigh}, ATR ${Store.thresholds.atr.toFixed(2)}x, and Spread cap ${Store.thresholds.spread.toFixed(2)}%.`
        );
      }

      /* =====================================================
         4. PIXEL OFFICE, CARDS, CHART.JS & AUDIT LOG RENDERER
         ===================================================== */
      function buildPixelSpriteSVG(agent, size = 28) {
        const c = agent.color;
        return `
          <svg class="pixel-sprite" width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges">
            <rect x="4" y="1" width="4" height="2" fill="${c}" />
            <rect x="3" y="3" width="6" height="3" fill="#e2e8f0" />
            <rect x="4" y="4" width="1" height="1" fill="#050811" />
            <rect x="7" y="4" width="1" height="1" fill="#050811" />
            <rect x="3" y="6" width="6" height="3" fill="${c}" />
            <rect x="2" y="6" width="1" height="2" fill="#94a3b8" />
            <rect x="9" y="6" width="1" height="2" fill="#94a3b8" />
            <rect x="3" y="9" width="2" height="2" fill="#334155" />
            <rect x="7" y="9" width="2" height="2" fill="#334155" />
          </svg>
        `;
      }

      function initOfficeActors() {
        const layer = document.getElementById('office-actors-layer');
        layer.innerHTML = '';
        AGENTS_DEF.forEach((agent) => {
          const el = document.createElement('div');
          el.className = 'office-agent-actor working';
          el.id = `actor-${agent.id}`;
          el.style.left = `${agent.desk.left}%`;
          el.style.top = `${agent.desk.top}px`;
          el.innerHTML = `
            <div class="speech-bubble hidden" id="bubble-${agent.id}">STANDBY</div>
            ${buildPixelSpriteSVG(agent, 26)}
            <span class="text-[8px] font-mono-tech px-1 rounded bg-slate-950/90 border border-slate-700 text-slate-200 mt-0.5">${agent.name}</span>
          `;
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            selectAgent(agent.id);
          });
          layer.appendChild(el);
        });
      }

      function animateOfficeActors(evalRecord, activeCycle) {
        const holo = document.getElementById('holo-table-status');
        if (!evalRecord) return;

        if (activeCycle) {
          holo.innerHTML = `7-AGENT LOCK<br /><span class="text-emerald-300">${evalRecord.status}</span>`;
        } else {
          holo.innerHTML = `${evalRecord.symbol}<br /><span class="${evalRecord.direction === 'LONG' ? 'text-emerald-300' : evalRecord.direction === 'SHORT' ? 'text-rose-300' : 'text-amber-300'}">${evalRecord.status}</span>`;
        }

        AGENTS_DEF.forEach((agent) => {
          const actor = document.getElementById(`actor-${agent.id}`);
          const bubble = document.getElementById(`bubble-${agent.id}`);
          const v = evalRecord.votes.find((x) => x.agentId === agent.id);
          if (!actor || !bubble || !v) return;

          const gatherToCenter = activeCycle && v.pass;
          const pos = gatherToCenter ? agent.center : agent.desk;
          actor.style.left = `${pos.left}%`;
          actor.style.top = `${pos.top}px`;

          actor.classList.toggle('walking', Boolean(activeCycle));
          actor.classList.toggle('working', !activeCycle);

          bubble.textContent = v.pass ? `${v.vote} ${v.conf}%` : `HOLD`;
          bubble.classList.remove('hidden');
        });
      }

      function renderTickerStrip(highlightSym = null, dir = 0) {
        const strip = document.getElementById('market-ticker-strip');
        if (!strip) return;

        if (!strip.children.length) {
          Object.keys(Store.markets).forEach((sym) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.symbol = sym;
            btn.className = 'ticker-btn flex items-center gap-2 px-2.5 py-1 rounded-lg border text-left transition shrink-0';
            btn.addEventListener('click', () => {
              Store.activeSymbol = sym;
              updateChartAndEvaluation();
              renderTickerStrip();
            });
            strip.appendChild(btn);
          });
        }

        Array.from(strip.children).forEach((btn) => {
          const sym = btn.dataset.symbol;
          const m = Store.markets[sym];
          const isActive = sym === Store.activeSymbol;
          const diff = m.price - m.prevPrice;
          const colorClass = diff > 0 ? 'text-emerald-400' : diff < 0 ? 'text-rose-400' : 'text-slate-200';
          const badgeText = m.liveWs ? 'LIVE WS' : 'SIM';
          const badgeStyle = m.liveWs
            ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
            : 'bg-slate-800 border-slate-600 text-slate-400';

          btn.className = `ticker-btn flex items-center gap-2 px-2.5 py-1 rounded-lg border text-left transition shrink-0 ${
            isActive
              ? 'bg-cyan-500/15 border-cyan-400 text-white'
              : 'bg-slate-900/70 border-slate-800 hover:border-slate-600 text-slate-300'
          }`;

          btn.innerHTML = `
            <span class="text-xs font-mono-tech font-bold">${sym}</span>
            <span class="text-xs font-mono-tech ${colorClass}">${m.price.toLocaleString(undefined, { minimumFractionDigits: sym === 'XRPUSDT' ? 4 : 2, maximumFractionDigits: sym === 'XRPUSDT' ? 4 : 2 })}</span>
            <span class="text-[9px] font-mono-tech px-1.5 py-0.5 rounded border ${badgeStyle}">${badgeText}</span>
          `;

          if (highlightSym === sym && Store.fxEnabled && dir !== 0) {
            btn.classList.remove('flash-up', 'flash-down');
            void btn.offsetWidth;
            btn.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
          }
        });
      }

      function renderAgentsGrid(evalRecord) {
        const grid = document.getElementById('agents-grid');
        if (!grid) return;

        if (!grid.children.length) {
          AGENTS_DEF.forEach((agent) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.dataset.agentId = agent.id;
            card.className = 'agent-card holo-card rounded-xl p-3 text-left flex flex-col justify-between gap-2';
            card.addEventListener('click', () => selectAgent(agent.id));
            grid.appendChild(card);
          });
        }

        Array.from(grid.children).forEach((card) => {
          const agent = AGENTS_DEF.find((a) => a.id === card.dataset.agentId);
          const v = evalRecord && evalRecord.votes.find((x) => x.agentId === agent.id);
          const isSelected = Store.selectedAgentId === agent.id;

          card.className = `agent-card holo-card rounded-xl p-3 text-left flex flex-col justify-between gap-2 ${
            isSelected ? 'selected' : ''
          }`;

          const voteBadge = v
            ? v.pass
              ? `<span class="text-[10px] font-mono-tech px-1.5 py-0.5 rounded ${
                  v.vote === 'LONG'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                    : v.vote === 'SHORT'
                    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }">${v.vote} • ${v.conf}%</span>`
              : `<span class="text-[10px] font-mono-tech px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40">HOLD</span>`
            : '';

          card.innerHTML = `
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <div class="w-7 h-7 rounded-md bg-slate-950 border border-slate-700 flex items-center justify-center shrink-0">
                  ${buildPixelSpriteSVG(agent, 20)}
                </div>
                <div class="min-w-0">
                  <div class="text-xs font-bold text-white truncate">${agent.name}</div>
                  <div class="text-[10px] font-mono-tech text-slate-400 truncate">${agent.role}</div>
                </div>
              </div>
              ${voteBadge}
            </div>
            <div class="text-[10px] font-mono-tech text-slate-300 truncate" title="${v ? v.reason : agent.desc}">
              ${v ? v.reason : 'Ready'}
            </div>
          `;
        });
      }

      function selectAgent(agentId) {
        Store.selectedAgentId = agentId;
        renderInspector(Store.lastEvaluation);
        renderAgentsGrid(Store.lastEvaluation);
      }

      function renderInspector(evalRecord) {
        const agent = AGENTS_DEF.find((a) => a.id === Store.selectedAgentId) || AGENTS_DEF[0];
        document.getElementById('insp-name').textContent = agent.name;
        document.getElementById('insp-role').textContent = agent.role;
        document.getElementById('insp-desc').textContent = agent.desc;
        document.getElementById('insp-pixel-wrap').innerHTML = buildPixelSpriteSVG(agent, 28);
        document.getElementById('ask-ai-agent-btn').textContent = `Ask ${agent.name} ↗`;

        const t = Store.thresholds;
        document.getElementById('insp-prob-slider').value = t.prob;
        document.getElementById('insp-prob-val').textContent = `${t.prob}%`;

        document.getElementById('insp-atr-slider').value = t.atr;
        document.getElementById('insp-atr-val').textContent = `${t.atr.toFixed(2)}x`;

        document.getElementById('insp-rsilow-slider').value = t.rsiLow;
        document.getElementById('insp-rsilow-val').textContent = `${t.rsiLow}`;

        document.getElementById('insp-rsihigh-slider').value = t.rsiHigh;
        document.getElementById('insp-rsihigh-val').textContent = `${t.rsiHigh}`;

        document.getElementById('insp-spread-slider').value = t.spread;
        document.getElementById('insp-spread-val').textContent = `${t.spread.toFixed(2)}%`;

        const v = evalRecord && evalRecord.votes.find((x) => x.agentId === agent.id);
        document.getElementById('insp-last-vote').textContent = `VOTE: ${v ? (v.pass ? v.vote : 'HOLD') : '--'}`;
        document.getElementById('insp-last-conf').textContent = `CONF: ${v ? `${v.conf}%` : '--%'}`;

        document.querySelectorAll('.preset-btn').forEach((btn) => {
          const active = btn.dataset.thresholdPreset === Store.activePreset;
          btn.className = `preset-btn px-2 py-1 rounded border transition ${
            active
              ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
              : 'bg-slate-950 border-slate-700 hover:border-cyan-400 text-slate-200'
          }`;
        });
      }

      function renderKPIsAndGates(evalRecord) {
        const p = Store.portfolio;
        const ddPct = p.startOfDayEquity > 0 ? (p.realizedPnl / p.startOfDayEquity) * 100 : 0;
        const totalTrades = p.wins + p.losses;
        const winRate = totalTrades > 0 ? ((p.wins / totalTrades) * 100).toFixed(1) : '0.0';
        const pf = p.grossLoss > 0 ? (p.grossProfit / p.grossLoss).toFixed(2) : p.grossProfit > 0 ? 'INF' : '0.00';

        document.getElementById('kpi-equity-label').textContent = Store.broker.mode === 'webhook' ? 'Paper + Bridge Ref' : 'Paper Equity';
        document.getElementById('kpi-equity').textContent = `$${p.equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        const pnlEl = document.getElementById('kpi-pnl');
        const sign = p.realizedPnl >= 0 ? '+' : '';
        pnlEl.textContent = `${sign}$${p.realizedPnl.toFixed(2)} (${sign}${ddPct.toFixed(2)}%)`;
        pnlEl.className = `text-base sm:text-lg font-bold font-mono-tech ${p.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;

        document.getElementById('kpi-winrate').innerHTML = `${winRate}% <span class="text-xs text-slate-400 font-normal">PF:${pf}</span>`;

        const ksEl = document.getElementById('kpi-killswitch');
        const resetKsBtn = document.getElementById('reset-killswitch-btn');
        if (Store.killSwitchTripped) {
          ksEl.textContent = 'TRIPPED (-1.5%)';
          ksEl.className = 'text-sm sm:text-base font-bold font-mono-tech text-rose-400';
          resetKsBtn.classList.remove('hidden');
        } else {
          ksEl.textContent = 'ARMED (OK)';
          ksEl.className = 'text-sm sm:text-base font-bold font-mono-tech text-emerald-300';
          resetKsBtn.classList.add('hidden');
        }

        // Gates
        const m = Store.markets[Store.activeSymbol];
        const cCount = evalRecord ? evalRecord.consensusCount : 0;
        document.getElementById('gate-quorum-badge').textContent = `Confluence: ${cCount}/7 (7/7 Req)`;
        document.getElementById('gate-atr-badge').textContent = `ATR(14) ${m.atrRatio.toFixed(2)}x (≥${Store.thresholds.atr.toFixed(2)}x)`;
        document.getElementById('gate-spread-badge').textContent = `Spread ${m.spreadPct.toFixed(3)}% (≤${Store.thresholds.spread.toFixed(2)}%)`;

        const blackoutBtn = document.getElementById('news-blackout-btn');
        if (Store.newsBlackout) {
          blackoutBtn.textContent = '📰 News Blackout: ON';
          blackoutBtn.className = 'px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400 text-rose-200 transition';
        } else {
          blackoutBtn.textContent = '📰 News Blackout: OFF';
          blackoutBtn.className = 'px-2 py-0.5 rounded bg-slate-800/90 border border-slate-600 hover:border-rose-400 text-slate-300 transition';
        }

        document.getElementById('bayesian-params-label').textContent =
          `RSI ${Store.thresholds.rsiLow}/${Store.thresholds.rsiHigh} • ATR ${Store.thresholds.atr.toFixed(2)}x • EMA ${Store.thresholds.ema}`;

        document.getElementById('active-symbol-badge').textContent = `FOCUS: ${Store.activeSymbol}`;
        if (evalRecord) {
          document.getElementById('regime-badge').textContent = `REGIME: ${evalRecord.regimeName}`;
        }

        document.getElementById('broker-status-label').textContent =
          Store.broker.mode === 'webhook' ? 'Broker: Webhook Bridge' : 'Broker: Paper Sim';
        document.getElementById('broker-status-dot').className =
          Store.broker.mode === 'webhook' ? 'w-2 h-2 rounded-full bg-rose-400 animate-pulse' : 'w-2 h-2 rounded-full bg-amber-400';
      }

      function updateFeedStatusBadge() {
        const liveCount = Object.values(Store.markets).filter((m) => m.liveWs).length;
        const lbl = document.getElementById('feed-source-label');
        const dot = document.getElementById('feed-ping-dot');
        if (Store.broker.feedMode === 'sim_only') {
          lbl.textContent = 'SIMULATED TICKS ONLY (NO WS)';
          dot.className = 'inline-block w-1.5 h-1.5 rounded-full bg-amber-400';
        } else if (liveCount > 0) {
          lbl.textContent = `BINANCE WS (${liveCount}/3 LIVE) + SIM`;
          dot.className = 'inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping';
        } else {
          lbl.textContent = 'BINANCE WS RECONNECTING • SIM ACTIVE';
          dot.className = 'inline-block w-1.5 h-1.5 rounded-full bg-cyan-400';
        }
      }

      function renderAuditFeed() {
        const container = document.getElementById('debate-feed');
        if (!container) return;

        const filtered = Store.auditLogs.filter((entry) => {
          if (Store.auditFilter === 'ALL') return true;
          if (Store.auditFilter === 'LONG') return entry.status === 'LONG';
          if (Store.auditFilter === 'SHORT') return entry.status === 'SHORT';
          if (Store.auditFilter === 'BLOCKED') return entry.status === 'BLOCKED';
          return true;
        });

        if (!filtered.length) {
          container.innerHTML = `<div class="text-slate-500 py-2 text-center">No audit entries matching filter "${Store.auditFilter}".</div>`;
          return;
        }

        container.innerHTML = filtered.slice(0, 25).map((entry) => {
          const statusColor =
            entry.status === 'LONG'
              ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40'
              : entry.status === 'SHORT'
              ? 'text-rose-300 bg-rose-500/15 border-rose-500/40'
              : 'text-amber-300 bg-amber-500/15 border-amber-500/40';

          const pnlStr =
            entry.pnlDelta !== 0
              ? ` <span class="${entry.pnlDelta > 0 ? 'text-emerald-400' : 'text-rose-400'}">(${entry.pnlDelta > 0 ? '+' : ''}$${entry.pnlDelta.toFixed(2)})</span>`
              : '';

          const voteChips = entry.votes
            .map((v) => {
              const c = !v.pass ? 'text-amber-400' : v.vote === 'LONG' ? 'text-emerald-400' : v.vote === 'SHORT' ? 'text-rose-400' : 'text-slate-400';
              return `<span class="${c}" title="${v.reason}">${v.agentName.split('-')[0]}:${v.pass ? v.vote : 'HOLD'}</span>`;
            })
            .join(' • ');

          return `
            <div class="p-2 rounded bg-slate-950/90 border border-slate-800/90 space-y-1">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <div class="flex items-center gap-1.5">
                  <span class="text-slate-500">[${entry.timestamp}]</span>
                  <span class="font-bold text-white">${entry.symbol}</span>
                  <span class="px-1.5 py-0.2 rounded border text-[10px] ${statusColor}">${entry.status} (${entry.consensusCount}/7)</span>
                  ${pnlStr}
                </div>
                <span class="text-[10px] text-slate-400">${entry.regimeName}</span>
              </div>
              <div class="text-[10px] text-slate-300">${entry.reason}</div>
              <div class="text-[9px] text-slate-400 truncate">${voteChips}</div>
            </div>
          `;
        }).join('');
      }

      /* Chart.js Price + EMA(20) / VWAP / ATR Chart */
      let priceChart = null;

      function initOrUpdateChart() {
        const canvas = document.getElementById('quant-price-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        const sym = Store.activeSymbol;
        const m = Store.markets[sym];
        const hist = m.history;
        const labels = hist.map((h) => h.t);
        const prices = hist.map((h) => h.price);
        const vwapVal = computeVWAP(hist);
        const vwapSeries = prices.map(() => Number(vwapVal.toFixed(sym === 'XRPUSDT' ? 4 : 2)));

        const emaSeries = prices.map((_, idx) => {
          const slice = prices.slice(0, idx + 1);
          return Number(computeEMA(slice, Store.thresholds.ema || 20).toFixed(sym === 'XRPUSDT' ? 4 : 2));
        });

        const upperAtr = hist.map((h) => Number((h.price + h.atr).toFixed(sym === 'XRPUSDT' ? 4 : 2)));
        const lowerAtr = hist.map((h) => Number((h.price - h.atr).toFixed(sym === 'XRPUSDT' ? 4 : 2)));

        document.getElementById('chart-title').textContent = `${sym} • ${Store.chartOverlay === 'atr' ? 'Price ± ATR(14)' : 'Price / EMA / VWAP'}`;
        document.getElementById('chart-source-badge').textContent = m.liveWs ? 'LIVE BINANCE WS' : 'SIMULATED';

        const datasets = [
          {
            label: `${sym} Price`,
            data: prices,
            borderColor: '#00f0ff',
            backgroundColor: 'rgba(0, 240, 255, 0.08)',
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.2
          }
        ];

        if (Store.chartOverlay === 'atr') {
          datasets.push(
            {
              label: '+ATR(14)',
              data: upperAtr,
              borderColor: 'rgba(0, 255, 157, 0.55)',
              borderDash: [4, 4],
              borderWidth: 1.2,
              pointRadius: 0,
              tension: 0.2
            },
            {
              label: '-ATR(14)',
              data: lowerAtr,
              borderColor: 'rgba(255, 51, 102, 0.55)',
              borderDash: [4, 4],
              borderWidth: 1.2,
              pointRadius: 0,
              tension: 0.2
            }
          );
        } else {
          datasets.push(
            {
              label: `EMA(${Store.thresholds.ema || 20})`,
              data: emaSeries,
              borderColor: '#ff00e5',
              borderWidth: 1.5,
              pointRadius: 0,
              tension: 0.2
            },
            {
              label: 'VWAP',
              data: vwapSeries,
              borderColor: '#ffb800',
              borderDash: [3, 3],
              borderWidth: 1.4,
              pointRadius: 0,
              tension: 0
            }
          );
        }

        if (!priceChart) {
          priceChart = new Chart(canvas.getContext('2d'), {
            type: 'line',
            data: { labels, datasets },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              animation: false,
              plugins: {
                legend: {
                  labels: { color: '#cbd5e1', boxWidth: 10, font: { family: 'JetBrains Mono', size: 10 } }
                }
              },
              scales: {
                x: {
                  ticks: { color: '#64748b', maxTicksLimit: 6, font: { family: 'JetBrains Mono', size: 9 } },
                  grid: { color: 'rgba(148, 163, 184, 0.08)' }
                },
                y: {
                  ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 10 } },
                  grid: { color: 'rgba(148, 163, 184, 0.08)' }
                }
              }
            }
          });
        } else {
          priceChart.data.labels = labels;
          priceChart.data.datasets = datasets;
          priceChart.update('none');
        }
      }

      function renderAll(evalRecord = Store.lastEvaluation, activeCycle = false) {
        renderKPIsAndGates(evalRecord);
        renderTickerStrip();
        renderAgentsGrid(evalRecord);
        renderInspector(evalRecord);
        renderAuditFeed();
        animateOfficeActors(evalRecord, activeCycle);
        initOrUpdateChart();
      }

      function updateChartAndEvaluation() {
        const ev = evaluateSevenAgents(Store.activeSymbol, false);
        renderAll(ev, false);
      }

      /* =====================================================
         5. CRO STRATEGIST CHAT & DESK AUDIO ENGINE
         ===================================================== */
      function renderChatMessages() {
        const box = document.getElementById('chat-messages');
        if (!box) return;
        box.innerHTML = Store.chatHistory.map((m) => {
          const isUser = m.sender === 'You';
          return `
            <div class="message-anim flex flex-col ${isUser ? 'items-end' : 'items-start'}">
              <div class="flex items-center gap-1.5 mb-1 text-[10px] font-mono-tech">
                <span class="${isUser ? 'text-cyan-300' : 'text-fuchsia-300'} font-bold">${m.sender}</span>
                ${m.badge ? `<span class="px-1.5 py-0.2 rounded bg-slate-800 text-slate-400">${m.badge}</span>` : ''}
              </div>
              <div class="${
                isUser
                  ? 'bg-cyan-500/20 border border-cyan-400/40 text-white'
                  : 'bg-slate-900/95 border border-slate-800 text-slate-200'
              } rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed max-w-[92%]">
                ${m.text}
              </div>
            </div>
          `;
        }).join('');
        box.scrollTop = box.scrollHeight;
      }

      function appendChatMessage(sender, badge, text) {
        Store.chatHistory.push({ sender, badge, text });
        if (Store.chatHistory.length > 80) Store.chatHistory.shift();
        renderChatMessages();
      }

      function buildLocalCroReply(promptText, targetAgent = null) {
        const ev = Store.lastEvaluation || evaluateSevenAgents(Store.activeSymbol, false);
        const m = Store.markets[Store.activeSymbol];
        const ddPct = ((Store.portfolio.equity - Store.portfolio.startOfDayEquity) / Store.portfolio.startOfDayEquity) * 100;
        const failedVotes = ev.votes.filter((v) => !v.pass);

        if (targetAgent) {
          const v = ev.votes.find((x) => x.agentId === targetAgent.id);
          return `<strong>${targetAgent.name}</strong> (${targetAgent.role}) on <strong>${Store.activeSymbol}</strong>: status is <strong>${v && v.pass ? `${v.vote} (${v.conf}%)` : 'HOLD'}</strong> — <em>${v ? v.reason : 'standing by'}</em>. Current ATR(14) is ${m.atrRatio.toFixed(2)}x, spread is ${m.spreadPct.toFixed(3)}%, and RSI is ${m.rsi}.`;
        }

        const blockersText = failedVotes.length
          ? failedVotes.map((f) => `${f.agentName} (${f.reason})`).join('; ')
          : 'All 7 agents passed their gates.';

        return `<strong>CRO-Boss Audit (${Store.activeSymbol})</strong>: Consensus is <strong>${ev.status} (${ev.consensusCount}/7)</strong> under <strong>${ev.regimeName}</strong>. Daily PnL is <strong>${ddPct >= 0 ? '+' : ''}${ddPct.toFixed(2)}%</strong> vs -1.50% kill-switch threshold (${Store.killSwitchTripped ? 'TRIPPED' : 'ARMED'}). Gate diagnostics: ${blockersText}`;
      }

      async function handleChatSubmit(userText, targetAgent = null) {
        const clean = userText.trim();
        if (!clean) return;
        appendChatMessage('You', Store.activeSymbol, clean);

        const typingId = `typing-${Date.now()}`;
        const box = document.getElementById('chat-messages');
        const typingEl = document.createElement('div');
        typingEl.id = typingId;
        typingEl.className = 'flex items-center gap-2 px-3 py-2 text-xs text-slate-400';
        typingEl.innerHTML = `<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span><span class="font-mono-tech text-[10px]">CRO evaluating...</span>`;
        box.appendChild(typingEl);
        box.scrollTop = box.scrollHeight;

        let replyHtml = '';
        if (Store.ai.provider === 'openai_compat' && Store.ai.endpoint) {
          try {
            const headers = { 'Content-Type': 'application/json' };
            if (Store.ai.apiKey) headers.Authorization = `Bearer ${Store.ai.apiKey}`;
            const contextSnapshot = JSON.stringify({
              symbol: Store.activeSymbol,
              market: Store.markets[Store.activeSymbol],
              thresholds: Store.thresholds,
              killSwitchTripped: Store.killSwitchTripped,
              newsBlackout: Store.newsBlackout,
              lastEvaluation: Store.lastEvaluation
            });
            const res = await fetch(Store.ai.endpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify({
                model: Store.ai.model || 'gpt-4o-mini',
                messages: [
                  { role: 'system', content: 'You are CRO-Boss for APEX QUANT 7-Agent Trading Office. Be concise, risk-aware, and grounded in provided telemetry.' },
                  { role: 'user', content: `Telemetry: ${contextSnapshot}\n\nQuestion: ${clean}` }
                ]
              })
            });
            const data = await res.json();
            const content = data?.choices?.[0]?.message?.content;
            replyHtml = content ? content.replace(/\n/g, '<br>') : buildLocalCroReply(clean, targetAgent);
          } catch (_) {
            replyHtml = `${buildLocalCroReply(clean, targetAgent)} <span class="text-amber-400">(Endpoint fallback used)</span>`;
          }
        } else {
          replyHtml = buildLocalCroReply(clean, targetAgent);
        }

        setTimeout(() => {
          const el = document.getElementById(typingId);
          if (el) el.remove();
          appendChatMessage(targetAgent ? targetAgent.name : 'CRO-Boss', targetAgent ? 'AGENT BRIEF' : 'RISK & VETO', replyHtml);
        }, 260);
      }

      /* Desk Audio Engine (Web Audio Synth + SomaFM Live Radio + Local Files) */
      const AudioDesk = {
        mode: 'synth', // 'synth' | 'radio' | 'local'
        playing: false,
        muted: false,
        volume: 0.35,
        ctx: null,
        masterGain: null,
        oscNodes: [],
        localTracks: [],
        localIndex: 0
      };

      function stopSynthNodes() {
        AudioDesk.oscNodes.forEach((n) => {
          try { n.stop(); } catch (_) {}
          try { n.disconnect(); } catch (_) {}
        });
        AudioDesk.oscNodes = [];
      }

      function startSynthPreset() {
        stopSynthNodes();
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!AudioDesk.ctx) {
          AudioDesk.ctx = new AudioCtx();
          AudioDesk.masterGain = AudioDesk.ctx.createGain();
          AudioDesk.masterGain.connect(AudioDesk.ctx.destination);
        }
        if (AudioDesk.ctx.state === 'suspended') {
          AudioDesk.ctx.resume().catch(() => {});
        }
        AudioDesk.masterGain.gain.setTargetAtTime(AudioDesk.muted ? 0 : AudioDesk.volume * 0.25, AudioDesk.ctx.currentTime, 0.08);

        const preset = document.getElementById('synth-preset-select').value;
        const baseFreq = preset === 'alpha' ? 110 : preset === 'gamma' ? 160 : 54;
        const beatFreq = preset === 'alpha' ? 10 : preset === 'gamma' ? 40 : 1.5;

        const osc1 = AudioDesk.ctx.createOscillator();
        const osc2 = AudioDesk.ctx.createOscillator();
        const filter = AudioDesk.ctx.createBiquadFilter();

        osc1.type = preset === 'gamma' ? 'triangle' : 'sine';
        osc2.type = 'sine';
        osc1.frequency.value = baseFreq;
        osc2.frequency.value = baseFreq + beatFreq;

        filter.type = 'lowpass';
        filter.frequency.value = 320;

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(AudioDesk.masterGain);

        osc1.start();
        osc2.start();
        AudioDesk.oscNodes = [osc1, osc2];
      }

      function playCurrentAudio() {
        const audioEl = document.getElementById('bg-audio-element');
        const statusEl = document.getElementById('music-now-playing');
        const playBtn = document.getElementById('music-play-btn');

        if (AudioDesk.mode === 'synth') {
          audioEl.pause();
          startSynthPreset();
          AudioDesk.playing = true;
          playBtn.textContent = '⏸ Pause';
          statusEl.textContent = `Synth Playing • ${document.getElementById('synth-preset-select').selectedOptions[0].text}`;
        } else if (AudioDesk.mode === 'radio') {
          stopSynthNodes();
          const select = document.getElementById('radio-station-select');
          audioEl.src = select.value;
          audioEl.volume = AudioDesk.muted ? 0 : AudioDesk.volume;
          audioEl.play().then(() => {
            AudioDesk.playing = true;
            playBtn.textContent = '⏸ Pause';
            statusEl.textContent = `Streaming • ${select.selectedOptions[0].text}`;
          }).catch(() => {
            AudioDesk.playing = false;
            playBtn.textContent = '▶ Play';
            statusEl.textContent = 'Stream blocked/offline — try another station or Synth';
          });
        } else if (AudioDesk.mode === 'local') {
          stopSynthNodes();
          if (!AudioDesk.localTracks.length) {
            statusEl.textContent = 'Load MP3/WAV/OGG files first';
            return;
          }
          const track = AudioDesk.localTracks[AudioDesk.localIndex] || AudioDesk.localTracks[0];
          audioEl.src = track.url;
          audioEl.volume = AudioDesk.muted ? 0 : AudioDesk.volume;
          audioEl.play().then(() => {
            AudioDesk.playing = true;
            playBtn.textContent = '⏸ Pause';
            statusEl.textContent = `Local • ${track.name}`;
          }).catch(() => {
            statusEl.textContent = 'Unable to play local file';
          });
        }
      }

      function pauseCurrentAudio() {
        const audioEl = document.getElementById('bg-audio-element');
        audioEl.pause();
        stopSynthNodes();
        AudioDesk.playing = false;
        document.getElementById('music-play-btn').textContent = '▶ Play';
        document.getElementById('music-now-playing').textContent = 'Paused';
      }

      /* =====================================================
         EVENT WIRING & INITIALIZATION
         ===================================================== */
      function applyThresholdPreset(presetKey) {
        const p = PRESETS[presetKey];
        if (!p) return;
        Store.activePreset = presetKey;
        Store.thresholds = { ...p };
        updateChartAndEvaluation();
      }

      function wireEvents() {
        // Mobile tabs
        document.querySelectorAll('.mobile-tab-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tab = btn.dataset.mobileTab;
            const tradingPanel = document.getElementById('trading-panel');
            const chatPanel = document.getElementById('chat-panel');

            document.querySelectorAll('.mobile-tab-btn').forEach((b) => {
              const active = b.dataset.mobileTab === tab;
              b.className = `mobile-tab-btn px-2.5 py-1 text-xs font-medium rounded-md ${
                active ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`;
            });

            if (tab === 'chat') {
              tradingPanel.classList.add('hidden');
              chatPanel.classList.remove('hidden');
              chatPanel.classList.add('flex');
            } else {
              chatPanel.classList.add('hidden');
              chatPanel.classList.remove('flex');
              tradingPanel.classList.remove('hidden');
            }
          });
        });

        // FX toggle
        document.getElementById('toggle-fx-btn').addEventListener('click', () => {
          Store.fxEnabled = !Store.fxEnabled;
          document.body.classList.toggle('reduced-motion', !Store.fxEnabled);
          document.getElementById('scanline-el').classList.toggle('hidden', !Store.fxEnabled);
          document.getElementById('fx-label').textContent = Store.fxEnabled ? 'FX: ON' : 'FX: OFF';
          document.getElementById('fx-dot').className = Store.fxEnabled
            ? 'w-2 h-2 rounded-full bg-cyan-400'
            : 'w-2 h-2 rounded-full bg-slate-500';
        });

        // News Blackout & Kill Switch reset
        document.getElementById('news-blackout-btn').addEventListener('click', () => {
          Store.newsBlackout = !Store.newsBlackout;
          updateChartAndEvaluation();
        });

        document.getElementById('reset-killswitch-btn').addEventListener('click', () => {
          Store.killSwitchTripped = false;
          Store.portfolio.startOfDayEquity = Store.portfolio.equity;
          Store.portfolio.realizedPnl = 0;
          updateChartAndEvaluation();
        });

        // Action buttons
        document.getElementById('run-cycle-btn').addEventListener('click', () => {
          const ev = evaluateSevenAgents(Store.activeSymbol, true);
          renderAll(ev, true);
          setTimeout(() => animateOfficeActors(Store.lastEvaluation, false), 1100);
        });

        document.getElementById('autopilot-btn').addEventListener('click', (e) => {
          if (Store.killSwitchTripped) {
            appendChatMessage('CRO-Boss', 'BLOCKED', 'Cannot start Auto-Pilot while the -1.5% Kill Switch is tripped. Reset Kill Switch first.');
            return;
          }
          Store.autopilot = !Store.autopilot;
          e.currentTarget.textContent = Store.autopilot ? '⏸ Auto-Pilot ON' : '▶ Auto-Pilot';
        });

        document.getElementById('walkforward-btn').addEventListener('click', runWalkForwardOptimization);

        // Threshold presets & sliders
        document.querySelectorAll('.preset-btn').forEach((btn) => {
          btn.addEventListener('click', () => applyThresholdPreset(btn.dataset.thresholdPreset));
        });

        document.getElementById('insp-prob-slider').addEventListener('input', (e) => {
          Store.thresholds.prob = Number(e.target.value);
          Store.activePreset = 'custom';
          updateChartAndEvaluation();
        });

        document.getElementById('insp-atr-slider').addEventListener('input', (e) => {
          Store.thresholds.atr = Number(e.target.value);
          Store.activePreset = 'custom';
          updateChartAndEvaluation();
        });

        document.getElementById('insp-rsilow-slider').addEventListener('input', (e) => {
          Store.thresholds.rsiLow = Number(e.target.value);
          Store.activePreset = 'custom';
          updateChartAndEvaluation();
        });

        document.getElementById('insp-rsihigh-slider').addEventListener('input', (e) => {
          Store.thresholds.rsiHigh = Number(e.target.value);
          Store.activePreset = 'custom';
          updateChartAndEvaluation();
        });

        document.getElementById('insp-spread-slider').addEventListener('input', (e) => {
          Store.thresholds.spread = Number(e.target.value);
          Store.activePreset = 'custom';
          updateChartAndEvaluation();
        });

        // Ask selected agent button
        document.getElementById('ask-ai-agent-btn').addEventListener('click', () => {
          const agent = AGENTS_DEF.find((a) => a.id === Store.selectedAgentId) || AGENTS_DEF[0];
          // Ensure chat is visible on mobile
          if (window.innerWidth < 1024) {
            document.querySelector('.mobile-tab-btn[data-mobile-tab="chat"]').click();
          }
          handleChatSubmit(`Give your current gate status and vote on ${Store.activeSymbol}.`, agent);
        });

        // Chart overlay controls
        document.querySelectorAll('.chart-overlay-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            Store.chartOverlay = btn.dataset.chartOverlay;
            document.querySelectorAll('.chart-overlay-btn').forEach((b) => {
              const active = b.dataset.chartOverlay === Store.chartOverlay;
              b.className = `chart-overlay-btn px-2 py-0.5 rounded border ${
                active ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'bg-slate-950 border-slate-700 text-slate-300'
              }`;
            });
            initOrUpdateChart();
          });
        });

        document.getElementById('clear-chart-history-btn').addEventListener('click', () => {
          const m = Store.markets[Store.activeSymbol];
          m.history = m.history.slice(-10);
          initOrUpdateChart();
        });

        // Audit log filters & JSON/CSV export
        document.querySelectorAll('.audit-filter-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            Store.auditFilter = btn.dataset.auditFilter;
            document.querySelectorAll('.audit-filter-btn').forEach((b) => {
              const active = b.dataset.auditFilter === Store.auditFilter;
              b.className = `audit-filter-btn px-2 py-0.5 rounded border ${
                active ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-cyan-400'
              }`;
            });
            renderAuditFeed();
          });
        });

        document.getElementById('export-json-btn').addEventListener('click', () => {
          const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), portfolio: Store.portfolio, auditLogs: Store.auditLogs }, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `apex-quant-audit-${Date.now()}.json`;
          a.click();
          URL.revokeObjectURL(url);
        });

        document.getElementById('export-csv-btn').addEventListener('click', () => {
          const rows = ['timestamp,symbol,status,consensusCount,regime,pnlDelta,reason'];
          Store.auditLogs.forEach((r) => {
            rows.push(`"${r.timestamp}","${r.symbol}","${r.status}",${r.consensusCount},"${r.regimeName}",${r.pnlDelta},"${r.reason.replace(/"/g, '""')}"`);
          });
          const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `apex-quant-audit-${Date.now()}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        });

        // CRO Chat form & quick prompts
        document.getElementById('chat-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const input = document.getElementById('chat-input');
          const val = input.value;
          input.value = '';
          handleChatSubmit(val);
        });

        document.querySelectorAll('.quick-prompt-btn').forEach((btn) => {
          btn.addEventListener('click', () => handleChatSubmit(btn.dataset.quickPrompt));
        });

        document.getElementById('clear-chat-btn').addEventListener('click', () => {
          Store.chatHistory = Store.chatHistory.slice(0, 1);
          renderChatMessages();
        });

        // Broker Modal
        const brokerModal = document.getElementById('broker-modal');
        document.getElementById('open-broker-modal-btn').addEventListener('click', () => {
          document.getElementById('broker-mode-select').value = Store.broker.mode;
          document.getElementById('feed-mode-select').value = Store.broker.feedMode;
          document.getElementById('webhook-url-input').value = Store.broker.webhookUrl;
          document.getElementById('broker-modal-feedback').textContent = '';
          brokerModal.classList.remove('hidden');
        });
        document.getElementById('close-broker-modal-btn').addEventListener('click', () => brokerModal.classList.add('hidden'));
        document.getElementById('reset-paper-ledger-btn').addEventListener('click', () => {
          Store.portfolio = {
            equity: INITIAL_EQUITY,
            startOfDayEquity: INITIAL_EQUITY,
            realizedPnl: 0,
            wins: 0,
            losses: 0,
            grossProfit: 0,
            grossLoss: 0,
            trades: []
          };
          Store.killSwitchTripped = false;
          document.getElementById('broker-modal-feedback').textContent = 'Paper ledger reset to $100,000.00.';
          updateChartAndEvaluation();
        });
        document.getElementById('save-broker-modal-btn').addEventListener('click', () => {
          Store.broker.mode = document.getElementById('broker-mode-select').value;
          Store.broker.feedMode = document.getElementById('feed-mode-select').value;
          Store.broker.webhookUrl = document.getElementById('webhook-url-input').value.trim();
          if (Store.broker.feedMode === 'sim_only') {
            if (wsSocket) {
              try { wsSocket.close(); } catch (_) {}
              wsSocket = null;
            }
            Object.keys(Store.markets).forEach((k) => { Store.markets[k].liveWs = false; });
          } else {
            connectBinanceWebSocket();
          }
          updateFeedStatusBadge();
          updateChartAndEvaluation();
          brokerModal.classList.add('hidden');
        });

        // AI Modal
        const aiModal = document.getElementById('ai-modal');
        document.getElementById('open-ai-modal-btn').addEventListener('click', () => {
          document.getElementById('ai-provider-select').value = Store.ai.provider;
          document.getElementById('ai-endpoint-input').value = Store.ai.endpoint;
          document.getElementById('ai-model-input').value = Store.ai.model;
          document.getElementById('ai-key-input').value = Store.ai.apiKey;
          document.getElementById('ai-modal-feedback').textContent = '';
          aiModal.classList.remove('hidden');
        });
        document.getElementById('close-ai-modal-btn').addEventListener('click', () => aiModal.classList.add('hidden'));
        document.getElementById('save-ai-modal-btn').addEventListener('click', () => {
          Store.ai.provider = document.getElementById('ai-provider-select').value;
          Store.ai.endpoint = document.getElementById('ai-endpoint-input').value.trim();
          Store.ai.model = document.getElementById('ai-model-input').value.trim() || 'gpt-4o-mini';
          Store.ai.apiKey = document.getElementById('ai-key-input').value.trim();

          const badge = document.getElementById('cro-mode-badge');
          const headerLbl = document.getElementById('ai-model-label');
          if (Store.ai.provider === 'openai_compat' && Store.ai.endpoint) {
            badge.textContent = `CUSTOM AI (${Store.ai.model})`;
            headerLbl.textContent = `AI: ${Store.ai.model}`;
          } else {
            Store.ai.provider = 'local';
            badge.textContent = 'LOCAL RULE ENGINE';
            headerLbl.textContent = 'AI: Local CRO (Free)';
          }
          aiModal.classList.add('hidden');
        });

        // Audio Deck controls
        document.getElementById('toggle-music-drawer-btn').addEventListener('click', () => {
          document.getElementById('music-deck-bar').classList.toggle('hidden');
        });

        document.querySelectorAll('.audio-mode-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            AudioDesk.mode = btn.dataset.audioMode;
            document.querySelectorAll('.audio-mode-btn').forEach((b) => {
              const active = b.dataset.audioMode === AudioDesk.mode;
              b.className = `audio-mode-btn px-2.5 py-1 rounded-md ${
                active ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`;
            });
            document.getElementById('synth-preset-select').classList.toggle('hidden', AudioDesk.mode !== 'synth');
            document.getElementById('radio-station-select').classList.toggle('hidden', AudioDesk.mode !== 'radio');
            document.getElementById('local-audio-controls').classList.toggle('hidden', AudioDesk.mode !== 'local');
            if (AudioDesk.playing) playCurrentAudio();
          });
        });

        document.getElementById('music-play-btn').addEventListener('click', () => {
          if (AudioDesk.playing) pauseCurrentAudio();
          else playCurrentAudio();
        });

        document.getElementById('music-prev-btn').addEventListener('click', () => {
          if (AudioDesk.mode === 'radio') {
            const sel = document.getElementById('radio-station-select');
            sel.selectedIndex = (sel.selectedIndex - 1 + sel.options.length) % sel.options.length;
            if (AudioDesk.playing) playCurrentAudio();
          } else if (AudioDesk.mode === 'local' && AudioDesk.localTracks.length) {
            AudioDesk.localIndex = (AudioDesk.localIndex - 1 + AudioDesk.localTracks.length) % AudioDesk.localTracks.length;
            document.getElementById('local-track-select').selectedIndex = AudioDesk.localIndex;
            if (AudioDesk.playing) playCurrentAudio();
          }
        });

        document.getElementById('music-next-btn').addEventListener('click', () => {
          if (AudioDesk.mode === 'radio') {
            const sel = document.getElementById('radio-station-select');
            sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
            if (AudioDesk.playing) playCurrentAudio();
          } else if (AudioDesk.mode === 'local' && AudioDesk.localTracks.length) {
            AudioDesk.localIndex = (AudioDesk.localIndex + 1) % AudioDesk.localTracks.length;
            document.getElementById('local-track-select').selectedIndex = AudioDesk.localIndex;
            if (AudioDesk.playing) playCurrentAudio();
          }
        });

        document.getElementById('synth-preset-select').addEventListener('change', () => {
          if (AudioDesk.playing && AudioDesk.mode === 'synth') startSynthPreset();
        });

        document.getElementById('radio-station-select').addEventListener('change', () => {
          if (AudioDesk.playing && AudioDesk.mode === 'radio') playCurrentAudio();
        });

        document.getElementById('local-audio-input').addEventListener('change', (e) => {
          const files = Array.from(e.target.files || []);
          if (!files.length) return;
          AudioDesk.localTracks = files.map((f) => ({ name: f.name, url: URL.createObjectURL(f) }));
          AudioDesk.localIndex = 0;
          const sel = document.getElementById('local-track-select');
          sel.innerHTML = AudioDesk.localTracks.map((t, i) => `<option value="${i}">${t.name}</option>`).join('');
          playCurrentAudio();
        });

        document.getElementById('local-track-select').addEventListener('change', (e) => {
          AudioDesk.localIndex = Number(e.target.value) || 0;
          if (AudioDesk.playing && AudioDesk.mode === 'local') playCurrentAudio();
        });

        document.getElementById('music-volume-slider').addEventListener('input', (e) => {
          AudioDesk.volume = Number(e.target.value);
          const audioEl = document.getElementById('bg-audio-element');
          audioEl.volume = AudioDesk.muted ? 0 : AudioDesk.volume;
          if (AudioDesk.masterGain && AudioDesk.ctx) {
            AudioDesk.masterGain.gain.setTargetAtTime(AudioDesk.muted ? 0 : AudioDesk.volume * 0.25, AudioDesk.ctx.currentTime, 0.05);
          }
        });

        document.getElementById('music-mute-btn').addEventListener('click', (e) => {
          AudioDesk.muted = !AudioDesk.muted;
          e.currentTarget.textContent = AudioDesk.muted ? '🔇' : '🔊';
          const audioEl = document.getElementById('bg-audio-element');
          audioEl.volume = AudioDesk.muted ? 0 : AudioDesk.volume;
          if (AudioDesk.masterGain && AudioDesk.ctx) {
            AudioDesk.masterGain.gain.setTargetAtTime(AudioDesk.muted ? 0 : AudioDesk.volume * 0.25, AudioDesk.ctx.currentTime, 0.05);
          }
        });

        document.getElementById('bg-audio-element').addEventListener('error', () => {
          if (AudioDesk.mode === 'radio') {
            AudioDesk.playing = false;
            document.getElementById('music-play-btn').textContent = '▶ Play';
            document.getElementById('music-now-playing').textContent = 'Stream error/blocked — switch station or Synth';
          }
        });
      }

      /* Subtle Neural Particle Background Canvas */
      function initNeuralCanvas() {
        const canvas = document.getElementById('neural-bg');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        let w = (canvas.width = window.innerWidth);
        let h = (canvas.height = window.innerHeight);

        const nodes = Array.from({ length: 34 }, () => ({
          x: rng() * w,
          y: rng() * h,
          vx: (rng() - 0.5) * 0.35,
          vy: (rng() - 0.5) * 0.35
        }));

        window.addEventListener('resize', () => {
          w = canvas.width = window.innerWidth;
          h = canvas.height = window.innerHeight;
        });

        function frame() {
          ctx.clearRect(0, 0, w, h);
          if (Store.fxEnabled) {
            ctx.fillStyle = 'rgba(0, 240, 255, 0.45)';
            ctx.strokeStyle = 'rgba(0, 240, 255, 0.08)';
            ctx.lineWidth = 1;

            for (let i = 0; i < nodes.length; i++) {
              const a = nodes[i];
              a.x += a.vx;
              a.y += a.vy;
              if (a.x < 0 || a.x > w) a.vx *= -1;
              if (a.y < 0 || a.y > h) a.vy *= -1;

              ctx.beginPath();
              ctx.arc(a.x, a.y, 1.5, 0, Math.PI * 2);
              ctx.fill();

              for (let j = i + 1; j < nodes.length; j++) {
                const b = nodes[j];
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const dist = Math.hypot(dx, dy);
                if (dist < 120) {
                  ctx.beginPath();
                  ctx.moveTo(a.x, a.y);
                  ctx.lineTo(b.x, b.y);
                  ctx.stroke();
                }
              }
            }
          }
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }

      // Boot sequence
      window.addEventListener('DOMContentLoaded', () => {
        initOfficeActors();
        wireEvents();
        initNeuralCanvas();
        renderChatMessages();

        const initialEv = evaluateSevenAgents(Store.activeSymbol, false);
        renderAll(initialEv, false);
        connectBinanceWebSocket();

        // Periodic tick & optional autopilot loop
        setInterval(() => {
          runSimulatedTickCycle();
          if (Store.autopilot && !Store.killSwitchTripped) {
            const ev = evaluateSevenAgents(Store.activeSymbol, true);
            renderAll(ev, ev.status === 'LONG' || ev.status === 'SHORT');
          }
        }, 2200);
      });
    })();
  