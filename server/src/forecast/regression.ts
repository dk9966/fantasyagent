/**
 * The two fits the forecast needs, small enough to own: weighted ridge least
 * squares and ridge logistic regression. Features are few and roughly unit
 * scale, so a dense solve is all it takes.
 */

/** Solve A x = b for symmetric positive definite A (Cholesky). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const L = A.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = A[i]![j]!;
      for (let k = 0; k < j; k += 1) sum -= L[i]![k]! * L[j]![k]!;
      L[i]![j] = i === j ? Math.sqrt(Math.max(sum, 1e-12)) : sum / L[j]![j]!;
    }
  }
  const z = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    let sum = b[i]!;
    for (let k = 0; k < i; k += 1) sum -= L[i]![k]! * z[k]!;
    z[i] = sum / L[i]![i]!;
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = z[i]!;
    for (let k = i + 1; k < n; k += 1) sum -= L[k]![i]! * x[k]!;
    x[i] = sum / L[i]![i]!;
  }
  return x;
}

export function dot(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i]! * b[i]!;
  return sum;
}

/** sum over rows of weight[r] x[r] x[r]^T, plus the ridge penalty on the diagonal. */
function gram(X: number[][], weight: (r: number) => number, ridgeTerm: number): number[][] {
  const p = X[0]?.length ?? 0;
  const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  X.forEach((x, r) => {
    const w = weight(r);
    A.forEach((row, i) => row.forEach((_, j) => (row[j] = row[j]! + w * x[i]! * x[j]!)));
  });
  A.forEach((row, i) => (row[i] = row[i]! + ridgeTerm));
  return A;
}

/** sum over rows of weight[r] value[r] x[r]. */
function moment(X: number[][], weight: (r: number) => number, value: (r: number) => number): number[] {
  const out = new Array<number>(X[0]?.length ?? 0).fill(0);
  X.forEach((x, r) => out.forEach((_, i) => (out[i] = out[i]! + weight(r) * value(r) * x[i]!)));
  return out;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** argmin sum w (y - x.b)^2 + lambda * sum(w) * |b|^2 */
export function ridge(X: number[][], y: number[], w: number[], lambda: number): number[] {
  const weight = (r: number) => w[r]!;
  return solve(gram(X, weight, lambda * sum(w)), moment(X, weight, (r) => y[r]!));
}

/**
 * Ridge on absolute error instead of squared (least absolute deviations by
 * reweighting). Fits the typical case, so a few blown-up seasons cannot drag
 * every correction toward them.
 */
export function robustRidge(X: number[][], y: number[], w: number[], lambda: number, iterations = 30): number[] {
  const floor = 1e-3 * (sum(y.map(Math.abs)) / Math.max(1, y.length) || 1);
  let beta = ridge(X, y, w, lambda);
  for (let it = 0; it < iterations; it += 1) {
    const raw = X.map((x, r) => w[r]! / Math.max(floor, Math.abs(y[r]! - dot(x, beta))));
    const scale = sum(w) / sum(raw);
    beta = ridge(X, y, raw.map((v) => v * scale), lambda);
  }
  return beta;
}

export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/** Ridge logistic regression by Newton steps (IRLS). `y` is 0 or 1. */
export function logistic(X: number[][], y: number[], w: number[], lambda: number, iterations = 25): number[] {
  const penalty = lambda * sum(w);
  let beta = new Array<number>(X[0]?.length ?? 0).fill(0);
  for (let it = 0; it < iterations; it += 1) {
    const mu = X.map((x) => sigmoid(dot(x, beta)));
    const H = gram(X, (r) => w[r]! * mu[r]! * (1 - mu[r]!), penalty);
    const g = moment(X, (r) => w[r]!, (r) => y[r]! - mu[r]!).map((gi, i) => gi - penalty * beta[i]!);
    const step = solve(H, g);
    beta = beta.map((b, i) => b + step[i]!);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return beta;
}
