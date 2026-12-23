# R-WGF project page

Project page for **One-Step Generation via Riemannian Wasserstein Gradient Flows** (ICLR 2027).
A static site with no build step: plain HTML, CSS and vanilla JavaScript.

The page is built to be watched rather than read: a live teaser, an animated
diagram of one training step, result tables, and a browser of samples. The
only long text is the abstract, folded under a button.

## Files

| File | What it holds |
| --- | --- |
| `index.html` | All text, the result tables, links and the BibTeX entry |
| `styles.css` | Styles (same look as the IDLM project page) |
| `flow.js` | The live teaser: samples flowing on the sphere and on the product of simplices |
| `method.js` | The animated diagram in "Training Procedure" |
| `script.js` | Copy button, formula rendering, enlarging a picture on click, the sample browser |
| `assets/` | Sample grids and the static teaser from the arXiv source, the torus and rotation samples from the revised paper, the video and its poster, the link-preview picture, favicons |

Fonts, KaTeX and the shields.io badges load from CDNs. Formulas have a plain-text
fallback in the markup, so the page stays readable if KaTeX does not load.
Without JavaScript the page shows the static teaser image, the result tables and
the full figure of torus and rotation samples.

## Preview locally

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/>. This simple server cannot jump to a later
point of the video. The published page can.

## Published with GitHub Pages

The page is served at <https://david-cripto.github.io/rwgf-project-page/> from the `main`
branch, folder `/ (root)`. A push to `main` updates it in a minute or two. The empty
`.nojekyll` file tells GitHub Pages to serve the files as they are.

**Versions of the page's own files.** `index.html` loads `styles.css`, `script.js`,
`flow.js` and `method.js` with a version after the name, for example
`styles.css?v=1a2b3c4d`. GitHub Pages lets a browser reuse a file for ten minutes
without asking for it again, so without the version a returning visitor can get the
new page together with the old stylesheet. That is how the video once showed up at
its full 1920 pixels. When you change one of these four files, change its version in
`index.html` in the same commit. Any new value works. The ones in use are the first
eight characters of the file's checksum:

```bash
shasum -a 256 styles.css | cut -c1-8
```

The address is written four times in the head of `index.html` (`canonical`, `og:url`,
`og:image`, `twitter:image`), because link previews in messengers and social networks
need absolute URLs. Change it there if the page moves.
`assets/rwgf-social-card.png` is the 1200×630 preview picture: the static teaser
on a white canvas.

## Things you may want to edit

- **Links.** The badges under the authors lead to arXiv, OpenReview, alphaXiv, the
  code on GitHub and the checkpoints on Hugging Face. `index.html` has a commented
  template for a blog badge right after them.
- **Venue line.** `<p class="venue">ICLR 2027</p>` at the top of `index.html`
  (add "Oral" or "Spotlight" here if it applies).
- **Author links.** Check the links of all co-authors in the `authors` block.
- **Numbers.** The tables in the `#results` section follow the revised paper
  (the version with tori, rotations and rigid poses, Tables 2 to 5). The arXiv
  badge points to 2610.04454. If the version posted there is older, its numbers
  differ from the page. The two LM1B quotes are written by hand.
- **Best and ranked cells.** A table cell with class `r1` is the best one: bold,
  on the darkest shade. `r2` and `r3` are the next two, on lighter shades. In the
  table of tori, rotations and poses the ranks follow the unrounded means, as in
  the paper, so one of several equal rounded values can be the bold one.

## The live teaser (`flow.js`)

It is an illustration, not an experiment from the paper. Both scenes run the
same loop: estimate the drift of the chosen objective (Sinkhorn, MMD or KL),
take one step, repeat.

- **Sphere.** 140 samples and 140 data points on S². The Riemannian update
  projects the drift onto the tangent plane and moves along the exponential map.
  Sinkhorn uses the geodesic cost. The Euclidean update adds the ambient drift,
  so samples leave the sphere (hollow rings). Samples are purple. Data points
  are orange (`COLOR.data`) and are drawn above the samples, so they stay
  visible when a sample reaches them.
