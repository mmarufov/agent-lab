// Policy 2. Each group is one sampling unit. Its tasks and paired repeats
// always move together, including when groups contain different task counts.
export type Sample = { a: number; b: number; x: number; y: number };
type Cluster = Sample & { size: number };
type Interval = [number, number] | null;
type Draw = { value: number; weight: number };

// A displayed increase can round to exactly 10% even when the budget was
// exceeded. Only historical replay uses the original floating-point test.
export function exceedsOverhead(before: number | null, after: number | null, policy: 1 | 2) {
  if (!before || !after) return false;
  return policy === 2
    ? BigInt(10) * BigInt(after) > BigInt(11) * BigInt(before)
    : (100 * (after - before)) / before > 10;
}

export function reduction({ a, b, x, y }: Sample) {
  if (!a || !b || !x || !y) return null;
  const denominator = a * y, numerator = b * x;
  if (Number.isSafeInteger(denominator) && Number.isSafeInteger(numerator))
    return (100 * (denominator - numerator)) / denominator;

  // Determine sign on the exact products, including close calls near zero.
  const d = BigInt(a) * BigInt(y);
  return (100 * Number(d - BigInt(b) * BigInt(x))) / Number(d);
}

function cluster(rows: Sample[]): Cluster {
  const total = { a: 0, b: 0, x: 0, y: 0, size: rows.length };
  for (const s of rows) {
    total.a += s.a;
    total.b += s.b;
    total.x += s.x;
    total.y += s.y;
  }
  return total;
}

// Only the group totals affect the statistic. Sorting these (not group
// names, case IDs or task order) assigns identical draws to equivalent data.
function canonical(left: Cluster, right: Cluster) {
  return left.size - right.size || left.x - right.x || left.y - right.y ||
    left.a - right.a || left.b - right.b;
}

function quantile(sorted: Draw[], rank: number) {
  for (const { value, weight } of sorted) {
    rank -= weight;
    if (rank <= 0) return value;
  }
  throw Error("Invalid resampling rank.");
}

function bounds(draws: Draw[], count: number, exact: boolean, guarded: boolean): Interval {
  const valid = draws.reduce((sum, draw) => sum + draw.weight, 0);
  // A savings draw is undefined if either version has no verified answers.
  // Exact small distributions use ordinary weighted percentiles. For Monte
  // Carlo draws, require a margin for both undefined and non-positive mass.
  // At p=1/40, the multiplicative lower-tail Chernoff bound is exp(-d²/2np).
  const rank = (n: number) => exact || !guarded
    ? Math.ceil(n / 40)
    : Math.max(1, Math.floor(n / 40 - Math.sqrt(2 * (n / 40) * Math.log(1000))));
  if (count - valid >= rank(count)) return null;
  draws.sort((u, v) => u.value - v.value);
  return [quantile(draws, rank(valid)), quantile(draws, Math.ceil((39 * valid) / 40))];
}

// Enumerate multiplicities instead of every ordered sample. With nine
// groups 9^9 ordered samples reduce to 24,310 weighted outcomes. Integer
// weights and total draw counts fit exactly in JS numbers at this limit.
function enumerate(clusters: Cluster[], visit: (g: Cluster, weight: number) => void) {
  const n = clusters.length;
  function next(i: number, remaining: number, sum: Cluster, weight: number) {
    if (!remaining) {
      visit(sum, weight);
      return;
    }
    const g = clusters[i];
    let ways = 1;
    for (let k = 0; k <= remaining; k++) {
      if (i + 1 < n || k === remaining) {
        next(i + 1, remaining - k, {
          a: sum.a + k * g.a,
          b: sum.b + k * g.b,
          x: sum.x + k * g.x,
          y: sum.y + k * g.y,
          size: sum.size + k * g.size,
        }, weight * ways);
      }
      ways = (ways * (remaining - k)) / (k + 1);
    }
  }
  next(0, n, { a: 0, b: 0, x: 0, y: 0, size: 0 }, 1);
  return n ** n;
}

// Stable 32-bit PRNG (Mulberry32). Rejection keeps all group indices
// equiprobable when the group count is not a power of two.
function simulate(clusters: Cluster[], visit: (g: Cluster, weight: number) => void) {
  const n = clusters.length;
  const limit = Math.floor(2 ** 32 / n) * n;
  let state = 4403;
  function index() {
    let word;
    do {
      state = (state + 0x6d2b79f5) >>> 0;
      let z = state;
      z = Math.imul(z ^ (z >>> 15), z | 1);
      z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
      word = (z ^ (z >>> 14)) >>> 0;
    } while (word >= limit);
    return word % n;
  }
  const count = 8192;
  for (let i = 0; i < count; i++) {
    const sum = { a: 0, b: 0, x: 0, y: 0, size: 0 };
    for (let k = 0; k < n; k++) {
      const g = clusters[index()];
      sum.a += g.a;
      sum.b += g.b;
      sum.x += g.x;
      sum.y += g.y;
      sum.size += g.size;
    }
    visit(sum, 1);
  }
  return count;
}

export function intervals(groups: Sample[][], trials: number, efficiency: boolean, reliability: boolean) {
  const n = groups.length;
  const empty = { efficiency: null, reliability: null };
  if (n < 2 || !(efficiency || reliability)) return empty;
  const clusters = groups.map(cluster).sort(canonical);
  const costs: Draw[] = [], rates: Draw[] = [];
  const exact = n <= 9;
  // A draw may repeat the most expensive group n times. Suppress the
  // efficiency interval if any such sum could lose integer precision.
  const safe = efficiency && clusters.every(g =>
    Number.isSafeInteger(n * g.a) && Number.isSafeInteger(n * g.b));
  const count = (exact ? enumerate : simulate)(clusters, (draw, weight) => {
    if (safe) {
      const value = reduction(draw);
      if (value !== null) costs.push({ value, weight });
    }
    if (reliability)
      rates.push({ value: (100 * (draw.y - draw.x)) / (draw.size * trials), weight });
  });
  const gain = reliability ? bounds(rates, count, exact, false) : null;
  if (gain && clusters.every(g => g.y >= g.x)) {
    // With no negative groups, P(gain=0) = (unchanged/n)^n. Compare it
    // to 1/40 exactly. In the rare case where simulated samples overstate
    // this mass, even the smallest possible positive rate is a valid floor.
    const unchanged = clusters.filter(g => g.y === g.x).length;
    if (BigInt(40) * BigInt(unchanged) ** BigInt(n) >= BigInt(n) ** BigInt(n)) gain[0] = 0;
    else if (gain[0] === 0) gain[0] = 100 / (n * trials * clusters[n - 1].size);
  }
  return { efficiency: safe ? bounds(costs, count, exact, true) : null, reliability: gain };
}
