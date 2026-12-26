export interface Mover {
  asset: string;
  returnPct: number;
}
export interface Close {
  time: number;
  close: number;
}
export const HOUR = 3600000;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => sum(values) / values.length;
function check(values: number[]) {
  if (!values.length || !values.every(Number.isFinite))
    throw Error("Expected finite returns");
}
export function breadth(values: number[]) {
  check(values);
  const total = values.length,
    advancing = values.filter((x) => x > 0).length,
    declining = values.filter((x) => x < 0).length;
  const net = advancing - declining;
  return {
    total,
    advancing,
    declining,
    unchanged: total - advancing - declining,
    ratio: declining ? advancing / declining : null,
    breadthPct: (100 * advancing) / total,
    net,
    netScore: (100 * net) / total,
  };
}
export function consensus(rows: Mover[]) {
  const votes = new Map<string, number>();
  for (const { asset, returnPct } of rows)
    votes.set(asset, (votes.get(asset) ?? 0) + Math.sign(returnPct));
  return breadth([...votes.values()]);
}
export function regime(values: number[]) {
  const { advancing, declining, total } = breadth(values);
  const average = mean(values);
  if (3 * advancing >= 2 * total && average > 0) return "broad-risk-on";
  if (3 * declining >= 2 * total && average < 0) return "broad-risk-off";
  if (average > 0 && advancing <= total / 2) return "narrow-leadership";
  return "choppy-dispersion";
}
export function dispersion(rows: Mover[], count = 3) {
  if (!Number.isInteger(count) || count < 1) throw Error("Invalid mover count");
  const sorted = rows
    .map(({ asset, returnPct }) => ({ asset, returnPct }))
    .sort((a, b) => a.returnPct - b.returnPct);
  const values = sorted.map((r) => r.returnPct);
  check(values);
  const average = mean(values);
  const quantile = (q: number) => {
    const i = (values.length - 1) * q,
      lo = Math.floor(i);
    return values[lo] + (i - lo) * (values[Math.ceil(i)] - values[lo]);
  };
  return {
    mean: average,
    median: quantile(0.5),
    stdDev: Math.sqrt(mean(values.map((x) => (x - average) ** 2))),
    iqr: quantile(0.75) - quantile(0.25),
    top: sorted.slice(-count).reverse(),
    bottom: sorted.slice(0, count),
    regime: regime(values),
  };
}

function hourly(bars: Close[]) {
  const prices = new Map<number, number>();
  for (const { time, close } of bars) {
    if (Number.isFinite(time) && Number.isFinite(close) && close > 0)
      prices.set(Math.floor(time / HOUR), close);
  }
  return prices;
}
/** UTC hourly opens in milliseconds. Use only adjacent intervals shared by both series. */
export function btcBeta(asset: Close[], btc: Close[], window = 24) {
  if (!Number.isInteger(window) || window < 2)
    throw Error("Invalid beta window");
  const x = hourly(btc),
    y = hourly(asset);
  const end = Math.max(...x.keys(), ...y.keys());
  const xs: number[] = [],
    ys: number[] = [];
  for (const [t, p] of x) {
    if (t <= end - window || !x.has(t - 1) || !y.has(t) || !y.has(t - 1))
      continue;
    xs.push(p / x.get(t - 1)! - 1);
    ys.push(y.get(t)! / y.get(t - 1)! - 1);
  }
  const samples = xs.length;
  const mx = mean(xs),
    my = mean(ys);
  const xx = sum(xs.map((v) => (v - mx) ** 2)),
    yy = sum(ys.map((v) => (v - my) ** 2));
  const xy = sum(xs.map((v, i) => (v - mx) * (ys[i] - my)));
  return {
    samples,
    beta: xx && samples > 1 ? xy / xx : null,
    correlation:
      xx && yy && samples > 1
        ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)))
        : null,
  };
}
