/*
 * Result charts, built from the result tables in the page.
 *
 * The tables are the single source of the numbers: every chart reads its
 * values from the table named in its data-source attribute, and the
 * "Charts / Tables" switch shows one or the other. Without JavaScript the
 * tables are shown.
 *
 *   data-chart="multiples"  small panels with one dot (mean) and whisker
 *                           (± std) per method. By default: one panel per
 *                           table row, one method per column. With
 *                           data-orient="columns": one panel per column
 *                           (each marked with data-measure, data-dir and
 *                           data-space), one method per table row.
 *   data-chart="bars"       one row per method, one bar per measure column
 *                           (columns marked with data-measure)
 */
(function () {
  "use strict";

  const section = document.getElementById("results");
  if (!section) {
    return;
  }

  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) {
      el.className = className;
    }
    if (text !== undefined) {
      el.textContent = text;
    }
    return el;
  }

  // "0.032 ± 0.0068" -> { label: "0.032", value: 0.032, sd: "0.0068" }, and "–" -> value null
  function readCell(cell) {
    const pm = cell.querySelector(".pm");
    const sd = pm ? pm.textContent.replace(/[^0-9.]/g, "") : "";
    const label = (pm ? cell.textContent.replace(pm.textContent, "") : cell.textContent).trim();
    const value = parseFloat(label);
    return {
      label,
      value: Number.isFinite(value) ? value : null,
      sd,
      best: cell.classList.contains("r1"),
    };
  }

  function readName(cell) {
    const clone = cell.cloneNode(true);
    clone.querySelectorAll(".ours, .th-sub").forEach((tag) => tag.remove());
    return clone.textContent.replace(/[\u2191\u2193]/g, "").replace(/\s+/g, " ").trim();
  }

  // The end of a zero-based axis: the next round number above the largest mark.
  const NICE = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  function niceCeil(v) {
    const power = Math.pow(10, Math.floor(Math.log10(v)));
    const lead = v / power;
    const step = NICE.find((n) => n >= lead - 1e-9) || 10;
    return Number((step * power).toPrecision(4));
  }

  const arrow = (dir) => (dir === "down" ? " \u2193" : dir === "up" ? " \u2191" : "");
  const better = (dir) => (dir === "down" ? "lower is better" : dir === "up" ? "higher is better" : "");

  /* ---------- tooltip ---------- */
  const tip = make("div", "chart-tip");
  tip.hidden = true;
  tip.setAttribute("aria-hidden", "true");
  document.body.appendChild(tip);

  function showTip(target, lines, clientX) {
    tip.textContent = "";
    lines.forEach((line, index) => {
      tip.appendChild(make("div", index === 0 ? "chart-tip-title" : "chart-tip-line", line));
    });
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const x = clientX === undefined ? box.left + box.width / 2 : clientX;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, x - width / 2));
    let top = box.top - height - 8;
    if (top < 8) {
      top = box.bottom + 8;
    }
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }

  function hideTip() {
    tip.hidden = true;
  }

  function attachTip(target, lines) {
    target.tabIndex = 0;
    target.setAttribute("aria-label", lines.join(". "));
    target.addEventListener("pointerenter", (event) => showTip(target, lines, event.clientX));
    target.addEventListener("pointermove", (event) => showTip(target, lines, event.clientX));
    target.addEventListener("pointerleave", hideTip);
    target.addEventListener("focus", () => showTip(target, lines));
    target.addEventListener("blur", hideTip);
  }

  window.addEventListener("scroll", hideTip, { passive: true });

  /* ---------- small multiples: dot and whisker per method ---------- */
  // Reads the table as panels ("facets") and methods ("series"), whichever way it is laid out.
  function readFacets(host, table) {
    const head = Array.from(table.tHead.rows[0].cells).slice(1);
    const body = Array.from(table.tBodies[0].rows);
    const seriesOf = (cell) => ({
      name: cell.dataset.short || readName(cell),
      full: readName(cell),
      ours: !!cell.querySelector(".ours"),
    });

    if (host.dataset.orient === "columns") {
      return {
        series: body.map((row) => seriesOf(row.cells[0])),
        facets: head.map((cell, index) => ({
          title: readName(cell),
          space: cell.dataset.space || "",
          measure: cell.dataset.measure || host.dataset.measure || "",
          dir: cell.dataset.dir || host.dataset.dir || "",
          cells: body.map((row) => readCell(row.cells[index + 1])),
        })),
      };
    }

    return {
      series: head.map(seriesOf),
      facets: body.map((row) => ({
        title: row.cells[0].textContent.trim(),
        space: "",
        measure: host.dataset.measure || "",
        dir: host.dataset.dir || "",
        cells: Array.from(row.cells).slice(1).map(readCell),
      })),
    };
  }

  function buildMultiples(host, table) {
    const { series, facets } = readFacets(host, table);
    // With one method per table row, a method without a value keeps its place,
    // so that the same method sits on the same line in every panel.
    const keepGaps = host.dataset.orient === "columns";

    host.setAttribute("role", "group");
    facets.forEach((facet) => {
      const top = Math.max.apply(
        null,
        facet.cells.map((cell) => (cell.value || 0) + (parseFloat(cell.sd) || 0))
      );
      const scale = niceCeil(top * 1.02);

      const panel = make("div", "panel");
      panel.setAttribute("role", "list");
      panel.setAttribute("aria-label", facet.title + ", " + facet.measure + ", " + better(facet.dir));
      const heading = make("div", "panel-title", facet.title);
      if (facet.space) {
        heading.appendChild(make("span", "panel-meta", facet.space + " \u00b7 " + facet.measure + arrow(facet.dir)));
      }
      panel.appendChild(heading);

      let previousOurs = null;
      facet.cells.forEach((cell, index) => {
        const method = series[index];
        const missing = cell.value === null;
        if (missing && !keepGaps) {
          return;
        }
        const sd = parseFloat(cell.sd) || 0;
        const item = make(
          "div",
          "dot-row" + (method.ours ? " is-ours" : "") + (cell.best ? " is-best" : "") + (missing ? " is-missing" : "")
        );
        // a little air where the baselines end and our methods begin
        if (previousOurs === false && method.ours) {
          item.classList.add("starts-group");
        }
        previousOurs = method.ours;
        item.setAttribute("role", "listitem");
        item.appendChild(make("span", "dot-name", method.name));

        const track = make("span", "dot-track");
        if (!missing && sd > 0) {
          const whisker = make("span", "whisker");
          const low = Math.max(0, cell.value - sd);
          whisker.style.left = (100 * low) / scale + "%";
          whisker.style.width = (100 * (Math.min(scale, cell.value + sd) - low)) / scale + "%";
          track.appendChild(whisker);
        }
        if (!missing) {
          const mark = make("span", "dot");
          mark.style.left = (100 * cell.value) / scale + "%";
          track.appendChild(mark);
        }
        item.appendChild(track);
        item.appendChild(make("span", "dot-value", missing ? "\u2013" : cell.label));

        attachTip(item, [
          method.full + (method.ours ? " (ours)" : ""),
          missing
            ? facet.title + ": not reported"
            : facet.title + ": " + facet.measure + " " + cell.label + (cell.sd ? " \u00b1 " + cell.sd : "") + (cell.best ? ", best" : ""),
        ]);
        panel.appendChild(item);
      });

      const axis = make("div", "dot-axis");
      axis.setAttribute("aria-hidden", "true");
      axis.appendChild(make("span", "", ""));
      const ticks = make("span", "dot-ticks");
      ticks.appendChild(make("span", "", "0"));
      ticks.appendChild(make("span", "", String(+scale.toPrecision(2))));
      axis.appendChild(ticks);
      axis.appendChild(make("span", "", ""));
      panel.appendChild(axis);

      host.appendChild(panel);
    });
  }

  /* ---------- bars: one row per method, one bar per measure ---------- */
  function buildBars(host, table) {
    const head = Array.from(table.tHead.rows[0].cells);
    const groupIndex = head.findIndex((cell) => cell.hasAttribute("data-group"));
    const measures = [];
    head.forEach((cell, index) => {
      if (cell.dataset.measure) {
        measures.push({ index, name: cell.dataset.measure, dir: cell.dataset.dir || "" });
      }
    });

    const rows = Array.from(table.tBodies[0].rows).map((row) => ({
      name: readName(row.cells[0]),
      ours: !!row.cells[0].querySelector(".ours"),
      group: groupIndex >= 0 ? row.cells[groupIndex].textContent.trim() : "",
      cells: measures.map((measure) => readCell(row.cells[measure.index])),
    }));
    const tops = measures.map((measure, m) =>
      Math.max.apply(
        null,
        rows.map((row) => row.cells[m].value || 0)
      )
    );
    const title = host.dataset.title || "";

    host.setAttribute("role", "list");
    host.setAttribute(
      "aria-label",
      title + ": " + measures.map((measure) => measure.name + ", " + better(measure.dir)).join(". ")
    );
    host.style.setProperty("--measures", String(measures.length));
    host.classList.toggle("has-two", measures.length > 1);

    const header = make("div", "bar-row bar-head");
    header.setAttribute("aria-hidden", "true");
    header.appendChild(make("span", "bar-name chart-title", title));
    measures.forEach((measure) => {
      const cell = make("span", "bar-measure", measure.name + arrow(measure.dir));
      cell.title = better(measure.dir);
      header.appendChild(cell);
    });
    host.appendChild(header);

    let group = null;
    rows.forEach((row) => {
      if (groupIndex >= 0 && row.group !== group) {
        group = row.group;
        const label = make("div", "bar-group", group === "1" ? "1 step" : group + " steps");
        label.setAttribute("role", "presentation");
        host.appendChild(label);
      }

      const best = row.cells.some((cell) => cell.best);
      const item = make("div", "bar-row" + (row.ours ? " is-ours" : "") + (best ? " has-best" : ""));
      item.setAttribute("role", "listitem");
      item.appendChild(make("span", "bar-name", row.name));

      const lines = [row.name + (row.ours ? " (ours)" : "") + (row.group ? ", " + (row.group === "1" ? "1 step" : row.group + " steps") : "")];
      row.cells.forEach((cell, m) => {
        const slot = make("span", "bar-cell" + (cell.best ? " is-best" : ""));
        if (cell.value === null) {
          slot.classList.add("is-missing");
          slot.appendChild(make("span", "bar-value", "\u2013"));
          lines.push(measures[m].name + ": not reported");
        } else {
          const bar = make("span", "bar");
          bar.style.setProperty("--share", String(cell.value / tops[m]));
          slot.appendChild(bar);
          slot.appendChild(make("span", "bar-value", cell.label));
          lines.push(measures[m].name + " " + cell.label + (cell.sd ? " \u00b1 " + cell.sd : "") + (cell.best ? ", best" : ""));
        }
        item.appendChild(slot);
      });

      attachTip(item, lines);
      host.appendChild(item);
    });
  }

  /* ---------- build ---------- */
  const charts = Array.from(section.querySelectorAll("[data-chart]"));
  let built = 0;

  charts.forEach((host) => {
    const table = document.getElementById(host.dataset.source || "");
    if (!table || !table.tHead || !table.tBodies.length) {
      return;
    }
    try {
      if (host.dataset.chart === "multiples") {
        buildMultiples(host, table);
      } else {
        buildBars(host, table);
      }
      built += 1;
    } catch (error) {
      host.textContent = "";
    }
  });

  if (!built) {
    return;
  }

  /* ---------- charts / tables switch ---------- */
  const buttons = Array.from(section.querySelectorAll("[data-view]"));

  function setView(view) {
    section.dataset.view = view;
    buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
    hideTip();
  }

  buttons.forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  section.querySelectorAll(".view-toggle").forEach((el) => {
    el.hidden = false;
  });
  setView("charts");

  /* ---------- marks grow in when a chart scrolls into view ---------- */
  if (reducedMotion || !("IntersectionObserver" in window)) {
    charts.forEach((host) => host.classList.add("is-in"));
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-in");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.2 }
    );
    charts.forEach((host) => observer.observe(host));
    // Printing shows every mark in full: see the print rules in styles.css.
  }
})();