- **Product of simplices.** 90 samples on (Δ²)³, one triangle per word, three
  one-hot "sentences" as data. The Riemannian update uses the Fisher–Rao metric
  map and the exponentiated retraction. The Euclidean one is additive and lets
  samples leave the simplex (hollow marks). The bars under the triangles count
  the samples that decode to each sentence.

The teaser cycles through the three objectives until the reader touches a
control, and pauses when it is off screen. It has no pause or restart button:
the loop starts again by itself after a short hold, and picking an objective or
an update restarts it. Under "reduce motion" nothing animates, and the scenes
show the end state of the current choice. Step sizes, bandwidths and the
entropic regularization are in the two `CONFIG` objects in `flow.js`. The steps
are capped in length, and a step size set too high makes the samples jitter
instead of settling.

To drop the teaser, delete the `<div class="flow" id="flow">` block and the
`flow.js` script tag, and remove the `<noscript>` tags around the static teaser
image so that it shows instead.

## The video

`assets/rwgf-video.mp4` is the one-minute explainer in the "Video" section, with
`assets/rwgf-video-poster.jpg` (its first frame) shown before it plays. It does
not start by itself, because it has sound. The `style` attribute on the `<video>`
element keeps it inside the page even if the stylesheet does not load.

The file is a web encode of the 93.5 MB master (`R-WGF-Laptop-EN-ICLR2027.mp4`,
which is not in this repository): same 1920×1080 picture at 60 frames a second,
H.264 at constant quality 0.70 with the macOS hardware encoder, AAC audio at
160 kbit/s, index at the front of the file so that it plays while it downloads.
That gives about 48 MiB. To replace the video, keep the new file under 50 MiB:
GitHub warns above that size and refuses files over 100 MiB.

## The sample browser (`script.js`)

Held-out data next to the one-step samples of one method, for Proline, RNA,
Fisher and Swiss Roll. The methods take turns until the reader picks one. There
is no pause button: picking a method stops the turns. Under "reduce motion" they
do not move on their own.

- `assets/rwgf-manifold-samples.jpg` holds all twenty drawings in a 4 × 5 grid
  without gaps: one column per dataset, one row per method, the data in row 0.
  The file is named in `data-sprite` on the `figure`. A button's `data-row` is
  its row. The drawings are cut from the paper's figure (rendered from the PDF
  at 6×, each cell 408 × 348 px), so a new figure needs the same cut.
- `assets/rwgf-manifold-samples-full.jpg` is the figure as printed in the
  paper, with one change: the row label "RMF (adapted)" is shortened to "RMF"
  (the second word is painted over in the picture). The page shows it only
  without JavaScript.

## The step diagram (`method.js`)

A schematic, not a simulation: four passes of sample → drift → retract → regress
on a curve that stands for the manifold, the first two slow and labelled, the
next two faster. The chips under it jump to a stage. The diagram has no pause
button: it loops while it is on screen. Under "reduce motion" it does not
animate, and a chip shows its stage as a still picture. Timings are the
`DURATION`, `GAP`, `CYCLES` and `HOLD` constants at the top of the file.

## Colors

The three sentence colors (`#257de0`, `#e8590c`, `#0a9d7c`) differ from the red,
green and gold of the paper's figure on purpose: that trio is hard to tell apart
with red-green color blindness, and its gold and green are close for everyone.
In the result tables the shade of a ranked cell is the blue of `--rank` in
`styles.css`.

Wherever generated samples and data are drawn as points, the samples are purple
(`#8a62a6`) and the data are orange (`#e8590c`, the orange of the sentences):
on the sphere (`COLOR.data` in `flow.js`, and the legend swatch in `index.html`)
and in the step diagram (`DATA` in `method.js`). The two labels of the step
diagram wear the colours of their points: "samples q" is purple (`--accent`) and
"data p" is orange (the `[data-label="model"]` and `[data-label="data"]` rules in
`styles.css`). The orange is written in four places. Change them together.
