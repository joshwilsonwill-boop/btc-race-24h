// Slow EMA trend rider for the 24h cbBTC race (long only, one position).
//
// Idea: the dev window is flat chop plus one multi-hour wave. Fast 1-minute
// signals churn and die on the roughly 43 bps full-size round trip cost, so
// this bot only enters when a real trend is underway: EMA(60) crosses above
// EMA(120) by more than 10 bps. It then rides the wave and exits on the cross
// back, on a 150 bps trailing stop under the peak value the position has
// reached, or on a 150 bps hard stop under its real cost basis. Entries are
// full size; the expected move must
// clear the round trip cost by a wide margin, and the 10 bps confirmation
// margin keeps it out of flat chop. Exits latch and retry while their reason
// holds, so an order the market refuses (for example past the slippage cap)
// is sent again instead of being dropped.
//
// Indicators run in float64 on closes only, exactly like the kit baselines:
// each EMA starts as the mean of its first span of closes, then moves
// 2 / (span + 1) of the way to each new close. No clock, no environment, no
// randomness: the same bars give the same orders, run after run.

import { BPS, runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_BARS = 60;
const SLOW_BARS = 120;
/** Entry needs the fast EMA this far above the slow one, in bps of the slow EMA. */
const MARGIN_BPS = 10;
/** Exit when the close falls this far under the peak close since entry, in bps. */
const TRAIL_BPS = 150;
/** Exit when the close falls this far under the entry close, in bps. */
const STOP_BPS = 150;
/** Orders cap their slippage at 1% past the close they were decided on. */
const MAX_SLIPPAGE_BPS = 100;

/** One EMA: the closes it has seen until it starts, then its value. */
interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function step(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
}

const fast: Ema = { span: FAST_BARS, warm: [], value: null };
const slow: Ema = { span: SLOW_BARS, warm: [], value: null };
/** fast minus slow, in bps of slow, after the bar before this one. */
let gapBefore: number | null = null;
/** fast minus slow, in bps of slow, after this bar. */
let gapNow: number | null = null;
/** The cross that armed the current uptrend, counted each time the gap crosses above the margin. */
let crossId = 0;
/** The cross an entry was taken on; a new cross is needed before the next entry. */
let enteredCrossId = -1;
/** Client id of a buy sent but not yet filled, retried while the gap stays above the margin. */
let buyOutstanding: string | null = null;
/** The cross back latch: set when the gap crosses below zero, held while it stays below. */
let down = false;
/** Peak value of the open position since entry, in quote units. */
let peakValue = 0n;

function push(bar: Bar): void {
  const c = Number(bar.c);
  step(fast, c);
  step(slow, c);
  gapBefore = gapNow;
  gapNow = fast.value !== null && slow.value !== null && slow.value !== 0
    ? ((fast.value - slow.value) / slow.value) * 10000
    : null;
  if (gapBefore !== null && gapNow !== null && gapNow > MARGIN_BPS && gapBefore <= MARGIN_BPS) crossId++;
  if (gapNow === null || gapNow >= 0) down = false;
  else if (gapBefore !== null && gapBefore >= 0) down = true;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) push(bar);
    // Fold the fills of the previous batch: clear an outstanding order that filled,
    // keep one that was rejected so it is sent again.
    for (const fill of batch.fills) {
      if (fill.client_id === buyOutstanding && fill.status === 'filled') buyOutstanding = null;
    }
    // A rejected buy is only retried while the trend still holds; once the gap
    // falls back to the margin the cross is spent.
    if (gapNow !== null && gapNow <= MARGIN_BPS) buyOutstanding = null;
    if (state.warmingUp) return [];
    const held = state.positions.get(SYMBOL);
    const close = state.close(SYMBOL);
    if (close === null) return [];
    const orders: (SellInput | BuyInput)[] = [];

    if (held !== undefined) {
      const value = state.value(SYMBOL, held.qty);
      if (value > peakValue) peakValue = value;
      // The hard stop is measured on the real cost basis (the cash actually
      // spent, fees included), not on the close the entry was decided on: a
      // stop should fire on a real loss. The trailing stop is measured on the
      // peak value the position has reached since entry.
      const trailHit = peakValue > 0n && ((peakValue - value) * 10000n) / peakValue > BigInt(TRAIL_BPS);
      const stopHit = (value * 10000n) / held.cost < BigInt(10000 - STOP_BPS);
      if (down || trailHit || stopHit) {
        const id = state.clientId();
        orders.push({ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
      }
      return orders;
    }

    // Flat: enter on a fresh cross above the margin, or retry a buy the market refused.
    const freshCross = gapNow !== null && gapBefore !== null && gapNow > MARGIN_BPS && gapBefore <= MARGIN_BPS;
    if ((freshCross && enteredCrossId !== crossId) || (buyOutstanding !== null && gapNow !== null && gapNow > MARGIN_BPS)) {
      const cash = state.cash;
      const byWeight = (BigInt(state.hello.caps.max_weight_bps) * state.equity) / BPS;
      let slice = cash < byWeight ? cash : byWeight;
      if (slice >= BigInt(state.hello.fees.min_notional_quote_units)) {
        const id = state.clientId();
        buyOutstanding = id;
        enteredCrossId = crossId;
        peakValue = 0n;
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
      }
    }
    return orders;
  },
});
