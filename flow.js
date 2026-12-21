/*
 * Live teaser: two toy particle simulations of the R-WGF update.
 *
 *   Sphere S^2            samples are unit vectors, the data are points on the sphere.
 *   Product of simplices  samples are three categorical distributions (one per word),
 *                         the data are three sentences, i.e. three vertices.
 *
 * Every step estimates the drift of the selected objective (Sinkhorn, MMD or KL)
 * from the particles and the data, and then moves the particles:
 *
 *   Riemannian  the metric map turns the ambient direction into a tangent velocity
 *               (P_x on the sphere, G_x on the simplex) and a retraction keeps the
 *               sample on the manifold.
 *   Euclidean   the ambient direction is added to the sample as it is.
 *
 * This illustrates the update rule. It is not an experiment from the paper.
 * The file is self-contained: removing the #flow element from the page disables it.
 */
(function () {
  "use strict";

  const root = document.getElementById("flow");
  if (!root) {
    return;
  }

  const TWO_PI = 2 * Math.PI;
  const STEP_MS = 1000 / 60;
  const HOLD_MS = 2600; // rest on the final state before the loop starts again
  const FADE_MS = 260;
  const TINY = 1e-280;
  const OBJECTIVES = ["sinkhorn", "mmd", "kl"];
  const INK_OFF = "#1f2329"; // samples and paths that left the manifold

  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussianFrom(rng) {
    return function () {
      let u = 0;
      while (u === 0) {
        u = rng();
      }
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(TWO_PI * rng());
    };
  }

  function setText(el, value) {
    if (el && el.textContent !== value) {
      el.textContent = value;
    }
  }

  function fitCanvas(canvas, W, H) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    return dpr;
  }

  /* ====================================================================
   * Scene 1: the sphere S^2
   * ================================================================== */
  function createSphere(el) {
    const stage = el && el.querySelector(".flow-stage");
    const canvas = stage && stage.querySelector("canvas");
    const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
    if (!ctx) {
      return null;
    }

    const N = 140; // particles
    const M = 140; // data points
    const MAX_STEPS = 440;
    const CALM_MOVE = 1.5e-4; // settled: the mean step is below this ...
    const MOVER = 1e-3; // ... and no sample still takes steps longer than this ...
    const CALM_STEPS = 30; // ... for this many steps in a row
    const CAP_GEODESIC = 0.012; // cap on the length of one step (the paper caps tangent velocities too)
    const CAP_EUCLID = 0.012;
    const OFF_TOL = 0.005; // | |x| - 1 | above this counts as "off the sphere"
    const STEM_TOL = 0.02;
    const HIST = 240; // trail vertices kept per particle
    const TRAIL_GAP2 = 0.03 * 0.03;

    const COLOR = {
      particle: "#8a62a6",
      data: "#3f454e",
      trail: "#8a62a6",
      gratFront: "rgba(84, 76, 112, 0.2)",
      gratBack: "rgba(84, 76, 112, 0.22)",
      rim: "rgba(84, 76, 112, 0.45)",
    };

    // Scales (Sinkhorn regularization eps, kernel bandwidth bw) and step sizes eta.
    // A step size that is too large makes the samples jitter around the data instead of settling
    // (for MMD with bw 0.35 that starts near eta = 2).
    const CONFIG = {
      sinkhorn: {
        riemannian: { eps: 0.03, eta: 0.09 },
        euclidean: { eps: 0.03, eta: 0.09 },
      },
      mmd: {
        riemannian: { bw: 0.35, eta: 1 },
        euclidean: { bw: 0.35, eta: 1 },
      },
      kl: {
        riemannian: { bw: 0.3, eta: 0.02 },
        euclidean: { bw: 0.3, eta: 0.02 },
      },
    };

    const X = new Float64Array(N * 3); // samples
    const Y = new Float64Array(M * 3); // data
    const V = new Float64Array(N * 3); // ambient descent direction
    const Dqp = new Float64Array(N * M); // squared chordal distances, model-data
    const Dqq = new Float64Array(N * N); // squared chordal distances, model-model
    const Cqp = new Float64Array(N * M); // transport cost
    const Cqq = new Float64Array(N * N);
    const Lqp = new Float64Array(N * M); // length factor of the log map
    const Lqq = new Float64Array(N * N);
    const Kqp = new Float64Array(N * M); // Gibbs kernels
    const Kqq = new Float64Array(N * N);
    const su = new Float64Array(N);
    const sv = new Float64Array(M);
    const ss = new Float64Array(N);
    const tmp = new Float64Array(N);
    const off = new Uint8Array(N);
    const radius = new Float32Array(N);
    const hist = new Float32Array(N * HIST * 3);
    const histOff = new Uint8Array(N * HIST);
    const histLen = new Uint16Array(N);

    const scene = { kind: "sphere", el, step: 0, calm: 0, done: false, offCount: 0, config: CONFIG, samples: X, data: Y };
    const view = { W: 0, H: 0, dpr: 1, cx: 0, cy: 0, R: 0, yaw: 0.5, pitch: 0.36, dragging: false, idle: 0, body: "#f3f1f8" };

    function put(target, index, lat, lon) {
      const c = Math.cos(lat);
      target[index * 3] = c * Math.sin(lon);
      target[index * 3 + 1] = Math.sin(lat);
      target[index * 3 + 2] = c * Math.cos(lon);
    }

    // The data: a wavy band around the globe and two caps. Fixed, like a dataset.
    (function makeData() {
      const rng = mulberry32(20270);
      const gauss = gaussianFrom(rng);
      const band = 100;
      for (let k = 0; k < band; k++) {
        const lon = (TWO_PI * (k + rng())) / band;
        put(Y, k, 0.42 * Math.sin(3 * lon) + 0.035 * gauss(), lon);
      }
      const caps = [
        [1.02, 0.7],
        [-1.0, 3.7],
      ];
      for (let k = band; k < M; k++) {
        const cap = caps[(k - band) % caps.length];
        put(Y, k, cap[0], cap[1]);
        let norm = 0;
        for (let c = 0; c < 3; c++) {
          Y[k * 3 + c] += 0.1 * gauss();
          norm += Y[k * 3 + c] * Y[k * 3 + c];
        }
        norm = Math.sqrt(norm);
        for (let c = 0; c < 3; c++) {
          Y[k * 3 + c] /= norm;
        }
      }
    })();

    scene.reset = function (seed) {
      const gauss = gaussianFrom(mulberry32(seed * 7919 + 13));
      for (let n = 0; n < N; n++) {
        let norm = 0;
        for (let c = 0; c < 3; c++) {
          X[n * 3 + c] = gauss();
          norm += X[n * 3 + c] * X[n * 3 + c];
        }
        norm = Math.sqrt(norm) || 1;
        for (let c = 0; c < 3; c++) {
          X[n * 3 + c] /= norm;
        }
        radius[n] = 1;
        off[n] = 0;
        histLen[n] = 0;
      }
      su.fill(1);
      sv.fill(1);
      ss.fill(1);
      scene.step = 0;
      scene.calm = 0;
      scene.done = false;
      scene.offCount = 0;
      record(true);
    };

    /* ---------- drifts (Table 1: sphere row, and the Euclidean row for the baseline) ---------- */

    function distances() {
      for (let n = 0; n < N; n++) {
        const x0 = X[n * 3];
        const x1 = X[n * 3 + 1];
        const x2 = X[n * 3 + 2];
        const row = n * M;
        for (let k = 0; k < M; k++) {
          const a = x0 - Y[k * 3];
          const b = x1 - Y[k * 3 + 1];
          const c = x2 - Y[k * 3 + 2];
          Dqp[row + k] = a * a + b * b + c * c;
        }
        Dqq[n * N + n] = 0;
        for (let j = n + 1; j < N; j++) {
          const a = x0 - X[j * 3];
          const b = x1 - X[j * 3 + 1];
          const c = x2 - X[j * 3 + 2];
          const d = a * a + b * b + c * c;
          Dqq[n * N + j] = d;
          Dqq[j * N + n] = d;
        }
      }
    }

    // Riemannian: geodesic cost d^2 / 2 with d = arccos(x.y). Its gradient is minus the log map,
    // log_x(y) = (d / sin d) P_x (y - x). Euclidean: cost |x - y|^2 / 2, gradient -(y - x).
    function transportCosts(D, C, L, riemannian) {
      for (let i = 0; i < D.length; i++) {
        if (riemannian) {
          const chord = Math.sqrt(D[i]);
          const d = 2 * Math.asin(chord >= 2 ? 1 : 0.5 * chord);
          C[i] = 0.5 * d * d;
          L[i] = d < 1e-4 ? 1 : Math.min(d / Math.sin(d), 12);
        } else {
          C[i] = 0.5 * D[i];
          L[i] = 1;
        }
      }
    }

    // Sinkhorn divergence: V = E_{pi_qp(.|x)}[log_x y] - E_{pi_qq(.|x)}[log_x x'].
    // Scaling iterations on the Gibbs kernels, warm-started from the previous step.
    function fieldSinkhorn(eps, iterations, selfIterations) {
      const inv = 1 / eps;

      for (let n = 0; n < N; n++) {
        const row = n * M;
        let lowest = Infinity;
        for (let k = 0; k < M; k++) {
          if (Cqp[row + k] < lowest) {
            lowest = Cqp[row + k];
          }
        }
        for (let k = 0; k < M; k++) {
          Kqp[row + k] = Math.exp((lowest - Cqp[row + k]) * inv);
        }
      }
      for (let i = 0; i < N * N; i++) {
        Kqq[i] = Math.exp(-Cqq[i] * inv);
      }

      for (let it = 0; it < iterations; it++) {
        for (let n = 0; n < N; n++) {
          const row = n * M;
          let s = 0;
          for (let k = 0; k < M; k++) {
            s += Kqp[row + k] * sv[k];
          }
          su[n] = 1 / (N * (s > TINY ? s : TINY));
        }
        for (let k = 0; k < M; k++) {
          let s = 0;
          for (let n = 0; n < N; n++) {
            s += Kqp[n * M + k] * su[n];
          }
          sv[k] = 1 / (M * (s > TINY ? s : TINY));
        }
      }

      // Symmetric self problem, damped fixed-point iterations.
      for (let it = 0; it < selfIterations; it++) {
        for (let n = 0; n < N; n++) {
          const row = n * N;
          let s = 0;
          for (let j = 0; j < N; j++) {
            s += Kqq[row + j] * ss[j];
          }
          tmp[n] = 1 / (N * (s > TINY ? s : TINY));
        }
        for (let n = 0; n < N; n++) {
          ss[n] = Math.sqrt(ss[n] * tmp[n]);
        }
      }

      for (let n = 0; n < N; n++) {
        const x0 = X[n * 3];
        const x1 = X[n * 3 + 1];
        const x2 = X[n * 3 + 2];

        let row = n * M;
        let s = 0;
        let a0 = 0;
        let a1 = 0;
        let a2 = 0;
        for (let k = 0; k < M; k++) {
          const w = Kqp[row + k] * sv[k];
          if (w === 0) {
            continue;
          }
          s += w;
          const wl = w * Lqp[row + k];
          a0 += wl * (Y[k * 3] - x0);
          a1 += wl * (Y[k * 3 + 1] - x1);
          a2 += wl * (Y[k * 3 + 2] - x2);
        }
        s = s > TINY ? s : TINY;
        a0 /= s;
        a1 /= s;
        a2 /= s;

        row = n * N;
        s = 0;
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let j = 0; j < N; j++) {
          const w = Kqq[row + j] * ss[j];
          if (w === 0) {
            continue;
          }
          s += w;
          const wl = w * Lqq[row + j];
          b0 += wl * (X[j * 3] - x0);
          b1 += wl * (X[j * 3 + 1] - x1);
          b2 += wl * (X[j * 3 + 2] - x2);
        }
        s = s > TINY ? s : TINY;
        V[n * 3] = a0 - b0 / s;
        V[n * 3 + 1] = a1 - b1 / s;
        V[n * 3 + 2] = a2 - b2 / s;
      }
    }

    // MMD with the chordal Gaussian kernel: V = E_p[grad k(x, Y)] - E_q[grad k(x, X')].
    function fieldMMD(bw) {
      const inv = 1 / (bw * bw);

      for (let n = 0; n < N; n++) {
        const x0 = X[n * 3];
        const x1 = X[n * 3 + 1];
        const x2 = X[n * 3 + 2];
        let row = n * M;
        let a0 = 0;
        let a1 = 0;
        let a2 = 0;
        for (let k = 0; k < M; k++) {
          const w = Math.exp(-0.5 * Dqp[row + k] * inv);
          a0 += w * (Y[k * 3] - x0);
          a1 += w * (Y[k * 3 + 1] - x1);
          a2 += w * (Y[k * 3 + 2] - x2);
        }
        row = n * N;
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let j = 0; j < N; j++) {
          if (j === n) {
            continue;
          }
          const w = Math.exp(-0.5 * Dqq[row + j] * inv);
          b0 += w * (X[j * 3] - x0);
          b1 += w * (X[j * 3 + 1] - x1);
          b2 += w * (X[j * 3 + 2] - x2);
        }
        V[n * 3] = inv * (a0 / M - b0 / N);
        V[n * 3 + 1] = inv * (a1 / M - b1 / N);
        V[n * 3 + 2] = inv * (a2 / M - b2 / N);
      }
    }

    // KL with Parzen estimates on the same kernel: V = grad log p_hat(x) - grad log q_hat(x).
    function fieldKL(bw) {
      const inv = 1 / (bw * bw);

      for (let n = 0; n < N; n++) {
        const x0 = X[n * 3];
        const x1 = X[n * 3 + 1];
        const x2 = X[n * 3 + 2];

        let row = n * M;
        let lowest = Infinity;
        for (let k = 0; k < M; k++) {
          if (Dqp[row + k] < lowest) {
            lowest = Dqp[row + k];
          }
        }
        let s = 0;
        let a0 = 0;
        let a1 = 0;
        let a2 = 0;
        for (let k = 0; k < M; k++) {
          const w = Math.exp(-0.5 * (Dqp[row + k] - lowest) * inv);
          s += w;
          a0 += w * (Y[k * 3] - x0);
          a1 += w * (Y[k * 3 + 1] - x1);
          a2 += w * (Y[k * 3 + 2] - x2);
        }
        a0 /= s;
        a1 /= s;
        a2 /= s;

        row = n * N;
        lowest = Infinity;
        for (let j = 0; j < N; j++) {
          if (j !== n && Dqq[row + j] < lowest) {
            lowest = Dqq[row + j];
          }
        }
        s = 0;
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let j = 0; j < N; j++) {
          if (j === n) {
            continue;
          }
          const w = Math.exp(-0.5 * (Dqq[row + j] - lowest) * inv);
          s += w;
          b0 += w * (X[j * 3] - x0);
          b1 += w * (X[j * 3 + 1] - x1);
          b2 += w * (X[j * 3 + 2] - x2);
        }
        s = s > TINY ? s : TINY;
        V[n * 3] = inv * (a0 - b0 / s);
        V[n * 3 + 1] = inv * (a1 - b1 / s);
        V[n * 3 + 2] = inv * (a2 - b2 / s);
      }
    }

    scene.advance = function (objective, geometry) {
      const riemannian = geometry === "riemannian";
      const cfg = CONFIG[objective][geometry];

      distances();
      if (objective === "sinkhorn") {
        transportCosts(Dqp, Cqp, Lqp, riemannian);
        transportCosts(Dqq, Cqq, Lqq, riemannian);
        fieldSinkhorn(cfg.eps, scene.step === 0 ? 60 : 8, scene.step === 0 ? 24 : 4);
      } else if (objective === "mmd") {
        fieldMMD(cfg.bw);
      } else {
        fieldKL(cfg.bw);
      }

      let maxMove = 0;
      let sumMove = 0;
      let movers = 0;
      let offCount = 0;

      for (let n = 0; n < N; n++) {
        const o = n * 3;
        let v0 = V[o];
        let v1 = V[o + 1];
        let v2 = V[o + 2];
        let move = 0;

        if (riemannian) {
          // Tangent velocity P_x v, then the exponential map: cos(r) x + sin(r) v / |v|.
          const dot = X[o] * v0 + X[o + 1] * v1 + X[o + 2] * v2;
          v0 -= dot * X[o];
          v1 -= dot * X[o + 1];
          v2 -= dot * X[o + 2];
          const speed = Math.sqrt(v0 * v0 + v1 * v1 + v2 * v2);
          move = Math.min(cfg.eta * speed, CAP_GEODESIC);
          if (speed > 1e-12) {
            const c = Math.cos(move);
            const s = Math.sin(move) / speed;
            const y0 = c * X[o] + s * v0;
            const y1 = c * X[o + 1] + s * v1;
            const y2 = c * X[o + 2] + s * v2;
            const norm = Math.sqrt(y0 * y0 + y1 * y1 + y2 * y2);
            X[o] = y0 / norm;
            X[o + 1] = y1 / norm;
            X[o + 2] = y2 / norm;
          }
          radius[n] = 1;
          off[n] = 0;
        } else {
          const speed = Math.sqrt(v0 * v0 + v1 * v1 + v2 * v2);
          const length = cfg.eta * speed;
          const scale = length > CAP_EUCLID ? CAP_EUCLID / speed : cfg.eta;
          move = Math.min(length, CAP_EUCLID);
          X[o] += scale * v0;
          X[o + 1] += scale * v1;
          X[o + 2] += scale * v2;
          radius[n] = Math.sqrt(X[o] * X[o] + X[o + 1] * X[o + 1] + X[o + 2] * X[o + 2]);
          off[n] = Math.abs(radius[n] - 1) > OFF_TOL ? 1 : 0;
          offCount += off[n];
        }

        if (!(move <= maxMove)) {
          maxMove = move;
        }
        sumMove += move;
        if (move > MOVER) {
          movers += 1;
        }
      }

      scene.offCount = offCount;
      scene.step += 1;
      scene.meanMove = sumMove / N;
      scene.calm = scene.meanMove < CALM_MOVE && movers === 0 ? scene.calm + 1 : 0;
      if (scene.calm >= CALM_STEPS || scene.step >= MAX_STEPS || !Number.isFinite(maxMove)) {
        scene.done = true;
      }
      record(false);
    };

    function record(force) {
      for (let n = 0; n < N; n++) {
        const len = histLen[n];
        if (len >= HIST) {
          continue;
        }
        if (!force && len > 0) {
          const p = (n * HIST + len - 1) * 3;
          const a = X[n * 3] - hist[p];
          const b = X[n * 3 + 1] - hist[p + 1];
          const c = X[n * 3 + 2] - hist[p + 2];
          if (a * a + b * b + c * c < TRAIL_GAP2) {
            continue;
          }
        }
        const o = (n * HIST + len) * 3;
        hist[o] = X[n * 3];
        hist[o + 1] = X[n * 3 + 1];
        hist[o + 2] = X[n * 3 + 2];
        histOff[n * HIST + len] = off[n];
        histLen[n] = len + 1;
      }
    }

    /* ---------- drawing: orthographic globe ---------- */

    const GRATICULE = [];
    for (let m = 0; m < 12; m++) {
      const line = new Float32Array(61 * 3);
      for (let i = 0; i <= 60; i++) {
        put(line, i, -Math.PI / 2 + (i * Math.PI) / 60, (m * Math.PI) / 6);
      }
      GRATICULE.push(line);
    }
    [-60, -30, 0, 30, 60].forEach((degrees) => {
      const line = new Float32Array(73 * 3);
      for (let i = 0; i <= 72; i++) {
        put(line, i, (degrees * Math.PI) / 180, (i * TWO_PI) / 72);
      }
      GRATICULE.push(line);
    });

    // Rotation: yaw about the vertical axis, then a tilt towards the viewer.
    let r00 = 1;
    let r02 = 0;
    let r10 = 0;
    let r11 = 1;
    let r12 = 0;
    let r20 = 0;
    let r21 = 0;
    let r22 = 1;

    function setRotation() {
      const cy = Math.cos(view.yaw);
      const sy = Math.sin(view.yaw);
      const cp = Math.cos(view.pitch);
      const sp = Math.sin(view.pitch);
      r00 = cy;
      r02 = sy;
      r10 = sp * sy;
      r11 = cp;
      r12 = -sp * cy;
      r20 = -cp * sy;
      r21 = sp;
      r22 = cp * cy;
    }

    scene.layout = function () {
      const W = Math.round(stage.clientWidth);
      const H = Math.round(stage.clientHeight);
      if (W < 40 || H < 40) {
        return;
      }
      view.W = W;
      view.H = H;
      view.dpr = fitCanvas(canvas, W, H);
      view.cx = W / 2;
      view.cy = H / 2;
      view.R = Math.min(W, H) / 2 - Math.max(14, Math.min(W, H) * 0.06);
      view.dot = Math.min(W, H) < 300 ? 2.3 : 2.9;

      const R = view.R;
      const body = ctx.createRadialGradient(view.cx - 0.36 * R, view.cy - 0.42 * R, 0.04 * R, view.cx, view.cy, R);
      body.addColorStop(0, "#ffffff");
      body.addColorStop(0.62, "#f4f2f9");
      body.addColorStop(1, "#e3dfee");
      view.body = body;
    };

    function dot(path, x, y, r) {
      path.moveTo(x + r, y);
      path.arc(x, y, r, 0, TWO_PI);
    }

    scene.draw = function () {
      const W = view.W;
      const H = view.H;
      if (!W) {
        return;
      }
      const cx = view.cx;
      const cy = view.cy;
      const R = view.R;
      setRotation();

      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = 1;

      const gratFront = new Path2D();
      const gratBack = new Path2D();
      for (let g = 0; g < GRATICULE.length; g++) {
        const line = GRATICULE[g];
        const count = line.length / 3;
        let current = null;
        let px = 0;
        let py = 0;
        let pz = 0;
        for (let i = 0; i < count; i++) {
          const x = line[i * 3];
          const y = line[i * 3 + 1];
          const z = line[i * 3 + 2];
          const sx = cx + R * (r00 * x + r02 * z);
          const sy = cy - R * (r10 * x + r11 * y + r12 * z);
          const sz = r20 * x + r21 * y + r22 * z;
          if (i > 0) {
            const path = sz + pz >= 0 ? gratFront : gratBack;
            if (path !== current) {
              path.moveTo(px, py);
              current = path;
            }
            path.lineTo(sx, sy);
          }
          px = sx;
          py = sy;
          pz = sz;
        }
      }

      const trailFront = new Path2D();
      const trailBack = new Path2D();
      const strayFront = new Path2D();
      const strayBack = new Path2D();
      for (let n = 0; n < N; n++) {
        const len = histLen[n];
        let current = null;
        let px = 0;
        let py = 0;
        let pz = 0;
        let pOff = 0;
        for (let i = 0; i <= len; i++) {
          let x;
          let y;
          let z;
          let isOff;
          if (i < len) {
            const o = (n * HIST + i) * 3;
            x = hist[o];
            y = hist[o + 1];
            z = hist[o + 2];
            isOff = histOff[n * HIST + i];
          } else {
            x = X[n * 3];
            y = X[n * 3 + 1];
            z = X[n * 3 + 2];
            isOff = off[n];
          }
          const sx = cx + R * (r00 * x + r02 * z);
          const sy = cy - R * (r10 * x + r11 * y + r12 * z);
          const sz = r20 * x + r21 * y + r22 * z;
          if (i > 0) {
            const front = sz + pz >= 0;
            const path = isOff || pOff ? (front ? strayFront : strayBack) : front ? trailFront : trailBack;
            if (path !== current) {
              path.moveTo(px, py);
              current = path;
            }
            path.lineTo(sx, sy);
          }
          px = sx;
          py = sy;
          pz = sz;
          pOff = isOff;
        }
      }

      const dataFront = new Path2D();
      const dataBack = new Path2D();
      const rData = view.dot * 0.56;
      for (let k = 0; k < M; k++) {
        const x = Y[k * 3];
        const y = Y[k * 3 + 1];
        const z = Y[k * 3 + 2];
        const sz = r20 * x + r21 * y + r22 * z;
        dot(sz >= 0 ? dataFront : dataBack, cx + R * (r00 * x + r02 * z), cy - R * (r10 * x + r11 * y + r12 * z), rData);
      }

      const partFront = new Path2D();
      const partBack = new Path2D();
      const strays = new Path2D();
      const stems = new Path2D();
      for (let n = 0; n < N; n++) {
        const x = X[n * 3];
        const y = X[n * 3 + 1];
        const z = X[n * 3 + 2];
        const sx = cx + R * (r00 * x + r02 * z);
        const sy = cy - R * (r10 * x + r11 * y + r12 * z);
        const sz = r20 * x + r21 * y + r22 * z;
        if (off[n]) {
          dot(strays, sx, sy, view.dot);
          if (Math.abs(radius[n] - 1) > STEM_TOL) {
            // a stem to the nearest point of the sphere shows how far the sample is from it
            const k = 1 / radius[n];
            stems.moveTo(sx, sy);
            stems.lineTo(cx + R * k * (r00 * x + r02 * z), cy - R * k * (r10 * x + r11 * y + r12 * z));
          }
        } else {
          dot(sz >= 0 ? partFront : partBack, sx, sy, view.dot);
        }
      }

      // body
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TWO_PI);
      ctx.fillStyle = view.body;
      ctx.fill();

      // far side, seen through the globe
      ctx.lineWidth = 1;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = COLOR.gratBack;
      ctx.stroke(gratBack);
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = COLOR.trail;
      ctx.stroke(trailBack);
      ctx.strokeStyle = INK_OFF;
      ctx.stroke(strayBack);
      ctx.globalAlpha = 1;
      ctx.fillStyle = COLOR.data;
      ctx.fill(dataBack);
      ctx.fillStyle = COLOR.particle;
      ctx.fill(partBack);

      ctx.globalAlpha = 0.66;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TWO_PI);
      ctx.fillStyle = view.body;
      ctx.fill();
      ctx.globalAlpha = 1;

      // near side
      ctx.strokeStyle = COLOR.gratFront;
      ctx.stroke(gratFront);
      ctx.globalAlpha = 0.42;
      ctx.strokeStyle = COLOR.trail;
      ctx.stroke(trailFront);
      ctx.globalAlpha = 0.34;
      ctx.strokeStyle = INK_OFF;
      ctx.stroke(strayFront);
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = COLOR.data;
      ctx.fill(dataFront);
      ctx.globalAlpha = 1;
      ctx.fillStyle = COLOR.particle;
      ctx.fill(partFront);
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke(partFront);

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TWO_PI);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = COLOR.rim;
      ctx.stroke();

      // samples that left the sphere
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = 1;
      ctx.strokeStyle = INK_OFF;
      ctx.stroke(stems);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = "#ffffff";
      ctx.fill(strays);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.3;
      ctx.stroke(strays);
    };

    scene.tick = function (dt) {
      if (view.dragging) {
        return;
      }
      if (view.idle > 0) {
        view.idle -= dt;
      } else {
        view.yaw += dt * 0.00012;
      }
    };

    /* ---------- readout ---------- */

    const statusEl = el.querySelector('[data-out="status"]');

    scene.readout = function (geometry) {
      if (!statusEl) {
        return;
      }
      if (geometry === "riemannian") {
        setText(statusEl, N + " / " + N + " on the sphere");
        statusEl.classList.remove("warn");
      } else {
        setText(statusEl, scene.offCount + " / " + N + " off the sphere");
        statusEl.classList.toggle("warn", scene.offCount > 0);
      }
    };

    /* ---------- drag and keys to rotate ---------- */

    let lastX = 0;
    let lastY = 0;

    function turn(dx, dy) {
      view.yaw += dx;
      view.pitch = Math.max(-1.25, Math.min(1.25, view.pitch + dy));
      view.idle = 1400;
      if (scene.onChange) {
        scene.onChange();
      }
    }

    canvas.addEventListener("pointerdown", (event) => {
      view.dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      stage.classList.add("is-dragging");
      if (canvas.setPointerCapture) {
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch (error) {
          /* the pointer is already gone */
        }
      }
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!view.dragging) {
        return;
      }
      const k = 1 / Math.max(view.R, 60);
      turn((event.clientX - lastX) * k, (event.clientY - lastY) * k);
      lastX = event.clientX;
      lastY = event.clientY;
    });

    const release = () => {
      view.dragging = false;
      stage.classList.remove("is-dragging");
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("lostpointercapture", release);

    canvas.addEventListener("keydown", (event) => {
      const keys = { ArrowLeft: [-0.14, 0], ArrowRight: [0.14, 0], ArrowUp: [0, -0.14], ArrowDown: [0, 0.14] };
      const delta = keys[event.key];
      if (delta) {
        event.preventDefault();
        turn(delta[0], delta[1]);
      }
    });

    scene.view = view;
    scene.stage = stage;
    return scene;
  }

  /* ====================================================================
   * Scene 2: product of simplices (Delta^2)^3, one triangle per word
   * ================================================================== */
  function createSimplex(el) {
    const stage = el && el.querySelector(".flow-stage");
    const canvas = stage && stage.querySelector("canvas");
    const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
    if (!ctx) {
      return null;
    }

    const M = 3; // word positions (simplex factors)
    const D = 3; // tokens per position
    const DIM = M * D;
    const K = 3; // data sentences
    const N = 90; // particles
    const SMOOTHING = 0.02; // data smoothing (1 - tau) e_j + tau / d
    const FLOOR = 1e-9;
    const EXP_CAP = 1.5; // step-size control for the exponentiated retraction
    const MAX_STEP_FR = 0.014; // cap on the Fisher-Rao length of one step (a config can set its own "cap")
    const MAX_STEP_EUCLID = 0.0065; // cap on the Euclidean length of one step
    const MAX_STEPS = 440;
    const CALM_MOVE = 2.5e-4; // settled: the mean displacement is below this ...
    const MOVER = 1e-3; // ... and no sample still moves more than this per step ...
    const CALM_STEPS = 30; // ... for this many steps in a row

    // Vertex order in every triangle: top, bottom-left, bottom-right.
    const WORDS = [
      ["Penguins", "Cats", "I"],
      ["are", "am", "wear"],
      ["pajamas", "cute", "alive"],
    ];
    // Colors: validated as a categorical set for all pairs (see README).
    const SENTENCES = [
      { text: "Cats are cute", color: "#257de0", tokens: [1, 0, 1] },
      { text: "Penguins wear pajamas", color: "#e8590c", tokens: [0, 2, 0] },
      { text: "I am alive", color: "#0a9d7c", tokens: [2, 1, 2] },
    ];
    const OTHER_COLOR = "#8b9099";
    const LABEL_INK = "#2c3137";

    // Scales (Sinkhorn regularization eps, kernel bandwidth bw), step sizes eta and, where the
    // default is too slow, the cap on the length of one step.
    const CONFIG = {
      sinkhorn: {
        riemannian: { eps: 0.05, eta: 0.1 },
        euclidean: { eps: 0.05, eta: 0.03 },
      },
      mmd: {
        riemannian: { bw: 0.9, eta: 5, cap: 0.022 },
        euclidean: { bw: 1.0, eta: 0.9, cap: 0.0095 },
      },
      kl: {
        riemannian: { bw: 0.5, eta: 0.12 },
        euclidean: { bw: 0.5, eta: 0.025 },
      },
    };

    const X = new Float64Array(N * DIM); // samples
    const F = new Float64Array(N * DIM); // features of the samples
    const B = new Float64Array(N * DIM); // ambient descent direction in feature coordinates
    const Yp = new Float64Array(K * DIM); // smoothed one-hot data
    const Yf = new Float64Array(K * DIM); // features of the data
    const Dqq = new Float64Array(N * N); // squared feature distances, model-model
    const Dqp = new Float64Array(N * K); // squared feature distances, model-data
    const potF = new Float64Array(N);
    const potG = new Float64Array(K);
    const potH = new Float64Array(N);
    const tmpN = new Float64Array(N);
    const tmpK = new Float64Array(K);
    const wN = new Float64Array(N);
    const expo = new Float64Array(DIM);
    const tangent = new Float64Array(DIM);
    const decoded = new Int8Array(N); // sentence index, or -1
    const codes = new Int16Array(N);
    const outside = new Uint8Array(N * M); // 1 if this block left the simplex
    const prevXY = new Float32Array(N * M * 2);

    const SENTENCE_BY_CODE = new Int8Array(27).fill(-1);
    SENTENCES.forEach((sentence, k) => {
      SENTENCE_BY_CODE[sentence.tokens[0] * 9 + sentence.tokens[1] * 3 + sentence.tokens[2]] = k;
    });

    for (let k = 0; k < K; k++) {
      for (let l = 0; l < M; l++) {
        for (let i = 0; i < D; i++) {
          Yp[k * DIM + l * D + i] = (SENTENCES[k].tokens[l] === i ? 1 - SMOOTHING : 0) + SMOOTHING / D;
        }
      }
    }

    const scene = { kind: "simplex", el, step: 0, calm: 0, done: false, config: CONFIG, samples: X };

    scene.reset = function (seed) {
      const gauss = gaussianFrom(mulberry32(seed));

      for (let n = 0; n < N; n++) {
        for (let l = 0; l < M; l++) {
          const base = n * DIM + l * D;
          let z = 0;
          for (let i = 0; i < D; i++) {
            const v = Math.exp(0.55 * gauss());
            X[base + i] = v;
            z += v;
          }
          for (let i = 0; i < D; i++) {
            X[base + i] /= z;
          }
        }
      }

      potF.fill(0);
      potG.fill(0);
      potH.fill(0);
      scene.step = 0;
      scene.calm = 0;
      scene.done = false;
      decodeAll();
      clearTrails();
      storePositions();
    };

    /* ---------- drifts (Table 1: product-simplex row, and the Euclidean row for the baseline) ---------- */

    function computeFeatures(riemannian) {
      for (let i = 0; i < N * DIM; i++) {
        F[i] = riemannian ? Math.sqrt(X[i]) : X[i];
      }
      for (let i = 0; i < K * DIM; i++) {
        Yf[i] = riemannian ? Math.sqrt(Yp[i]) : Yp[i];
      }

      for (let n = 0; n < N; n++) {
        const bn = n * DIM;
        Dqq[n * N + n] = 0;
        for (let j = n + 1; j < N; j++) {
          const bj = j * DIM;
          let d = 0;
          for (let c = 0; c < DIM; c++) {
            const diff = F[bn + c] - F[bj + c];
            d += diff * diff;
          }
          Dqq[n * N + j] = d;
          Dqq[j * N + n] = d;
        }
        for (let k = 0; k < K; k++) {
          const bk = k * DIM;
          let d = 0;
          for (let c = 0; c < DIM; c++) {
            const diff = F[bn + c] - Yf[bk + c];
            d += diff * diff;
          }
          Dqp[n * K + k] = d;
        }
      }
    }

    // Sinkhorn divergence: V = E_{pi_qp(.|x)}[y - x] - E_{pi_qq(.|x)}[x' - x], cost = squared distance / 2.
    function fieldSinkhorn(eps) {
      const inv = 1 / eps;

      for (let it = 0; it < 40; it++) {
        for (let k = 0; k < K; k++) {
          let mx = -Infinity;
          for (let n = 0; n < N; n++) {
            const v = (potF[n] - 0.5 * Dqp[n * K + k]) * inv;
            tmpN[n] = v;
            if (v > mx) {
              mx = v;
            }
          }
          let s = 0;
          for (let n = 0; n < N; n++) {
            s += Math.exp(tmpN[n] - mx);
          }
          potG[k] = -eps * (mx + Math.log(s / N));
        }
        for (let n = 0; n < N; n++) {
          let mx = -Infinity;
          for (let k = 0; k < K; k++) {
            const v = (potG[k] - 0.5 * Dqp[n * K + k]) * inv;
            tmpK[k] = v;
            if (v > mx) {
              mx = v;
            }
          }
          let s = 0;
          for (let k = 0; k < K; k++) {
            s += Math.exp(tmpK[k] - mx);
          }
          potF[n] = -eps * (mx + Math.log(s / K));
        }
      }

      // Symmetric self problem, averaged fixed-point iterations.
      for (let it = 0; it < 8; it++) {
        for (let n = 0; n < N; n++) {
          const row = n * N;
          let mx = -Infinity;
          for (let j = 0; j < N; j++) {
            const v = (potH[j] - 0.5 * Dqq[row + j]) * inv;
            wN[j] = v;
            if (v > mx) {
              mx = v;
            }
          }
          let s = 0;
          for (let j = 0; j < N; j++) {
            s += Math.exp(wN[j] - mx);
          }
          tmpN[n] = -eps * (mx + Math.log(s / N));
        }
        for (let n = 0; n < N; n++) {
          potH[n] = 0.5 * (potH[n] + tmpN[n]);
        }
      }

      for (let n = 0; n < N; n++) {
        const bn = n * DIM;
        for (let c = 0; c < DIM; c++) {
          B[bn + c] = 0;
        }

        let mx = -Infinity;
        for (let k = 0; k < K; k++) {
          const v = (potG[k] - 0.5 * Dqp[n * K + k]) * inv;
          tmpK[k] = v;
          if (v > mx) {
            mx = v;
          }
        }
        let s = 0;
        for (let k = 0; k < K; k++) {
          tmpK[k] = Math.exp(tmpK[k] - mx);
          s += tmpK[k];
        }
        for (let k = 0; k < K; k++) {
          const w = tmpK[k] / s;
          const bk = k * DIM;
          for (let c = 0; c < DIM; c++) {
            B[bn + c] += w * (Yf[bk + c] - F[bn + c]);
          }
        }

        const row = n * N;
        mx = -Infinity;
        for (let j = 0; j < N; j++) {
          const v = (potH[j] - 0.5 * Dqq[row + j]) * inv;
          wN[j] = v;
          if (v > mx) {
            mx = v;
          }
        }
        s = 0;
        for (let j = 0; j < N; j++) {
          wN[j] = Math.exp(wN[j] - mx);
          s += wN[j];
        }
        for (let j = 0; j < N; j++) {
          const w = wN[j] / s;
          if (w < 1e-12) {
            continue;
          }
          const bj = j * DIM;
          for (let c = 0; c < DIM; c++) {
            B[bn + c] -= w * (F[bj + c] - F[bn + c]);
          }
        }
      }
    }

    // MMD with a Gaussian kernel: V = E_p[grad kappa(x, Y)] - E_q[grad kappa(x, X')].
    function fieldMMD(bw) {
      const inv = 1 / (bw * bw);

      for (let n = 0; n < N; n++) {
        const bn = n * DIM;
        for (let c = 0; c < DIM; c++) {
          B[bn + c] = 0;
        }
        for (let k = 0; k < K; k++) {
          const w = (Math.exp(-0.5 * Dqp[n * K + k] * inv) / K) * inv;
          const bk = k * DIM;
          for (let c = 0; c < DIM; c++) {
            B[bn + c] += w * (Yf[bk + c] - F[bn + c]);
          }
        }
        const row = n * N;
        for (let j = 0; j < N; j++) {
          if (j === n) {
            continue;
          }
          const w = (Math.exp(-0.5 * Dqq[row + j] * inv) / N) * inv;
          const bj = j * DIM;
          for (let c = 0; c < DIM; c++) {
            B[bn + c] -= w * (F[bj + c] - F[bn + c]);
          }
        }
      }
    }

    // KL with Parzen-smoothed scores: V = grad log p_rho(x) - grad log q_rho(x).
    function fieldKL(bw) {
      const inv = 1 / (bw * bw);

      for (let n = 0; n < N; n++) {
        const bn = n * DIM;
        for (let c = 0; c < DIM; c++) {
          B[bn + c] = 0;
        }

        let mx = -Infinity;
        for (let k = 0; k < K; k++) {
          const v = -0.5 * Dqp[n * K + k] * inv;
          tmpK[k] = v;
          if (v > mx) {
            mx = v;
          }
        }
        let s = 0;
        for (let k = 0; k < K; k++) {
          tmpK[k] = Math.exp(tmpK[k] - mx);
          s += tmpK[k];
        }
        for (let k = 0; k < K; k++) {
          const w = (tmpK[k] / s) * inv;
          const bk = k * DIM;
          for (let c = 0; c < DIM; c++) {
            B[bn + c] += w * (Yf[bk + c] - F[bn + c]);
          }
        }

        const row = n * N;
        mx = -Infinity;
        for (let j = 0; j < N; j++) {
          if (j === n) {
            continue;
          }
          const v = -0.5 * Dqq[row + j] * inv;
          wN[j] = v;
          if (v > mx) {
            mx = v;
          }
        }
        s = 0;
        for (let j = 0; j < N; j++) {
          if (j === n) {
            wN[j] = 0;
            continue;
          }
          wN[j] = Math.exp(wN[j] - mx);
          s += wN[j];
        }
        for (let j = 0; j < N; j++) {
          if (j === n) {
            continue;
          }
          const w = (wN[j] / s) * inv;
          const bj = j * DIM;
          for (let c = 0; c < DIM; c++) {
            B[bn + c] -= w * (F[bj + c] - F[bn + c]);
          }
        }
      }
    }

    scene.advance = function (objective, geometry) {
      const riemannian = geometry === "riemannian";
      const cfg = CONFIG[objective][geometry];

      computeFeatures(riemannian);

      if (objective === "sinkhorn") {
        fieldSinkhorn(cfg.eps);
      } else if (objective === "mmd") {
        fieldMMD(cfg.bw);
      } else {
        fieldKL(cfg.bw);
      }

      let maxMove = 0;
      let sumMove = 0;
      let movers = 0;

      if (riemannian) {
        const cap = cfg.cap || MAX_STEP_FR;
        // With s = sqrt(x), the Fisher-Rao velocity is V_i = s_i u_i / 2, where u is the
        // projection of B onto the tangent space of the unit sphere at s, so |V|_FR = |u| / 2.
        // The retraction x_i <- x_i exp(eta V_i / x_i) / Z uses the exponent eta u_i / (2 s_i).
        for (let n = 0; n < N; n++) {
          let norm2 = 0;
          for (let l = 0; l < M; l++) {
            const base = n * DIM + l * D;
            let inner = 0;
            for (let i = 0; i < D; i++) {
              inner += F[base + i] * B[base + i];
            }
            for (let i = 0; i < D; i++) {
              const u = B[base + i] - F[base + i] * inner;
              tangent[l * D + i] = u;
              norm2 += u * u;
            }
          }

          // Cap the length of the step, as done for the tangent velocities in the paper's sphere experiments.
          const length = 0.5 * cfg.eta * Math.sqrt(norm2);
          const eta = length > cap ? (cfg.eta * cap) / length : cfg.eta;
          let moved2 = 0;

          for (let l = 0; l < M; l++) {
            const base = n * DIM + l * D;
            let z = 0;
            for (let i = 0; i < D; i++) {
              let e = (eta * tangent[l * D + i]) / (2 * F[base + i]);
              if (e > EXP_CAP) {
                e = EXP_CAP;
              } else if (e < -EXP_CAP) {
                e = -EXP_CAP;
              }
              expo[i] = X[base + i] * Math.exp(e);
              z += expo[i];
            }
            let z2 = 0;
            for (let i = 0; i < D; i++) {
              expo[i] = Math.max(expo[i] / z, FLOOR);
              z2 += expo[i];
            }
            for (let i = 0; i < D; i++) {
              const next = expo[i] / z2;
              const move = Math.abs(next - X[base + i]);
              if (!(move <= maxMove)) {
                maxMove = move;
              }
              moved2 += move * move;
              X[base + i] = next;
            }
          }
          const moved = Math.sqrt(moved2);
          sumMove += moved;
          if (moved > MOVER) {
            movers += 1;
          }
        }
      } else {
        const cap = cfg.cap || MAX_STEP_EUCLID;
        for (let n = 0; n < N; n++) {
          const bn = n * DIM;
          let norm2 = 0;
          for (let c = 0; c < DIM; c++) {
            norm2 += B[bn + c] * B[bn + c];
          }
          const length = cfg.eta * Math.sqrt(norm2);
          const eta = length > cap ? (cfg.eta * cap) / length : cfg.eta;
          for (let c = 0; c < DIM; c++) {
            const dx = eta * B[bn + c];
            if (!(Math.abs(dx) <= maxMove)) {
              maxMove = Math.abs(dx);
            }
            X[bn + c] += dx;
          }
          const moved = Math.min(length, cap);
          sumMove += moved;
          if (moved > MOVER) {
            movers += 1;
          }
        }
      }

      scene.step += 1;
      decodeAll();
      extendTrails();

      scene.meanMove = sumMove / N;
      scene.calm = scene.meanMove < CALM_MOVE && movers === 0 ? scene.calm + 1 : 0;
      if (scene.calm >= CALM_STEPS || scene.step >= MAX_STEPS || !Number.isFinite(maxMove)) {
        scene.done = true;
      }
    };

    function decodeAll() {
      for (let n = 0; n < N; n++) {
        let code = 0;
        for (let l = 0; l < M; l++) {
          const base = n * DIM + l * D;
          let best = 0;
          let lowest = X[base];
          for (let i = 1; i < D; i++) {
            if (X[base + i] > X[base + best]) {
              best = i;
            }
            if (X[base + i] < lowest) {
              lowest = X[base + i];
            }
          }
          code = code * D + best;
          outside[n * M + l] = lowest < -1e-9 ? 1 : 0;
        }
        decoded[n] = SENTENCE_BY_CODE[code];
        codes[n] = code;
      }
    }

    function codeToText(code) {
      return WORDS[0][Math.floor(code / 9)] + " " + WORDS[1][Math.floor(code / 3) % 3] + " " + WORDS[2][code % 3];
    }

    /* ---------- drawing ---------- */

    const trail = document.createElement("canvas");
    const trailCtx = trail.getContext("2d");
    const view = { W: 0, H: 0, dpr: 1, tri: [], panels: [], fs: 13, dot: 3 };
    const point = [0, 0];

    scene.layout = function () {
      const W = Math.round(stage.clientWidth);
      const H = Math.round(stage.clientHeight);
      if (W < 40 || H < 40) {
        return;
      }
      const narrow = W < 500;
      const dpr = fitCanvas(canvas, W, H);
      trail.width = canvas.width;
      trail.height = canvas.height;

      const fs = narrow ? 11 : 13.5;
      const gap = narrow ? 4 : 10;
      const padX = narrow ? 15 : 27;
      const padTop = fs + 17;
      const padBottom = fs + 19;
      const pw = (W - 2 * gap) / M;
      const side = Math.min(pw - 2 * padX, ((H - padTop - padBottom) * 2) / Math.sqrt(3));
      const th = (side * Math.sqrt(3)) / 2;

      view.W = W;
      view.H = H;
      view.dpr = dpr;
      view.fs = fs;
      view.dot = narrow ? 2.2 : 2.9;
      view.tri = [];
      view.panels = [];

      for (let l = 0; l < M; l++) {
        const px = l * (pw + gap);
        const cx = px + pw / 2;
        const y0 = padTop + (H - padTop - padBottom - th) / 2;
        view.tri.push([
          [cx, y0],
          [cx - side / 2, y0 + th],
          [cx + side / 2, y0 + th],
        ]);
        view.panels.push([px, 0, pw, H]);
      }

      clearTrails();
      storePositions();
    };

    function toScreen(n, l, out) {
      const base = n * DIM + l * D;
      const v = view.tri[l];
      out[0] = X[base] * v[0][0] + X[base + 1] * v[1][0] + X[base + 2] * v[2][0];
      out[1] = X[base] * v[0][1] + X[base + 1] * v[1][1] + X[base + 2] * v[2][1];
    }

    function storePositions() {
      if (!view.tri.length) {
        return;
      }
      for (let n = 0; n < N; n++) {
        for (let l = 0; l < M; l++) {
          toScreen(n, l, point);
          prevXY[(n * M + l) * 2] = point[0];
          prevXY[(n * M + l) * 2 + 1] = point[1];
        }
      }
    }

    function clearTrails() {
      trailCtx.setTransform(1, 0, 0, 1, 0, 0);
      trailCtx.clearRect(0, 0, trail.width, trail.height);
    }

    function extendTrails() {
      if (!view.tri.length) {
        return;
      }
      const dpr = view.dpr;
      trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      trailCtx.lineWidth = 1;
      trailCtx.lineCap = "round";
      trailCtx.globalAlpha = 0.22;

      for (let l = 0; l < M; l++) {
        const p = view.panels[l];
        trailCtx.save();
        trailCtx.beginPath();
        trailCtx.rect(p[0], p[1], p[2], p[3]);
        trailCtx.clip();
        for (let n = 0; n < N; n++) {
          const o = (n * M + l) * 2;
          toScreen(n, l, point);
          trailCtx.strokeStyle = outside[n * M + l] ? INK_OFF : decoded[n] >= 0 ? SENTENCES[decoded[n]].color : OTHER_COLOR;
          trailCtx.beginPath();
          trailCtx.moveTo(prevXY[o], prevXY[o + 1]);
          trailCtx.lineTo(point[0], point[1]);
          trailCtx.stroke();
          prevXY[o] = point[0];
          prevXY[o + 1] = point[1];
        }
        trailCtx.restore();
      }
      trailCtx.globalAlpha = 1;
    }

    function vertexColor(l, i) {
      for (let k = 0; k < K; k++) {
        if (SENTENCES[k].tokens[l] === i) {
          return SENTENCES[k].color;
        }
      }
      return OTHER_COLOR;
    }

    scene.draw = function () {
      const W = view.W;
      const H = view.H;
      if (!W) {
        return;
      }
      const fs = view.fs;

      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      for (let l = 0; l < M; l++) {
        const v = view.tri[l];
        ctx.beginPath();
        ctx.moveTo(v[0][0], v[0][1]);
        ctx.lineTo(v[1][0], v[1][1]);
        ctx.lineTo(v[2][0], v[2][1]);
        ctx.closePath();
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = "#9aa0a8";
        ctx.stroke();
      }

      ctx.drawImage(trail, 0, 0, W, H);

      for (let l = 0; l < M; l++) {
        const p = view.panels[l];
        ctx.save();
        ctx.beginPath();
        ctx.rect(p[0], p[1], p[2], p[3]);
        ctx.clip();
        for (let n = 0; n < N; n++) {
          toScreen(n, l, point);
          ctx.beginPath();
          ctx.arc(point[0], point[1], view.dot, 0, TWO_PI);
          if (outside[n * M + l]) {
            ctx.fillStyle = "#ffffff";
            ctx.globalAlpha = 0.95;
            ctx.fill();
            ctx.lineWidth = 1.3;
            ctx.strokeStyle = INK_OFF;
            ctx.stroke();
          } else {
            ctx.fillStyle = decoded[n] >= 0 ? SENTENCES[decoded[n]].color : OTHER_COLOR;
            ctx.globalAlpha = 0.86;
            ctx.fill();
            ctx.globalAlpha = 0.9;
            ctx.lineWidth = 0.7;
            ctx.strokeStyle = "#ffffff";
            ctx.stroke();
          }
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "center";
      for (let l = 0; l < M; l++) {
        const v = view.tri[l];
        for (let i = 0; i < D; i++) {
          ctx.beginPath();
          ctx.arc(v[i][0], v[i][1], view.dot + 3.2, 0, TWO_PI);
          ctx.lineWidth = 2;
          ctx.strokeStyle = vertexColor(l, i);
          ctx.stroke();

          ctx.font = '500 ' + fs + 'px "Google Sans", "Noto Sans", Arial, sans-serif';
          ctx.fillStyle = LABEL_INK;
          ctx.fillText(WORDS[l][i], v[i][0], i === 0 ? v[i][1] - 12 : v[i][1] + fs + 9);
        }
        ctx.font = '400 ' + (fs - 2) + 'px "Noto Sans", Arial, sans-serif';
        ctx.fillStyle = "#8b9099";
        ctx.fillText("word " + (l + 1), (v[1][0] + v[2][0]) / 2, v[1][1] + fs + 9);
      }
    };

    scene.tick = function () {};

    /* ---------- readout ---------- */

    const countEls = Array.from(el.querySelectorAll("[data-count]"));
    const shareEls = Array.from(el.querySelectorAll("[data-share]"));
    const statusEl = el.querySelector('[data-out="status"]');
    const exampleEl = el.querySelector('[data-out="example"]');
    const histogram = new Int16Array(27);
    const counts = [0, 0, 0, 0];

    scene.readout = function (geometry) {
      let outsideSamples = 0;
      counts[0] = counts[1] = counts[2] = counts[3] = 0;
      histogram.fill(0);

      for (let n = 0; n < N; n++) {
        if (decoded[n] >= 0) {
          counts[decoded[n]] += 1;
        } else {
          counts[3] += 1;
          histogram[codes[n]] += 1;
        }
        if (outside[n * M] || outside[n * M + 1] || outside[n * M + 2]) {
          outsideSamples += 1;
        }
      }

      countEls.forEach((item) => setText(item, String(counts[Number(item.dataset.count)])));
      shareEls.forEach((item) => {
        const share = (counts[Number(item.dataset.share)] / N).toFixed(4);
        if (item.dataset.value !== share) {
          item.dataset.value = share;
          item.style.setProperty("--share", share);
        }
      });

      if (counts[3] > 0 && (scene.step % 8 === 0 || scene.done)) {
        let best = 0;
        for (let c = 1; c < 27; c++) {
          if (histogram[c] > histogram[best]) {
            best = c;
          }
        }
        setText(exampleEl, "other, e.g. \u201c" + codeToText(best) + "\u201d");
      } else if (counts[3] === 0) {
        setText(exampleEl, "");
      }

      if (statusEl) {
        if (geometry === "riemannian") {
          setText(statusEl, N + " / " + N + " inside the simplex");
          statusEl.classList.remove("warn");
        } else {
          setText(statusEl, outsideSamples + " / " + N + " outside the simplex");
          statusEl.classList.toggle("warn", outsideSamples > 0);
        }
      }
    };

    scene.counts = counts;
    scene.stage = stage;
    return scene;
  }

  /* ====================================================================
   * Controller: shared controls, the loop, formulas
   * ================================================================== */
  const scenes = [
    createSphere(root.querySelector('[data-scene="sphere"]')),
    createSimplex(root.querySelector('[data-scene="simplex"]')),
  ].filter(Boolean);

  if (!scenes.length) {
    return;
  }

  const state = {
    objective: "sinkhorn",
    geometry: "riemannian",
    running: false,
    inView: false,
    started: false,
    touched: false, // once the reader picks something, the objective stops cycling
    phase: "run", // run -> hold -> fade -> run
    hold: 0,
    seed: 7,
  };

  const toggleButton = root.querySelector('[data-action="toggle"]');
  const restartButton = root.querySelector('[data-action="restart"]');
  const objectiveButtons = Array.from(root.querySelectorAll("[data-objective]"));
  const geometryButtons = Array.from(root.querySelectorAll("[data-geometry]"));

  /* ---------- formulas: the cell of Table 1 that is being simulated ---------- */

  const TERMS = {
    sinkhorn: {
      tex: "\\nabla_x\\!\\left(f^{\\varepsilon}_{q,q}-f^{\\varepsilon}_{q,p}\\right)",
      text: "\u2207\u2093(f_qq \u2212 f_qp)",
    },
    mmd: {
      tex: "\\nabla_x\\!\\left(m^{\\kappa}_{p}-m^{\\kappa}_{q}\\right)",
      text: "\u2207\u2093(m_p \u2212 m_q)",
    },
    kl: {
      tex: "\\nabla_x\\log\\frac{p(x)}{q(x)}",
      text: "\u2207\u2093 log(p/q)",
    },
  };

  const UPDATES = {
    sphere: {
      map: "P_x\\,",
      mapText: "P\u2093 ",
      step: "\\tilde x=\\operatorname{Exp}_x\\!\\big(\\eta\\widehat V\\big)",
      stepText: "x\u0303 = Exp\u2093(\u03b7V\u0302)",
    },
    simplex: {
      map: "G_x\\,",
      mapText: "G\u2093 ",
      step: "\\tilde x_{\\ell i}\\propto x_{\\ell i}\\,e^{\\eta\\widehat V_{\\ell i}/x_{\\ell i}}",
      stepText: "x\u0303\u1d62 \u221d x\u1d62 exp(\u03b7V\u0302\u1d62 / x\u1d62)",
    },
    euclidean: {
      map: "",
      mapText: "",
      step: "\\tilde x=x+\\eta\\widehat V",
      stepText: "x\u0303 = x + \u03b7V\u0302",
    },
  };

  function math(el, tex, text) {
    if (!el || el.dataset.tex === tex) {
      return;
    }
    el.dataset.tex = tex;
    el.textContent = text;
    if (window.katex) {
      try {
        window.katex.render(tex, el, { throwOnError: false });
      } catch (error) {
        el.textContent = text;
      }
    }
  }

  function updateFormulas() {
    const term = TERMS[state.objective];
    scenes.forEach((scene) => {
      const update = state.geometry === "riemannian" ? UPDATES[scene.kind] : UPDATES.euclidean;
      math(scene.el.querySelector('[data-formula="drift"]'), "V=" + update.map + term.tex, "V = " + update.mapText + term.text);
      math(scene.el.querySelector('[data-formula="step"]'), update.step, update.stepText);
      scene.el.classList.toggle("is-euclidean", state.geometry === "euclidean");
    });
  }

  function syncButtons() {
    objectiveButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.objective === state.objective)));
    geometryButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.geometry === state.geometry)));
    setText(toggleButton, state.running ? "Pause" : "Play");
    updateFormulas();
  }

  /* ---------- loop ---------- */

  let raf = 0;
  let last = 0;
  let acc = 0;
  let fadeTimer = 0;

  function drawAll() {
    scenes.forEach((scene) => {
      scene.draw();
      scene.readout(state.geometry);
    });
  }

  function resetAll() {
    scenes.forEach((scene) => scene.reset(state.seed));
    state.phase = "run";
    acc = 0;
  }

  function stepAll() {
    scenes.forEach((scene) => {
      if (!scene.done) {
        scene.advance(state.objective, state.geometry);
      }
    });
  }

  function allDone() {
    return scenes.every((scene) => scene.done);
  }

  function nextLoop() {
    state.phase = "fade";
    root.classList.add("is-fading");
    window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => {
      if (state.phase !== "fade") {
        return;
      }
      state.seed += 1;
      if (!state.touched) {
        state.objective = OBJECTIVES[(OBJECTIVES.indexOf(state.objective) + 1) % OBJECTIVES.length];
      }
      resetAll();
      syncButtons();
      drawAll();
      root.classList.remove("is-fading");
    }, FADE_MS);
  }

  function frame(t) {
    raf = 0;
    if (!state.running || !state.inView) {
      return;
    }
    if (!last) {
      last = t - STEP_MS;
    }
    const dt = Math.max(0, Math.min(t - last, 100));
    last = t;

    if (state.phase === "run") {
      acc += dt;
      let steps = 0;
      while (acc >= STEP_MS && steps < 3) {
        stepAll();
        acc -= STEP_MS;
        steps += 1;
      }
      if (allDone()) {
        state.phase = "hold";
        state.hold = HOLD_MS;
      }
    } else if (state.phase === "hold") {
      state.hold -= dt;
      if (state.hold <= 0) {
        nextLoop();
      }
    }

    scenes.forEach((scene) => scene.tick(dt));
    drawAll();
    schedule();
  }

  function schedule() {
    if (!raf && state.running && state.inView) {
      raf = window.requestAnimationFrame(frame);
    }
  }

  function play() {
    state.running = true;
    state.started = true;
    last = 0;
    syncButtons();
    schedule();
  }

  function pause() {
    state.running = false;
    syncButtons();
  }

  function restart(newSeed) {
    window.clearTimeout(fadeTimer);
    root.classList.remove("is-fading");
    if (newSeed) {
      state.seed += 1;
    }
    resetAll();
    drawAll();
    play();
  }

  // Without motion: compute the whole flow in slices and show where it ends.
  function fastForward() {
    let guard = 0;
    (function slice() {
      for (let i = 0; i < 30 && !allDone(); i++) {
        stepAll();
      }
      drawAll();
      guard += 1;
      if (!allDone() && guard < 60 && !state.running) {
        window.setTimeout(slice, 0);
      }
    })();
  }

  /* ---------- controls ---------- */

  objectiveButtons.forEach((button) => {
    button.addEventListener("click", () => {
      state.touched = true;
      state.objective = button.dataset.objective;
      restart(false);
    });
  });

  geometryButtons.forEach((button) => {
    button.addEventListener("click", () => {
      state.touched = true;
      state.geometry = button.dataset.geometry;
      restart(false);
    });
  });

  if (toggleButton) {
    toggleButton.addEventListener("click", () => {
      if (state.running) {
        pause();
      } else {
        play();
      }
    });
  }

  if (restartButton) {
    restartButton.addEventListener("click", () => restart(true));
  }

  scenes.forEach((scene) => {
    // redraw after a drag while the animation is paused
    scene.onChange = () => {
      if (!raf || !state.running || !state.inView) {
        scene.draw();
      }
    };
  });

  /* ---------- start-up ---------- */

  function relayout() {
    scenes.forEach((scene) => scene.layout());
    drawAll();
  }

  scenes.forEach((scene) => scene.layout());
  resetAll();
  syncButtons();
  drawAll();
  root.classList.add("is-ready");

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(drawAll);
  }
  window.addEventListener("load", () => {
    scenes.forEach((scene) => {
      scene.el.querySelectorAll("[data-formula]").forEach((item) => delete item.dataset.tex);
    });
    updateFormulas();
  });

  if ("ResizeObserver" in window) {
    const sizes = new Map();
    scenes.forEach((scene) => sizes.set(scene.stage, scene.stage.clientWidth + "x" + scene.stage.clientHeight));
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      entries.forEach((entry) => {
        const size = entry.target.clientWidth + "x" + entry.target.clientHeight;
        if (sizes.get(entry.target) !== size) {
          sizes.set(entry.target, size);
          changed = true;
        }
      });
      if (changed) {
        relayout();
      }
    });
    scenes.forEach((scene) => observer.observe(scene.stage));
  } else {
    window.addEventListener("resize", relayout);
  }

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(
      (entries) => {
        state.inView = entries[0].isIntersecting;
        if (state.inView && !state.started) {
          state.started = true;
          if (reducedMotion) {
            fastForward();
          } else {
            play();
          }
        } else {
          last = 0;
          schedule();
        }
      },
      { threshold: 0.15 }
    ).observe(root);
  } else {
    state.inView = true;
    state.started = true;
    if (reducedMotion) {
      fastForward();
    } else {
      play();
    }
  }

  // Handle for debugging from the console.
  root.flow = { state, scenes, step: stepAll, draw: drawAll, sync: syncButtons, reset: resetAll, frame, restart, pause, play, allDone };
})();
