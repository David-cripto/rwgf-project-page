/*
 * Animated diagram of one R-WGF training step, repeated until the generated
 * samples reach the data:
 *
 *   1. Sample   x = f_theta(z)
 *   2. Drift    V(x) in the tangent space of the manifold at x
 *   3. Retract  x~ = sg[R_x(eta V(x))] (the straight step x + eta V leaves the manifold)
 *   4. Regress  the generator is trained towards x~
 *
 * The manifold is drawn as a curve. This is a schematic, not a simulation.
 * The file is self-contained: removing the #step-diagram element disables it.
 */
(function () {
  "use strict";

  const root = document.getElementById("step-diagram");
  if (!root) {
    return;
  }

  const stage = root.querySelector(".step-stage");
  const canvas = stage && stage.querySelector("canvas");
  const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  if (!ctx) {
    return;
  }

  const chips = Array.from(root.querySelectorAll("[data-stage]"));
  const toggleButton = root.querySelector('[data-action="toggle"]');
  const labels = {};
  root.querySelectorAll("[data-label]").forEach((el) => {
    labels[el.dataset.label] = el;
  });

  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  /* ---------- timeline ---------- */
  const DURATION = [1300, 1500, 1700, 1500]; // sample, drift, retract, regress
  const START = [0, 1300, 2800, 4500];
  const GAP = 500;
  const CYCLE = 6000 + GAP;
  const CYCLES = 4;
  const HOLD = 2200;
  const TOTAL = CYCLES * CYCLE + HOLD;
  const FADE = 260;

  /* ---------- geometry: angles along the curve ---------- */
  const NQ = 7; // generated samples
  const NP = 11; // data points
  const FOCAL = 3; // the sample that carries the labels
  const LAMBDA = 0.5; // fraction of the remaining distance covered by one step

  const start = [];
  const goal = [];
  for (let i = 0; i < NQ; i++) {
    start.push(-0.64 + (0.4 * i) / (NQ - 1));
    goal.push(0.17 + (0.42 * i) / (NQ - 1));
  }
  const data = [];
  for (let k = 0; k < NP; k++) {
    data.push(0.14 + (0.48 * k) / (NP - 1) + 0.012 * Math.sin(k * 2.4));
  }
  const PHI = [start];
  for (let c = 0; c < CYCLES; c++) {
    PHI.push(PHI[c].map((angle, i) => angle + LAMBDA * (goal[i] - angle)));
  }

  // Latent points of the samples, as offsets inside the noise blob.
  const NOISE = [
    [-0.55, 0.3],
    [0.1, -0.62],
    [0.6, 0.38],
    [-0.12, 0.05],
    [0.42, -0.3],
    [-0.48, -0.42],
    [0.05, 0.6],
  ];

  const INK = "#3f454e";
  const ACCENT = "#8a62a6";
  const OFF = "#1f2329";
  const DATA = "#e8590c"; // the same orange as the data on the sphere (COLOR.data in flow.js)

  const view = { W: 0, H: 0, dpr: 1, cx: 0, cyc: 0, R: 0, narrow: false };

  function layout() {
    const W = Math.round(stage.clientWidth);
    const H = Math.round(stage.clientHeight);
    if (W < 40 || H < 40) {
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    view.W = W;
    view.H = H;
    view.dpr = dpr;
    view.narrow = W < 560;
    view.R = W * (view.narrow ? 0.8 : 0.78);
    view.cx = W / 2;
    view.cyc = H * (view.narrow ? 0.5 : 0.44) + view.R;
    stage.classList.toggle("is-narrow", view.narrow);
  }

  function px(angle) {
    return view.cx + view.R * Math.sin(angle);
  }

  function py(angle) {
    return view.cyc - view.R * Math.cos(angle);
  }

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const easeOut = (u) => 1 - Math.pow(1 - u, 3);
  const easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

  function locate(t) {
    if (t >= CYCLES * CYCLE) {
      return { cycle: CYCLES - 1, stage: 4, u: clamp01((t - CYCLES * CYCLE) / 1100) };
    }
    const cycle = Math.floor(t / CYCLE);
    const tau = t - cycle * CYCLE;
    for (let s = 3; s >= 0; s--) {
      if (tau >= START[s]) {
        return { cycle, stage: s, u: clamp01((tau - START[s]) / DURATION[s]), gap: tau >= START[s] + DURATION[s] };
      }
    }
    return { cycle, stage: 0, u: 0 };
  }

  function place(name, x, y, alpha) {
    const el = labels[name];
    if (!el) {
      return;
    }
    const opacity = alpha <= 0.01 ? "0" : alpha >= 0.99 ? "1" : alpha.toFixed(2);
    if (el.style.opacity !== opacity) {
      el.style.opacity = opacity;
    }
    if (alpha > 0.01) {
      el.style.transform = "translate(-50%, -50%) translate(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px)";
    }
  }

  function arrowHead(x, y, dx, dy, size) {
    const norm = Math.hypot(dx, dy) || 1;
    const ux = dx / norm;
    const uy = dy / norm;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - size * ux + 0.5 * size * uy, y - size * uy - 0.5 * size * ux);
    ctx.lineTo(x - size * ux - 0.5 * size * uy, y - size * uy + 0.5 * size * ux);
    ctx.closePath();
    ctx.fill();
  }

  function draw(t) {
    const W = view.W;
    const H = view.H;
    if (!W) {
      return;
    }
    const R = view.R;
    const narrow = view.narrow;
    const at = locate(t);
    const s = at.stage;
    const u = at.u;
    const from = s === 4 ? PHI[CYCLES] : PHI[at.cycle];
    const to = s === 4 ? PHI[CYCLES] : PHI[at.cycle + 1];
    const first = at.cycle === 0;
    const detailed = at.cycle < 2 && s < 4;

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    /* the manifold */
    const a0 = -0.9;
    const a1 = 0.9;
    ctx.beginPath();
    ctx.moveTo(px(a0), H + 4);
    for (let i = 0; i <= 80; i++) {
      const a = a0 + ((a1 - a0) * i) / 80;
      ctx.lineTo(px(a), py(a));
    }
    ctx.lineTo(px(a1), H + 4);
    ctx.closePath();
    const hill = ctx.createLinearGradient(0, py(0), 0, H);
    hill.addColorStop(0, "rgba(138, 98, 166, 0.085)");
    hill.addColorStop(1, "rgba(138, 98, 166, 0.01)");
    ctx.fillStyle = hill;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i <= 80; i++) {
      const a = a0 + ((a1 - a0) * i) / 80;
      if (i === 0) {
        ctx.moveTo(px(a), py(a));
      } else {
        ctx.lineTo(px(a), py(a));
      }
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#7b818c";
    ctx.stroke();

    /* envelopes of the moving parts */
    const armAlpha = s === 1 || s === 2 ? 1 : s === 3 ? clamp01(1 - u * 2.4) : 0;
    const armLength = s === 1 ? easeOut(u) : s >= 2 && s < 4 ? 1 : 0;
    const tipAlpha = s === 2 ? clamp01(u / 0.2) : s === 3 ? armAlpha : 0;
    const dropProgress = s === 2 ? easeInOut(clamp01((u - 0.18) / 0.5)) : s === 3 ? 1 : 0;
    const dropAlpha = s === 2 ? 1 : s === 3 ? armAlpha : 0;
    const ringAlpha = s === 2 ? clamp01((u - 0.55) / 0.25) : s === 3 ? clamp01((1 - u) / 0.18) : 0;
    const slide = s === 3 ? easeInOut(u) : 0;
    const lineProgress = s === 0 ? easeOut(clamp01(u / 0.7)) : 1;
    const lineAlpha = s === 0 ? 0.5 : s === 1 ? 0.5 * clamp01(1 - u * 2.5) : 0;
    const popIn = first && s === 0 ? clamp01((u - 0.4) / 0.35) : 1;
    const pulse = s === 4 ? Math.sin(Math.PI * u) : !first && s === 0 ? Math.sin(Math.PI * clamp01((u - 0.35) / 0.5)) : 0;

    /* noise blob and the generator map */
    const blobX = W * (narrow ? 0.13 : 0.11);
    const blobY = H * (narrow ? 0.17 : 0.2);
    const blobR = narrow ? 17 : 24;
    ctx.beginPath();
    ctx.arc(blobX, blobY, blobR, 0, 2 * Math.PI);
    ctx.fillStyle = "rgba(93, 100, 112, 0.1)";
    ctx.fill();

    if (lineAlpha > 0.01) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = INK;
      for (let i = 0; i < NQ; i++) {
        const zx = blobX + NOISE[i][0] * blobR;
        const zy = blobY + NOISE[i][1] * blobR;
        const ex = px(from[i]);
        const ey = py(from[i]);
        const mx = zx + (ex - zx) * 0.2;
        const my = zy + (ey - zy) * 0.75;
        ctx.globalAlpha = lineAlpha * (i === FOCAL ? 1 : 0.5);
        ctx.beginPath();
        ctx.moveTo(zx, zy);
        // the part of the curve from the latent point up to lineProgress
        for (let k = 1; k <= 24; k++) {
          const w = (lineProgress * k) / 24;
          const qx = (1 - w) * (1 - w) * zx + 2 * (1 - w) * w * mx + w * w * ex;
          const qy = (1 - w) * (1 - w) * zy + 2 * (1 - w) * w * my + w * w * ey;
          ctx.lineTo(qx, qy);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = INK;
    for (let i = 0; i < NQ; i++) {
      const jitter = s === 0 ? 1 + 0.25 * Math.sin(Math.PI * clamp01(u / 0.4)) : 1;
      ctx.beginPath();
      ctx.arc(blobX + NOISE[i][0] * blobR * jitter, blobY + NOISE[i][1] * blobR * jitter, narrow ? 1.5 : 1.9, 0, 2 * Math.PI);
      ctx.fill();
    }

    /* data */
    for (let k = 0; k < NP; k++) {
      ctx.beginPath();
      ctx.arc(px(data[k]), py(data[k]), narrow ? 2.6 : 3.3, 0, 2 * Math.PI);
      ctx.fillStyle = DATA;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }

    /* tangent line at the labelled sample */
    if (armAlpha > 0.01) {
      const a = from[FOCAL];
      const length = R * (to[FOCAL] - a);
      const reach = Math.min(narrow ? 22 : 48, length * 0.5);
      ctx.globalAlpha = armAlpha * (s === 1 ? clamp01(u * 3) : 1);
      ctx.beginPath();
      ctx.moveTo(px(a) - reach * Math.cos(a), py(a) - reach * Math.sin(a));
      ctx.lineTo(px(a) + (length + reach) * Math.cos(a), py(a) + (length + reach) * Math.sin(a));
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#b3b8c2";
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    /* geodesic segments, drift arrows, straight-step end points, retraction */
    for (let i = 0; i < NQ; i++) {
      const focal = i === FOCAL;
      const a = from[i];
      const b = to[i];
      const length = R * (b - a);
      const x0 = px(a);
      const y0 = py(a);
      const tx = Math.cos(a);
      const ty = Math.sin(a);
      const tipX = x0 + length * armLength * tx;
      const tipY = y0 + length * armLength * ty;
      const weight = focal ? 1 : 0.3;

      if (dropAlpha > 0.01 && dropProgress > 0) {
        ctx.globalAlpha = dropAlpha * (focal ? 0.6 : 0.22);
        ctx.beginPath();
        for (let k = 0; k <= 16; k++) {
          const angle = a + ((b - a) * dropProgress * k) / 16;
          if (k === 0) {
            ctx.moveTo(px(angle), py(angle));
          } else {
            ctx.lineTo(px(angle), py(angle));
          }
        }
        ctx.lineWidth = focal ? 4 : 3;
        ctx.strokeStyle = ACCENT;
        ctx.stroke();
      }

      if (armAlpha > 0.01 && armLength > 0.02) {
        ctx.globalAlpha = armAlpha * weight;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(tipX, tipY);
        ctx.lineWidth = focal ? 2.2 : 1.6;
        ctx.strokeStyle = ACCENT;
        ctx.stroke();
        ctx.fillStyle = ACCENT;
        arrowHead(tipX, tipY, tx, ty, focal ? 9 : 7);
      }

      if (dropAlpha > 0.01 && dropProgress > 0 && focal) {
        // the retraction brings the straight step back onto the manifold
        const endX = px(b);
        const endY = py(b);
        const fullX = x0 + length * tx;
        const fullY = y0 + length * ty;
        const dx = endX - fullX;
        const dy = endY - fullY;
        ctx.globalAlpha = dropAlpha * 0.8;
        ctx.beginPath();
        ctx.moveTo(fullX, fullY);
        ctx.lineTo(fullX + dx * dropProgress, fullY + dy * dropProgress);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = OFF;
        ctx.stroke();
        if (dropProgress > 0.9 && Math.hypot(dx, dy) > 14) {
          ctx.fillStyle = OFF;
          arrowHead(endX - (dx / Math.hypot(dx, dy)) * 8, endY - (dy / Math.hypot(dx, dy)) * 8, dx, dy, 6);
        }
      }

      if (tipAlpha > 0.01) {
        ctx.globalAlpha = tipAlpha * (focal ? 1 : 0.4);
        ctx.beginPath();
        ctx.arc(x0 + length * tx, y0 + length * ty, focal ? 4.8 : 3.6, 0, 2 * Math.PI);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = OFF;
        ctx.stroke();
      }

      if (ringAlpha > 0.01) {
        ctx.globalAlpha = ringAlpha * (focal ? 1 : 0.55);
        ctx.beginPath();
        ctx.arc(px(b), py(b), (focal ? 7.6 : 6) * (s === 2 ? 0.7 + 0.3 * ringAlpha : 1), 0, 2 * Math.PI);
        ctx.lineWidth = 2;
        ctx.strokeStyle = ACCENT;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /* generated samples */
    let centroid = 0;
    for (let i = 0; i < NQ; i++) {
      const angle = from[i] + (to[i] - from[i]) * slide;
      centroid += angle / NQ;
      if (popIn <= 0.01) {
        continue;
      }
      const base = i === FOCAL ? (narrow ? 4.6 : 5.6) : narrow ? 3.8 : 4.6;
      ctx.globalAlpha = popIn;
      ctx.beginPath();
      ctx.arc(px(angle), py(angle), base * (0.5 + 0.5 * popIn) * (1 + 0.28 * pulse), 0, 2 * Math.PI);
      ctx.fillStyle = ACCENT;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    /* labels (HTML, typeset by KaTeX) */
    const fa = from[FOCAL];
    const fb = to[FOCAL];
    const flen = R * (fb - fa);
    const nx = Math.sin(fa); // outward normal at the labelled sample
    const ny = -Math.cos(fa);
    const tx = Math.cos(fa);
    const ty = Math.sin(fa);
    const fx = px(fa);
    const fy = py(fa);
    const show = detailed ? 1 : 0;
    const off = narrow ? 15 : 21;

    place("noise", blobX + blobR + (narrow ? 24 : 34), blobY - (narrow ? 2 : 0), 1);
    place(
      "map",
      blobX + NOISE[FOCAL][0] * blobR + (fx - blobX) * 0.36 + 18,
      blobY + (fy - blobY) * 0.52,
      first ? clamp01(lineAlpha * 2) * clamp01((u - 0.25) / 0.3 + (s > 0 ? 1 : 0)) : 0
    );
    place(
      "x",
      fx + (off - 3) * nx - 13 * tx,
      fy + (off - 3) * ny - 13 * ty,
      show * (s === 0 ? clamp01((u - 0.7) / 0.25) : s === 3 ? clamp01(1 - u * 3) : 1)
    );
    const driftX = fx + 0.46 * flen * tx + (off + 2) * nx;
    const driftY = fy + 0.46 * flen * ty + (off + 2) * ny;
    const euclidX = Math.min(W - (narrow ? 44 : 80), fx + flen * tx + (narrow ? 4 : 30));
    const euclidY = fy + flen * ty - (off + 2);
    let driftAlpha = s === 1 ? clamp01((u - 0.45) / 0.3) : s === 2 ? 1 : s === 3 ? armAlpha : 0;
    // On a short step (a later pass, a narrow screen) the label of the straight step
    // would land on the label of the drift: it then takes its place.
    if (show && tipAlpha > 0 && labels.drift && labels.euclid) {
      const reachX = (labels.drift.offsetWidth + labels.euclid.offsetWidth) / 2 + 8;
      const reachY = (labels.drift.offsetHeight + labels.euclid.offsetHeight) / 2 + 2;
      if (Math.abs(euclidX - driftX) < reachX && Math.abs(euclidY - driftY) < reachY) {
        driftAlpha = s === 3 ? 0 : driftAlpha * (1 - tipAlpha);
      }
    }
    place("drift", driftX, driftY, show * driftAlpha);
    place("euclid", euclidX, euclidY, show * tipAlpha);
    const targetX = px(fb) - (off + 3) * Math.sin(fb);
    place("target", targetX, py(fb) + (off + 3) * Math.cos(fb), show * ringAlpha);

    // "samples" follows the pack at a fixed depth under the curve. While the target label
    // is shown it waits to the left of it, and catches up once that label has faded.
    const depth = R - off - 12;
    let modelAngle = centroid;
    if (show && (s === 2 || s === 3) && labels.model && labels.target) {
      const sinceFade = t - at.cycle * CYCLE - START[3] - 0.82 * DURATION[3];
      const wait = s === 2 ? ringAlpha : 1 - easeInOut(clamp01(sinceFade / 600));
      const limit = targetX - (labels.model.offsetWidth + labels.target.offsetWidth) / 2 - 6;
      const sine = (limit - view.cx) / depth;
      if (wait > 0 && sine > -1 && sine < Math.sin(centroid)) {
        modelAngle = centroid + (Math.asin(sine) - centroid) * wait;
      }
    }
    place("model", view.cx + depth * Math.sin(modelAngle), view.cyc - depth * Math.cos(modelAngle), popIn);
    place("data", px(0.4) + (off + 16) * Math.sin(0.4), py(0.4) - (off + 16) * Math.cos(0.4), 1);
    place("manifold", px(-0.6) + (narrow ? 20 : 30), Math.min(H - 14, py(-0.6) + (narrow ? 26 : 34)), 1);

    chips.forEach((chip, index) => {
      const active = index === s && !at.gap;
      if (chip.classList.contains("is-active") !== active) {
        chip.classList.toggle("is-active", active);
        if (active) {
          chip.setAttribute("aria-current", "step");
        } else {
          chip.removeAttribute("aria-current");
        }
      }
    });
  }

  /* ---------- playback ---------- */
  const state = { t: 0, running: false, inView: false, started: false, fading: false };
  let raf = 0;
  let last = 0;

  function frame(now) {
    raf = 0;
    if (!state.running || !state.inView) {
      return;
    }
    if (!last) {
      last = now;
    }
    // The first two steps play at reading speed, the repeats faster.
    const rate = state.t >= 2 * CYCLE && state.t < CYCLES * CYCLE ? 1.8 : 1;
    state.t += rate * Math.max(0, Math.min(now - last, 100));
    last = now;

    if (state.t >= TOTAL && !state.fading) {
      state.fading = true;
      stage.classList.add("is-fading");
      window.setTimeout(() => {
        state.t = 0;
        state.fading = false;
        draw(0);
        stage.classList.remove("is-fading");
      }, FADE);
    }
    if (!state.fading) {
      draw(state.t);
    }
    schedule();
  }

  function schedule() {
    if (!raf && state.running && state.inView) {
      raf = window.requestAnimationFrame(frame);
    }
  }

  function syncButton() {
    if (toggleButton) {
      toggleButton.textContent = state.running ? "Pause" : "Play";
      toggleButton.setAttribute("aria-label", state.running ? "Pause the animation" : "Play the animation");
    }
  }

  function play() {
    state.running = true;
    state.started = true;
    last = 0;
    syncButton();
    schedule();
  }

  function pause() {
    state.running = false;
    syncButton();
  }

  chips.forEach((chip, index) => {
    chip.addEventListener("click", () => {
      const cycle = state.t >= CYCLES * CYCLE ? 0 : Math.min(1, Math.floor(state.t / CYCLE));
      if (state.running) {
        state.t = cycle * CYCLE + START[index];
      } else {
        // paused: show the stage completed
        state.t = cycle * CYCLE + START[index] + DURATION[index] - 1;
      }
      draw(state.t);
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

  /* ---------- start-up ---------- */
  // At rest the diagram shows the first step with every part in place.
  state.t = START[2] + DURATION[2] - 1;
  layout();
  draw(state.t);
  syncButton();
  root.classList.add("is-ready");

  if ("ResizeObserver" in window) {
    let size = "";
    new ResizeObserver(() => {
      const next = stage.clientWidth + "x" + stage.clientHeight;
      if (next !== size) {
        size = next;
        layout();
        draw(state.t);
      }
    }).observe(stage);
  } else {
    window.addEventListener("resize", () => {
      layout();
      draw(state.t);
    });
  }

  function begin() {
    if (state.started || reducedMotion) {
      return;
    }
    state.t = 0;
    play();
  }

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(
      (entries) => {
        state.inView = entries[0].isIntersecting;
        if (state.inView && !state.started) {
          begin();
        } else {
          last = 0;
          schedule();
        }
      },
      { threshold: 0.3 }
    ).observe(stage);
  } else {
    state.inView = true;
    begin();
  }

  // Handle for debugging from the console.
  root.stepDiagram = { state, draw, layout, frame, play, pause, TOTAL, CYCLE, START, DURATION };
})();
