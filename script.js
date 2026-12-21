(function () {
  "use strict";

  /* ------------------------------------------------------------------
   * Copy buttons
   * ---------------------------------------------------------------- */
  const selectContents = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };

  // Returns true when the text reached the clipboard. If the Clipboard API is
  // not available (plain http, embedded views), the text is selected and the
  // legacy copy command is tried, so the reader can at least press Ctrl/Cmd+C.
  const copyFrom = async (node) => {
    try {
      await navigator.clipboard.writeText(node.innerText);
      return true;
    } catch {
      selectContents(node);
      try {
        return document.execCommand("copy");
      } catch {
        return false;
      }
    }
  };

  document.querySelectorAll("[data-copy-target]").forEach((button) => {
    const defaultLabel = button.textContent;
    let timer = 0;

    button.addEventListener("click", async () => {
      const targetId = button.getAttribute("data-copy-target");
      const target = targetId ? document.getElementById(targetId) : null;

      if (!target) {
        return;
      }

      const copied = await copyFrom(target);
      const isApple = /Mac|iPhone|iPad/.test(navigator.platform || "");

      button.textContent = copied ? "Copied" : isApple ? "Press \u2318C" : "Press Ctrl+C";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        button.textContent = defaultLabel;
      }, copied ? 1400 : 2400);
    });
  });

  /* ------------------------------------------------------------------
   * Math
   * Every formula is an element with a data-tex attribute and a plain-text
   * fallback as its content. KaTeX replaces the fallback when it is loaded.
   * If it is not, the fallback stays readable.
   * ---------------------------------------------------------------- */
  function renderMath(root) {
    if (!window.katex) {
      return;
    }

    root.querySelectorAll(".tex[data-tex]").forEach((el) => {
      if (el.dataset.rendered) {
        return;
      }

      try {
        window.katex.render(el.dataset.tex, el, {
          displayMode: el.classList.contains("display"),
          throwOnError: false,
        });
        el.dataset.rendered = "true";
      } catch {
        /* keep the fallback text */
      }
    });
  }

  renderMath(document);

  /* ------------------------------------------------------------------
   * Pictures: click to enlarge. Without <dialog> support the link
   * simply opens the image. A link without a thumbnail of its own gives
   * the description and the caption in data-alt and data-caption, and
   * the colour behind a picture that is not square in data-backdrop.
   * ---------------------------------------------------------------- */
  const lightbox = document.getElementById("lightbox");

  if (lightbox && typeof lightbox.showModal === "function") {
    const image = lightbox.querySelector("img");
    const caption = lightbox.querySelector(".lightbox-caption");

    document.querySelectorAll("a[data-zoom]").forEach((link) => {
      link.addEventListener("click", (event) => {
        const thumb = link.querySelector("img");
        const label = link.parentNode.querySelector("figcaption");
        event.preventDefault();
        image.src = link.getAttribute("href");
        image.alt = link.dataset.alt || (thumb ? thumb.alt : "");
        image.style.backgroundColor = link.dataset.backdrop || "";
        caption.textContent = link.dataset.caption || (label ? label.textContent : "");
        lightbox.showModal();
      });
    });

    // A click on the backdrop (outside the picture) closes the viewer.
    lightbox.addEventListener("click", (event) => {
      if (event.target === lightbox) {
        lightbox.close();
      }
    });
  }

  /* ------------------------------------------------------------------
   * Sample browser: held-out data next to the one-step samples of one
   * method. All drawings sit in one picture (data-sprite), one column
   * per dataset and one row per method. Row 0 is the data. The methods
   * take turns until the reader picks one or presses Pause.
   * ---------------------------------------------------------------- */
  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const DWELL = 3200;

  document.querySelectorAll(".compare[data-sprite]").forEach((root) => {
    const buttons = Array.from(root.querySelectorAll("button[data-method]"));
    const tiles = Array.from(root.querySelectorAll(".tile.is-model"));
    const toggle = root.querySelector('[data-action="toggle"]');
    const nameOut = root.querySelector('[data-out="method"]');
    const oursOut = root.querySelector('[data-out="ours"]');

    if (!buttons.length || !tiles.length) {
      return;
    }

    const methods = buttons.map((button) => ({
      id: button.dataset.method,
      row: button.dataset.row || "0",
      name: button.getAttribute("aria-label") || button.textContent.trim(),
      ours: button.hasAttribute("data-ours"),
      button,
    }));
    const pressed = methods.findIndex((method) => method.button.getAttribute("aria-pressed") === "true");

    const state = {
      index: pressed < 0 ? 0 : pressed,
      playing: !reducedMotion,
      inView: false,
      ready: false,
      timer: 0,
    };

    // One layer per method in every tile: switching is a cross-fade.
    tiles.forEach((tile) => {
      methods.forEach((method) => {
        const layer = document.createElement("span");
        layer.className = "layer tile-image";
        layer.dataset.method = method.id;
        layer.style.setProperty("--r", method.row);
        layer.setAttribute("aria-hidden", "true");
        tile.appendChild(layer);
      });
    });

    function show(index) {
      const method = methods[index];
      state.index = index;
      methods.forEach((other) => other.button.setAttribute("aria-pressed", String(other === method)));
      tiles.forEach((tile) => {
        tile.querySelectorAll(".layer").forEach((layer) => {
          layer.classList.toggle("is-on", layer.dataset.method === method.id);
        });
        tile.setAttribute("aria-label", (tile.dataset.name || "") + ": one-step samples from " + method.name);
      });
      if (nameOut) {
        nameOut.textContent = method.name;
      }
      if (oursOut) {
        oursOut.hidden = !method.ours;
      }
    }

    function schedule() {
      window.clearTimeout(state.timer);
      if (state.playing && state.inView && state.ready && !document.hidden) {
        state.timer = window.setTimeout(() => {
          show((state.index + 1) % methods.length);
          schedule();
        }, DWELL);
      }
    }

    function setPlaying(playing) {
      state.playing = playing;
      if (toggle) {
        toggle.textContent = playing ? "Pause" : "Play";
        toggle.setAttribute("aria-label", playing ? "Pause the slideshow of methods" : "Play the slideshow of methods");
      }
      schedule();
    }

    methods.forEach((method, index) => {
      method.button.addEventListener("click", () => {
        show(index);
        setPlaying(false);
      });
    });

    if (toggle) {
      toggle.addEventListener("click", () => setPlaying(!state.playing));
    }

    document.addEventListener("visibilitychange", schedule);

    // The picture is fetched when the browser gets near it, and shown once it is there.
    function load() {
      const picture = new Image();
      picture.onload = () => {
        root.style.setProperty("--sprite", 'url("' + root.dataset.sprite + '")');
        root.classList.add("is-loaded");
        state.ready = true;
        schedule();
      };
      picture.src = root.dataset.sprite;
    }

    if ("IntersectionObserver" in window) {
      const near = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            near.disconnect();
            load();
          }
        },
        { rootMargin: "900px 0px" }
      );
      near.observe(root);

      new IntersectionObserver(
        (entries) => {
          state.inView = entries[entries.length - 1].isIntersecting;
          schedule();
        },
        { threshold: 0.35 }
      ).observe(root);
    } else {
      state.inView = true;
      load();
    }

    show(state.index);
    setPlaying(state.playing);
    root.sampleBrowser = { state, show, setPlaying };
  });
})();
