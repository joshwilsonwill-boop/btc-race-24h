[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/joshwilsonwill-boop/btc-race-24h/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/joshwilsonwill-boop/btc-race-24h/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200)

# Slow EMA trend rider for the 24h cbBTC race

A long only bot that trades Coinbase Wrapped BTC against USDC, minute by minute,
on the make.fun bars replay.

## Strategy

The dev window is flat chop plus one multi-hour wave, and fast 1-minute signals
churn and die on the roughly 43 bps full-size round trip cost. This bot only
enters when a real trend is underway: EMA(60) crosses above EMA(120) by more
than 10 bps. It then rides the wave and exits on the cross back, on a 150 bps
trailing stop under the peak close, or on a 150 bps hard stop under the entry
close. Entries are full size. A buy the market refuses is sent again while the
gap stays above the margin, so a slippage rejection does not drop the trade.

## Files

- `main.ts`: the bot, built on the kit SDK shim.
- `vendor/makefun-bars.ts`: byte-identical copy of the kit SDK shim.

## Local grade

Local replay (exact harness fill model, no Docker) gave, on the frozen dev
window: final cash $1,018.16, net PnL +$18.16, 2 trades (1 round trip), max
drawdown 1.15 percent. Two runs produce byte-identical action logs.
