/*
 * Partage: a toy bilevel model of effort sharing between regions.
 *
 * This is a small reconstruction written from scratch for a web page. It uses six
 * invented regions and invented round numbers. It contains no EDF code or data.
 *
 * The game, in five sentences:
 *   1. The State (leader) announces how deep each region must cut its home-heating
 *      emissions, so that the sum meets the national target every five years.
 *   2. It also pays one subsidy rate, the same everywhere, that uses up a fixed budget.
 *   3. Each region (follower) then picks insulation, heating switch and sobriety to
 *      minimise its own bill, which weighs more when the region is poor, plus discomfort.
 *   4. That problem is convex, so its KKT conditions give the region's exact answer,
 *      together with the price it puts on its quota.
 *   5. Knowing those answers and their slopes, the State moves effort between regions
 *      until no transfer lowers the national total.
 *
 * Units: k€ per inhabitant, tonnes of CO2 per inhabitant and per year. National money
 * totals are in G€ (million inhabitants x k€), national emissions in Mt/year.
 *
 * Classic script, no dependency: defines one global, `Partage`.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Data. Everything here is invented.
  // ---------------------------------------------------------------------------

  var YEARS = [2025, 2030, 2035, 2040, 2045, 2050];
  var T = 5;        // number of five-year decision periods
  var STEP = 5;     // years per period

  // pop: million inhabitants. gdp: k€ per inhabitant. climate: heating need, 1 = average.
  // leak: kWh of heat per m2 and year in an average climate. surface: m2 per inhabitant.
  // fossil: share of heat made by gas and fuel oil.
  var REGIONS = [
    { id: 'lumerie',    name: 'Lumérie',    trait: 'dense, rich, gas-heated',           pop: 9, gdp: 52, climate: 1.00, leak: 150, surface: 32, fossil: 0.70 },
    { id: 'grisombre',  name: 'Grisombre',  trait: 'cold, industrial past, leaky homes', pop: 6, gdp: 28, climate: 1.20, leak: 190, surface: 38, fossil: 0.80 },
    { id: 'soledane',   name: 'Solédane',   trait: 'sunny, modest, mostly electric',    pop: 6, gdp: 31, climate: 0.65, leak: 140, surface: 38, fossil: 0.40 },
    { id: 'hautecime',  name: 'Hautecime',  trait: 'mountains, well-off, fuel oil',     pop: 4, gdp: 40, climate: 1.40, leak: 145, surface: 42, fossil: 0.65 },
    { id: 'ormelie',    name: 'Ormélie',    trait: 'rural, old and large houses',       pop: 5, gdp: 29, climate: 1.05, leak: 180, surface: 48, fossil: 0.60 },
    { id: 'marelune',   name: 'Marélune',   trait: 'mild coast, recent homes',          pop: 5, gdp: 35, climate: 0.85, leak: 115, surface: 41, fossil: 0.45 }
  ];

  // What the page can move.
  var DEFAULTS = {
    target: 0.80,   // national cut in 2050 against 2025 (0.80 = -80 %)
    start: 2025,    // 2025, 2030, ... 2045: nothing moves before this year, no works and flat
                    // quotas; then the quotas fall in a straight line to 2050
    budget: 40,     // subsidy budget over 25 years, G€
    comfort: 1,     // weight the State gives to discomfort (regions always use 1)
    smooth: 1       // strength of the Tikhonov term; 0 switches it off
  };

  // What it cannot. Orders of magnitude only.
  var TECH = {
    carbonFossil: 0.22, carbonClean: 0.03,  // kg CO2 per kWh of heat
    leakFloor: 45,                          // kWh/m2: as far as a deep renovation goes
    leakRef: 150, surfaceRef: 40, gdpRef: 36,
    insulation: { first: 13, deeper: 14, pace: 10 }, // k€ per unit of log-reduction
    heating:    { first: 6, deeper: 6, pace: 8 },
    heatPrice: 0.10,                        // € per kWh of heat, constant
    discomfort: 60,                         // k€ per (log-cut)^2 over five years
    regionDiscount: 0.05, stateDiscount: 0.025,
    tail: 3,                                // periods after 2050 that bills and sobriety of the last one stand for
    tikhonov: 6
  };

  var MAX_CUT = 0.985, MAX_RATE = 0.9;

  // ---------------------------------------------------------------------------
  // 2. Small dense linear algebra
  // ---------------------------------------------------------------------------

  // Inverse of a symmetric positive definite matrix (Gauss-Jordan, no pivoting needed).
  function invert(A) {
    var n = A.length, i, j, k, B = A.map(function (row, r) {
      return row.concat(row.map(function (_, c) { return r === c ? 1 : 0; }));
    });
    for (k = 0; k < n; k++) {
      var p = B[k][k];
      for (j = k; j < 2 * n; j++) B[k][j] /= p;
      for (i = 0; i < n; i++) {
        if (i === k) continue;
        var f = B[i][k];
        for (j = k; j < 2 * n; j++) B[i][j] -= f * B[k][j];
      }
    }
    return B.map(function (row) { return row.slice(n); });
  }

  // Money spent on one lever along time, as a quadratic form in the increments u[0..T-1]:
  //   works  sum_t w_t * [ first*u_t + deeper*(X_t^2 - X_{t-1}^2)/2 + pace*u_t^2/2 ]
  //   bills  sum_t W_t * bill * (1 - 0.95 X_t + 0.318 X_t^2),      X = cumulated u.
  // `deeper` makes the last points dearer than the first, `pace` makes haste dearer. The
  // bracket in `bills` is exp(-X), the heating need left, to within a hundredth up to X = 1.1: this
  // keeps everything quadratic. `reg` adds the Tikhonov term reg/2 * sum (u_t - u_{t-1})^2.
  // No works before period `from`. Returns Q and c such that money = u'Qu/2 + c'u (+ the bill of a home left as it is).
  function leverCost(k, w, W, reg, from) {
    var Q = [], c = [], a, b, t;
    for (a = 0; a < T; a++) {
      Q.push([]); c.push(k.first * w[a]);
      for (t = a; t < T; t++) c[a] -= 0.95 * k.bill * W[t];
      for (b = 0; b < T; b++) {
        var q = 0;
        for (t = Math.max(a, b); t < T; t++)
          q += k.deeper * (w[t] - (t + 1 < T ? w[t + 1] : 0)) + 0.636 * k.bill * W[t];
        if (a === b) q += k.pace * w[a] + reg * ((a > from ? 1 : 0) + (a < T - 1 ? 1 : 0));
        else if (Math.abs(a - b) === 1 && Math.min(a, b) >= from) q -= reg;
        Q[a].push(q);
      }
    }
    return { Q: Q, c: c };
  }

  function discountWeights(rate) {
    return [0, 1, 2, 3, 4].map(function (t) { return Math.pow(1 + rate, -(STEP * t + STEP / 2)); });
  }

  // Weights W of what recurs every year: heating bills and sobriety. The model stops in 2050
  // but homes do not: insulation goes on saving, and a quota met by heating less must be met
  // again. So the last period also counts for the `tail` next ones. Without this, regions
  // would stop investing near 2050 and freeze instead.
  function yearlyWeights(rate) {
    var w = discountWeights(rate), last = w[T - 1];
    for (var k = 1; k <= TECH.tail; k++) w[T - 1] += last * Math.pow(1 + rate, -STEP * k);
    return w;
  }

  // ---------------------------------------------------------------------------
  // 3. The follower: one region facing its quota
  // ---------------------------------------------------------------------------
  //
  // Heating emissions multiply: need x carbon content x (1 - sobriety). In logarithms they
  // add up, so with X, Y the cumulated log-cuts from insulation and heating and z the
  // sobriety of the period, "emissions <= quota" is the LINEAR constraint
  //        X_t + Y_t + z_t >= A_t,     A_t = ln(emissions 2025 / quota_t).
  //
  // Unknowns: v = (insulation increments, heating increments), 2T numbers, and z, T numbers.
  //   minimise  felt * [ works(v) + bills(v) - rate * bonus(v) + Tikhonov(v) ]
  //             + sum_t W_t * D/2 * z_t^2
  //   felt  = reference GDP / regional GDP: the same euro weighs more on a poor region
  //   bonus = first * v, the basic price of the works: the subsidy is a flat grant per unit of
  //           work, like many real ones, so the extra price of depth and haste is not covered.
  // Bills saved by sobriety are not listed: people already heat to the point where a degree
  // less saves what it costs in comfort, so D/2 z^2 is the net loss around that point.
  // Constraints, in this order: T quotas, 2T signs (increments >= 0), 2 technical ceilings.

  var NV = 2 * T, M = T + NV + 2;

  // Everything about a region that depends neither on its quota nor on the subsidy. Since the
  // subsidy only moves the linear term, all matrices are built and inverted once, here.
  function prepare(region, reg, from, wRegion, wState) {
    var P = TECH, i, j, k, l, t;
    var carbon0 = region.fossil * P.carbonFossil + (1 - region.fossil) * P.carbonClean;
    var capX = Math.max(0.05, Math.log(region.leak / P.leakFloor));     // insulation ceiling
    var capY = Math.max(0.05, Math.log(carbon0 / P.carbonClean));       // everything switched
    var size = region.surface / P.surfaceRef;
    var kX = size * P.leakRef / region.leak;       // a leaky home gains more per euro
    var kY = size * region.fossil / capY;          // euros per boiler, read per log-cut
    var scale = function (c, s, bill) { return { first: c.first * s, deeper: c.deeper * s, pace: c.pace * s, bill: bill }; };
    var bill = STEP * region.climate * region.leak * region.surface * P.heatPrice / 1000; // k€ per period
    var ins = scale(P.insulation, kX, bill);
    var heat = scale(P.heating, kY, 0);            // a kWh of heat costs the same after the switch
    var WR = yearlyWeights(P.regionDiscount), WS = yearlyWeights(P.stateDiscount);

    var r = {
      region: region, capX: capX, capY: capY,
      e0: region.climate * region.leak * region.surface * carbon0 / 1000, // t/inhabitant/year
      felt: P.gdpRef / region.gdp,
      from: from, w: wState, wR: WR, wS: WS, lever: [ins, heat],
      own: [leverCost(ins, wRegion, WR, reg * kX, from), leverCost(heat, wRegion, WR, reg * kY, from)],
      social: [leverCost(ins, wState, WS, 0, from), leverCost(heat, wState, WS, 0, from)],
      grant: [wRegion.map(function (w) { return w * ins.first; }), wRegion.map(function (w) { return w * heat.first; })],
      billAsIs: 0
    };
    for (t = 0; t < T; t++) r.billAsIs += WS[t] * bill;
    // Inverse on the periods where works are allowed; the others stay at zero.
    var inv = r.own.map(function (o) {
      var small = invert(o.Q.slice(from).map(function (row) { return row.slice(from); }));
      return o.Q.map(function (row, a) {
        return row.map(function (_, b) { return a < from || b < from ? 0 : small[a - from][b - from]; });
      });
    });

    // Constraint matrix on v (row j . v >= rhs j). z only enters its own quota row.
    var C = [];
    for (j = 0; j < M; j++) C.push(new Float64Array(NV));
    for (t = 0; t < T; t++) for (i = 0; i <= t; i++) { C[t][i] = 1; C[t][T + i] = 1; }
    for (i = 0; i < NV; i++) C[T + i][i] = 1;
    for (i = 0; i < T; i++) { C[M - 2][i] = -1; C[M - 1][T + i] = -1; }

    // N = Q^-1 C' tells how v moves with the multipliers; free + rate * push = what
    // the region does without any quota (and, before the signs are enforced, may be negative).
    r.N = new Float64Array(NV * M);
    r.free = new Float64Array(NV); r.push = new Float64Array(NV);
    for (l = 0; l < 2; l++) for (i = 0; i < T; i++) {
      for (k = 0; k < T; k++) {
        r.free[l * T + i] -= inv[l][i][k] * r.own[l].c[k];
        r.push[l * T + i] += inv[l][i][k] * r.grant[l][k];
        for (j = 0; j < M; j++) r.N[(l * T + i) * M + j] += inv[l][i][k] * C[j][l * T + k];
      }
    }
    // Dual matrix C Q^-1 C', and the part of the dual right-hand side that is fixed.
    r.H = new Float64Array(M * M);
    r.rhs0 = new Float64Array(M); r.rhs1 = new Float64Array(M); // constant part, part x rate
    for (j = 0; j < M; j++) for (k = 0; k < NV; k++) if (C[j][k] !== 0) {
      r.rhs0[j] -= C[j][k] * r.free[k]; r.rhs1[j] -= C[j][k] * r.push[k];
      for (i = 0; i < M; i++) r.H[j * M + i] += C[j][k] * r.N[k * M + i];
    }
    r.rhs0[M - 2] -= capX; r.rhs0[M - 1] -= capY;
    for (t = 0; t < T; t++) r.H[t * M + t] += r.felt / P.discomfort / WR[t]; // sobriety's share
    return r;
  }

  // Scratch buffers, reused so that a solve allocates almost nothing.
  var L = new Float64Array(M * M), rhs = new Float64Array(M), trial = new Float64Array(M);

  // Cholesky factor of the dual matrix restricted to the active constraints W[0..n-1].
  function factor(r, W, n) {
    for (var i = 0; i < n; i++) for (var j = 0; j <= i; j++) {
      var s = r.H[W[i] * M + W[j]];
      for (var k = 0; k < j; k++) s -= L[i * M + k] * L[j * M + k];
      L[i * M + j] = i === j ? Math.sqrt(s) : s / L[j * M + j];
    }
  }
  function backsolve(x, n) { // solves L L' x = x in place
    var i, k, s;
    for (i = 0; i < n; i++) { s = x[i]; for (k = 0; k < i; k++) s -= L[i * M + k] * x[k]; x[i] = s / L[i * M + i]; }
    for (i = n - 1; i >= 0; i--) { s = x[i]; for (k = i + 1; k < n; k++) s -= L[k * M + i] * x[k]; x[i] = s / L[i * M + i]; }
  }

  // Exact response of a region to (cut, rate). Active-set method on the dual problem:
  // add the most violated constraint, solve the KKT system with the active ones as
  // equalities, drop any whose multiplier would turn negative, repeat. Each round strictly
  // raises the dual value, so the method stops, and it stops at the KKT point.
  // Also returns the derivatives of what the State looks at.
  function respond(r, calendar, cut, rate, W0) {
    var felt = r.felt, D = TECH.discomfort, ratio = felt / D;
    var lam = new Float64Array(M), W = [], inW = new Uint8Array(M), i, j, k, n, s;

    for (i = 0; i < M; i++) rhs[i] = r.rhs0[i] + rate * r.rhs1[i];
    for (i = 0; i < T; i++) rhs[i] -= Math.log(1 - cut * calendar[i]); // = + A_t

    // Warm start: keep the previous active set if its multipliers are still all positive.
    if (W0 && W0.length) {
      n = W0.length; factor(r, W0, n);
      for (i = 0; i < n; i++) trial[i] = rhs[W0[i]];
      backsolve(trial, n);
      for (i = 0; i < n && trial[i] > 0; i++);
      if (i === n) for (W = W0.slice(), i = 0; i < n; i++) { lam[W[i]] = trial[i]; inW[W[i]] = 1; }
    }

    for (var round = 0; round < 200; round++) {
      var worst = 1e-11, add = -1;
      for (j = 0; j < M; j++) {
        if (inW[j]) continue;
        s = rhs[j];
        for (i = 0; i < W.length; i++) s -= r.H[j * M + W[i]] * lam[W[i]];
        if (s > worst) { worst = s; add = j; }
      }
      if (add < 0) break;
      W.push(add); inW[add] = 1;
      for (;;) {
        n = W.length; factor(r, W, n);
        for (i = 0; i < n; i++) trial[i] = rhs[W[i]];
        backsolve(trial, n);
        var step = 1, out = -1;
        for (i = 0; i < n; i++) if (trial[i] <= 0) {
          s = lam[W[i]] / (lam[W[i]] - trial[i]);
          if (s < step) { step = s; out = i; }
        }
        for (i = 0; i < n; i++) lam[W[i]] += step * (trial[i] - lam[W[i]]);
        if (out < 0) break;
        lam[W[out]] = 0; inW[W[out]] = 0; W.splice(out, 1);
      }
    }

    // Back to the primal: stationarity gives v and z from the multipliers.
    var v = new Float64Array(NV), z = new Float64Array(T);
    n = W.length;
    for (k = 0; k < NV; k++) { s = r.free[k] + rate * r.push[k]; for (i = 0; i < n; i++) s += r.N[k * M + W[i]] * lam[W[i]]; v[k] = s; }
    for (i = 0; i < n; i++) if (W[i] >= T && W[i] < M - 2) v[W[i] - T] = 0; // exactly, not 1e-17
    for (i = 0; i < T; i++) z[i] = ratio * lam[i] / r.wR[i];

    // What the State looks at: money, discomfort, basic price of the works (the grant's base).
    var res = { v: v, z: z, lam: lam, W: W, rate: rate };
    var g = new Float64Array(NV), money = r.billAsIs, base = 0, dis = 0, l, a, b;
    for (l = 0; l < 2; l++) for (a = 0; a < T; a++) {
      var S = r.social[l], u = v[l * T + a];
      s = 0; for (b = 0; b < T; b++) s += S.Q[a][b] * v[l * T + b];
      g[l * T + a] = s + S.c[a];
      money += u * (s / 2 + S.c[a]); base += r.lever[l].first * u;
    }
    for (i = 0; i < T; i++) dis += r.wS[i] * D / 2 * z[i] * z[i];
    res.cost = money; res.base = base; res.dis = dis;

    // Their slopes, by differentiating the same KKT system with the active set held:
    // first along the cut, then along the subsidy rate.
    factor(r, W, n);
    for (var along = 0; along < 2; along++) {
      for (i = 0; i < n; i++) {
        j = W[i];
        trial[i] = along ? r.rhs1[j] : j < T ? calendar[j] / (1 - cut * calendar[j]) : 0;
      }
      backsolve(trial, n);
      var dCost = 0, dBase = 0, dDis = 0;
      for (k = 0; k < NV; k++) {
        s = along ? r.push[k] : 0;
        for (i = 0; i < n; i++) s += r.N[k * M + W[i]] * trial[i];
        dCost += g[k] * s; dBase += r.lever[k < T ? 0 : 1].first * s;
      }
      for (i = 0; i < n; i++) if ((j = W[i]) < T) dDis += r.wS[j] * D * z[j] * ratio * trial[i] / r.wR[j];
      if (along) { res.costRate = dCost; res.baseRate = dBase; res.disRate = dDis; }
      else { res.costCut = dCost; res.baseCut = dBase; res.disCut = dDis; }
    }
    return res;
  }

  // Residuals of the region's KKT conditions, recomputed from the primal problem, not from
  // the dual system the solver works on, in k€ per inhabitant for stationarity and complementarity.
  function kktResiduals(r, calendar, cut, out) {
    var felt = r.felt, D = TECH.discomfort, lam = out.lam, v = out.v, z = out.z;
    var stat = 0, feas = 0, comp = 0, l, a, b, t;
    for (l = 0; l < 2; l++) for (a = r.from; a < T; a++) {
      var g = r.own[l].c[a] - out.rate * r.grant[l][a];
      for (b = 0; b < T; b++) g += r.own[l].Q[a][b] * v[l * T + b];
      for (t = a; t < T; t++) g -= lam[t];
      g += lam[M - 2 + l] - lam[T + l * T + a];
      stat = Math.max(stat, Math.abs(felt * g));
      feas = Math.max(feas, -v[l * T + a]);
      comp = Math.max(comp, Math.abs(felt * lam[T + l * T + a] * v[l * T + a]));
    }
    var X = 0, Y = 0;
    for (t = 0; t < T; t++) {
      X += v[t]; Y += v[T + t];
      var slack = X + Y + z[t] + Math.log(1 - cut * calendar[t]);
      stat = Math.max(stat, Math.abs(r.wR[t] * D * z[t] - felt * lam[t]));
      feas = Math.max(feas, -slack);
      comp = Math.max(comp, Math.abs(felt * lam[t] * slack));
    }
    feas = Math.max(feas, X - r.capX, Y - r.capY);
    comp = Math.max(comp, Math.abs(felt * lam[M - 2] * (r.capX - X)), Math.abs(felt * lam[M - 1] * (r.capY - Y)));
    var sign = 0; for (t = 0; t < M; t++) sign = Math.max(sign, -lam[t]);
    return { stationarity: stat, feasibility: Math.max(0, feas), complementarity: comp, dualSign: sign };
  }

  // ---------------------------------------------------------------------------
  // 4. The leader: splitting the national cut
  // ---------------------------------------------------------------------------

  function World(params) {
    var p = this.p = params;
    var wR = discountWeights(TECH.regionDiscount), wS = discountWeights(TECH.stateDiscount);
    var self = this, from = (p.start - YEARS[0]) / STEP;
    this.calendar = YEARS.slice(1).map(function (y) {
      return y <= p.start ? 0 : (y - p.start) / (2050 - p.start);
    });
    this.regs = params.regions.map(function (g) { return prepare(g, TECH.tikhonov * p.smooth, from, wR, wS); });
    this.pop = params.regions.map(function (g) { return g.pop; });
    this.mt = this.regs.map(function (r, i) { return r.e0 * self.pop[i]; });  // Mt/year in 2025
    this.mt0 = this.mt.reduce(function (a, b) { return a + b; }, 0);
    this.warm = this.regs.map(function () { return null; });
  }

  World.prototype.responses = function (cuts, rate) {
    var self = this;
    return this.regs.map(function (r, i) {
      var out = respond(r, self.calendar, cuts[i], rate, self.warm[i]);
      self.warm[i] = out.W;
      return out;
    });
  };

  // Subsidy rate that spends the whole budget for a given split. Spending grows with the
  // rate, so a Newton iteration kept inside a shrinking bracket finds it.
  World.prototype.clear = function (cuts, guess) {
    var lo = 0, hi = MAX_RATE, rate = Math.min(MAX_RATE, Math.max(0, guess)), B = this.p.budget, out, it, i;
    if (B <= 0) return { rate: 0, out: this.responses(cuts, 0), free: false };
    for (it = 0; it < 60; it++) {
      out = this.responses(cuts, rate);
      var spent = 0, slope = 0;
      for (i = 0; i < out.length; i++) {
        spent += this.pop[i] * rate * out[i].base;
        slope += this.pop[i] * (out[i].base + rate * out[i].baseRate);
      }
      if (Math.abs(spent - B) < 1e-10 * (1 + B)) return { rate: rate, out: out, free: true, slope: slope };
      if (spent < B) { if (rate >= MAX_RATE) return { rate: rate, out: out, free: false }; lo = rate; } else hi = rate;
      var next = rate + (B - spent) / slope;
      rate = next > lo && next < hi ? next : (next >= hi && hi === MAX_RATE ? MAX_RATE : (lo + hi) / 2);
      if (hi - lo < 1e-15) break;
    }
    return { rate: rate, out: out, free: true, slope: slope };
  };

  // National total the State minimises: works + heating bills + comfort weight x discomfort. Subsidies
  // are a transfer, so they do not count as a cost.
  World.prototype.total = function (out) {
    var s = 0;
    for (var i = 0; i < out.length; i++) s += this.pop[i] * (out[i].cost + this.p.comfort * out[i].dis);
    return s;
  };

  // Slope of the national total along each regional cut, subsidy rate adjusting to the budget.
  World.prototype.slopes = function (out, rate, budgetPrice) {
    var self = this, w = this.p.comfort;
    return out.map(function (o, i) {
      return self.pop[i] * (o.costCut + w * o.disCut + budgetPrice * rate * o.baseCut);
    });
  };
  World.prototype.budgetPrice = function (state) {
    if (!state.free) return 0;
    var g = 0, w = this.p.comfort;
    for (var i = 0; i < state.out.length; i++) g += this.pop[i] * (state.out[i].costRate + w * state.out[i].disRate);
    return -g / state.slope;
  };

  // Reference split: effort (in log-cut) proportional to GDP per inhabitant. The log form
  // keeps every regional cut below 100 % whatever the national target.
  World.prototype.gdpSplit = function () {
    var self = this;
    return this.balance(function (k) {
      return self.regs.map(function (r) { return Math.min(MAX_CUT, 1 - Math.exp(-k * r.region.gdp / TECH.gdpRef)); });
    }, 0, 50);
  };

  // Finds k such that the cuts f(k), increasing in k, add up exactly to the national cut.
  World.prototype.balance = function (f, lo, hi) {
    var goal = this.p.target * this.mt0, cuts, i, it, s;
    for (it = 0; it < 80; it++) {
      var k = (lo + hi) / 2; cuts = f(k);
      for (s = 0, i = 0; i < cuts.length; i++) s += this.mt[i] * cuts[i];
      if (s < goal) lo = k; else hi = k;
      if (Math.abs(s - goal) < 1e-14 * this.mt0) break;
    }
    return cuts;
  };

  // Projected Newton on the regional cuts. The total is a sum over regions, so its curvature
  // is (nearly) diagonal and one extra round of responses measures it. Every accepted step
  // lowers the total: started from the GDP split, the result cannot be worse than it.
  // Slopes jump where a region hits a ceiling or its quota stops biting. There the slope seen
  // between two iterates is steeper than the local one; keeping the larger limits zigzags.
  // An optimum may sit exactly on such a jump: the marginal price of that region is then an
  // interval, and `statePricePerTonne` shows one end of it.
  World.prototype.optimise = function (cuts, guess) {
    var self = this, n = cuts.length, state = this.clear(cuts, guess), value = this.total(state.out);
    var it, i, oldCuts = null, oldG = null, flat = 0;
    for (it = 0; it < 15; it++) {
      var bp = this.budgetPrice(state), g = this.slopes(state.out, state.rate, bp);
      var h = 1e-4, shifted = cuts.map(function (c) { return c > 0.5 ? c - h : c + h; });
      var g2 = this.slopes(this.responses(shifted, state.rate), state.rate, bp);
      var curv = g.map(function (x, k) {
        var local = Math.abs((g2[k] - x) / (shifted[k] - cuts[k]));
        var seen = oldG && Math.abs(cuts[k] - oldCuts[k]) > 1e-9 ? (x - oldG[k]) / (cuts[k] - oldCuts[k]) : 0;
        return Math.max(1e-2 * self.mt[k], local, seen);
      });
      oldCuts = cuts; oldG = g;
      // Newton step under "the national sum is met": one price per tonne for all regions.
      var goal = this.balance(function (price) {
        return cuts.map(function (c, k) {
          return Math.min(MAX_CUT, Math.max(0, c - (g[k] - price * self.mt[k]) / curv[k]));
        });
      }, -1e4, 1e4);
      var slope = 0, size = 0;
      for (i = 0; i < n; i++) { slope += g[i] * (goal[i] - cuts[i]); size = Math.max(size, Math.abs(goal[i] - cuts[i])); }
      if (size < 1e-8 || slope > -1e-11 * value) break;
      var step = 1, moved = false;
      for (var tries = 0; tries < 25; tries++, step /= 2) {
        var next = cuts.map(function (c, k) { return c + step * (goal[k] - c); });
        var st = this.clear(next, state.rate), val = this.total(st.out);
        if (val < value + 1e-4 * step * slope) { cuts = next; state = st; moved = true; flat = val < value * (1 - 1e-8) ? 0 : flat + 1; value = val; break; }
      }
      if (!moved || flat === 2) break; // two rounds without a gain of 1e-8: done
    }
    return this.trade(cuts, state, value, it);
  };

  // Newton stalls where slopes jump, and it only sees its neighbourhood, while a bilevel
  // problem need not be convex. So finish by trading: price a little more effort in every
  // region and a little less, let the region where more is cheapest take over from the one
  // where less saves most, keep the trade if the total drops, else try a smaller one.
  World.prototype.trade = function (cuts, state, value, it) {
    var self = this, n = cuts.length, price = function (move, bp) {
      var c = cuts.map(function (x, k) { return Math.min(MAX_CUT, Math.max(0, x + move / self.mt[k])); });
      return self.slopes(self.responses(c, state.rate), state.rate, bp).map(function (g, k) { return g / self.mt[k]; });
    };
    for (var d = 4e-3 * this.mt0; d > 1e-5 * this.mt0 && it < 100; it++) {
      var bp = this.budgetPrice(state), more = price(d, bp), less = price(-d, bp), up = -1, down = -1, k;
      for (k = 0; k < n; k++) {
        if (cuts[k] + d / this.mt[k] <= MAX_CUT && (up < 0 || more[k] < more[up])) up = k;
        if (cuts[k] - d / this.mt[k] >= 0 && (down < 0 || less[k] > less[down])) down = k;
      }
      if (up >= 0 && down >= 0 && up !== down && less[down] > more[up]) {
        var next = cuts.slice(); next[up] += d / this.mt[up]; next[down] -= d / this.mt[down];
        var st = this.clear(next, state.rate), val = this.total(st.out);
        if (val < value) { cuts = next; state = st; value = val; continue; }
      }
      d /= 2;
    }
    return { cuts: cuts, state: state, iterations: it };
  };

  // ---------------------------------------------------------------------------
  // 5. Reporting
  // ---------------------------------------------------------------------------

  World.prototype.report = function (cuts, state) {
    var self = this, rate = state.rate, w = this.p.comfort;
    var slopes = this.slopes(state.out, rate, this.budgetPrice(state));
    var nat = {
      cuts: cuts.slice(), subsidyRate: rate, subsidySpent: 0, works: 0, bills: 0, cost: 0, discomfort: 0, objective: 0,
      service: 0, emissions: YEARS.map(function () { return 0; }), cumulative: 0,
      kkt: { stationarity: 0, feasibility: 0, complementarity: 0, dualSign: 0 }
    };
    var popAll = this.pop.reduce(function (a, b) { return a + b; }, 0);

    nat.regions = this.regs.map(function (r, i) {
      var o = state.out[i], pop = self.pop[i], X = 0, Y = 0, t;
      var full = 1 - Math.exp(-r.capY);
      var R = {
        id: r.region.id, name: r.region.name, cut: cuts[i],
        quota: [r.e0], emissions: [r.e0],                    // t CO2 per inhabitant and year
        insulation: [0], heating: [0], sobriety: [0],        // shares, see below
        works: [], worksCost: 0,                             // k€ per inhabitant: by period, then discounted sum
        multipliers: { quota: [], quotaPrice: [], insulationCap: r.felt * o.lam[M - 2], heatingCap: r.felt * o.lam[M - 1] },
        cost: o.cost, billsCost: 0, discomfort: o.dis, subsidy: rate * o.base,
        statePricePerTonne: slopes[i] / self.mt[i],          // k€ per yearly tonne cut in 2050
        kkt: kktResiduals(r, self.calendar, cuts[i], o)
      };
      var works = function (l, before, u) { // undiscounted price of u more units, `before` done
        var k = r.lever[l];
        return k.first * u + k.deeper * (before * u + u * u / 2) + k.pace * u * u / 2;
      };
      for (t = 0; t < T; t++) {
        R.works.push(works(0, X, o.v[t]) + works(1, Y, o.v[T + t]));
        R.worksCost += r.w[t] * R.works[t];
        X += o.v[t]; Y += o.v[T + t];
        var quota = r.e0 * (1 - cuts[i] * self.calendar[t]);
        R.quota.push(quota);
        R.emissions.push(r.e0 * Math.exp(-X - Y - o.z[t]));
        R.insulation.push(1 - Math.exp(-X));                 // share of the heating need removed
        R.heating.push((1 - Math.exp(-Y)) / full);           // share of fossil heating replaced
        R.sobriety.push(1 - Math.exp(-o.z[t]));              // share of the comfort given up
        R.multipliers.quota.push(r.felt * o.lam[t]);         // k€ per unit of log-cut, discounted
        // What the region would pay, at that date, to emit one more tonne (€ per tonne).
        R.multipliers.quotaPrice.push(1000 * r.felt * o.lam[t] / r.wR[t] / (STEP * quota));
      }
      R.billsCost = R.cost - R.worksCost;
      R.service = 1 - (R.sobriety[1] + R.sobriety[2] + R.sobriety[3] + R.sobriety[4] + R.sobriety[5]) / T;

      nat.works += pop * R.worksCost; nat.bills += pop * R.billsCost;
      nat.subsidySpent += pop * R.subsidy; nat.cost += pop * R.cost; nat.discomfort += pop * R.discomfort;
      nat.service += pop * R.service / popAll;
      R.emissions.forEach(function (e, k) { nat.emissions[k] += pop * e; });
      for (var key in nat.kkt) nat.kkt[key] = Math.max(nat.kkt[key], R.kkt[key]);
      return R;
    });
    nat.objective = nat.cost + w * nat.discomfort;
    for (var t = 1; t <= T; t++) nat.cumulative += STEP * (nat.emissions[t - 1] + nat.emissions[t]) / 2; // Mt, 2025-2050
    return nat;
  };

  // ---------------------------------------------------------------------------
  // 6. Public API
  // ---------------------------------------------------------------------------

  function clamp(x, lo, hi, fallback) {
    x = Number(x);
    return x === x ? Math.min(hi, Math.max(lo, x)) : fallback;
  }
  function read(params) {
    var q = params || {}, d = DEFAULTS, get = function (k) { return q[k] === undefined || q[k] === null ? d[k] : q[k]; };
    return {
      target: clamp(get('target'), 0, 0.95, d.target), start: STEP * Math.round(clamp(get('start'), 2025, 2045, d.start) / STEP),
      budget: clamp(get('budget'), 0, 1000, d.budget), comfort: clamp(get('comfort'), 0, 20, d.comfort),
      smooth: clamp(get('smooth'), 0, 20, d.smooth), regions: q.regions || REGIONS
    };
  }

  function solve(params) {
    var p = read(params), world = new World(p);
    var gdp = world.gdpSplit(), base = world.clear(gdp, 0.2);
    var best = world.optimise(gdp, base.rate);
    var optimum = world.report(best.cuts, best.state), baseline = world.report(gdp, base);
    return {
      params: p, years: YEARS.slice(),
      national: {
        initial: world.mt0,
        quota: [world.mt0].concat(world.calendar.map(function (c) { return world.mt0 * (1 - p.target * c); }))
      },
      optimum: optimum, baseline: baseline,
      gain: {                                     // optimum against baseline, positive = better
        objective: 1 - optimum.objective / (baseline.objective || 1),
        cost: 1 - optimum.cost / (baseline.cost || 1),
        service: optimum.service - baseline.service
      },
      iterations: best.iterations
    };
  }

  // Same followers, but the visitor plays the State: `cuts` is any list of regional cuts.
  // They are used as given; `met` says whether they add up to the national target.
  function evaluate(cuts, params) {
    var p = read(params), world = new World(p);
    cuts = cuts.map(function (c) { return clamp(c, 0, MAX_CUT, 0); });
    var out = world.report(cuts, world.clear(cuts, 0.2)), s = 0;
    cuts.forEach(function (c, i) { s += c * world.mt[i]; });
    out.nationalCut = s / world.mt0;
    out.met = out.nationalCut >= p.target - 1e-9;
    return out;
  }

  // 2050 cut needed when starting in `start` so that total emissions over 2025-2050 equal
  // those of an effort started in 2025. Returns null when even a 95 % cut is not enough.
  function sameCarbonTarget(target, start) {
    var area = function (s) { return (2050 - s) / 2; }; // area above a line falling from s to 2050
    var needed = target * area(2025) / area(start);
    return needed <= 0.95 ? needed : null;
  }

  root.Partage = {
    regions: REGIONS, defaults: DEFAULTS, years: YEARS, tech: TECH,
    solve: solve, evaluate: evaluate, sameCarbonTarget: sameCarbonTarget
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
