// Hand-drawn flow figures shared by the interactive demos (see sketch.css).
// A figure is a sequence of nodes (boxes, arrows, hand-offs) in reading order. Pressing a
// [data-sketch-play] button lights the nodes one at a time and re-types each box's value,
// so the reader can follow the input as it changes into the output.

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const TILTS = ["-0.6deg", "0.5deg", "-0.3deg", "0.7deg", "-0.5deg", "0.3deg"];
let tilt = 0;
export const resetTilt = (start = 0) => { tilt = start; };

const ARROW_SVG = `<svg class="sk-line" viewBox="0 0 100 24" aria-hidden="true" focusable="false">` +
  `<path class="sk-shaft" pathLength="100" d="M3 13 C 28 9, 58 16, 90 12"/><path class="sk-head" d="M80 5 L92 12 L80 19"/></svg>`;
const KEY_SVG = `<svg class="sk-ico" viewBox="0 0 20 12" aria-hidden="true" focusable="false"><circle cx="5" cy="6" r="3.6"/><path d="M8.6 6 H18 M14.5 6 V9.5 M17 6 V8.5"/></svg>`;

/**
 * A box. kind: keys | data | cipher | out | drop.
 * value: plain text shown in the box (re-typed when the figure plays); pool: characters used while re-typing.
 * meta and pct: a caption and a 0–100 bar under the value (both optional).
 */
export function box({ kind = "cipher", title, note = "", value = "", meta = "", pct = null, pool = "hex", wide = false }) {
  const bar = pct == null ? "" : `<span class="sk-bar"><i style="width:${Math.max(3, Math.min(100, Math.round(pct)))}%"></i></span>`;
  return `<div class="sk-node sk-box sk-${kind}${wide ? " sk-wide" : ""}" style="--tilt:${TILTS[tilt++ % TILTS.length]}">` +
    `<span class="sk-title">${esc(title)}</span>${note ? `<span class="sk-note">${esc(note)}</span>` : ""}` +
    `<span class="sk-val${pool === "text" ? " sk-text" : ""}" data-final="${esc(value)}" data-pool="${pool}">${esc(value)}</span>` +
    `${meta ? `<span class="sk-meta">${esc(meta)}</span>` : ""}${bar}</div>`;
}
/** An arrow with the algorithm that transforms its input, and optionally the key that goes in. */
export function arrow({ algo = "", how = "", label = "", key = "", discard = false }) {
  return `<div class="sk-node sk-arrow${discard ? " sk-discard" : ""}">${algo ? `<span class="sk-algo">${esc(algo)}</span>` : ""}` +
    `${how ? `<span class="sk-how">${esc(how)}</span>` : ""}${ARROW_SVG}` +
    `${label ? `<span class="sk-label">${esc(label)}</span>` : ""}${key ? `<span class="sk-key">${KEY_SVG}${esc(key)}</span>` : ""}</div>`;
}
export const lane = (label, dashed, inner) =>
  `<div class="sk-lane${dashed ? " sk-dashed" : ""}"><span class="sk-lane-label">${esc(label)}</span><div class="sk-flow">${inner}</div></div>`;
export const handoff = (label) =>
  `<div class="sk-node sk-handoff"><svg viewBox="0 0 24 40" aria-hidden="true" focusable="false"><path class="sk-shaft" pathLength="100" d="M12 2 C 10 14, 14 24, 12 34"/><path class="sk-head" d="M5 27 L12 37 L19 27"/></svg><span>${esc(label)}</span></div>`;
/** The SVG filter that makes borders look hand-drawn. Include once per page. */
export const SKETCH_DEFS = `<svg class="sk-defs" width="0" height="0" aria-hidden="true" focusable="false"><filter id="sk-sketch" x="-5%" y="-5%" width="110%" height="110%">` +
  `<feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7" result="noise"/>` +
  `<feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter></svg>`;

const POOLS = { hex: "0123456789abcdef", text: "abcdefghijklmnopqrstuvwxyz" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Re-type a value from noise to its final text, left to right. */
function retype(el, ms) {
  const final = el.dataset.final, pool = POOLS[el.dataset.pool] || POOLS.hex;
  return new Promise((resolve) => {
    const start = performance.now();
    const frame = (t) => {
      const k = Math.min(1, (t - start) / ms), settled = Math.floor(final.length * k);
      el.textContent = final.slice(0, settled) +
        [...final.slice(settled)].map((c) => (/\s/.test(c) ? c : pool[(Math.random() * pool.length) | 0])).join("");
      if (k < 1) requestAnimationFrame(frame); else { el.textContent = final; resolve(); }
    };
    requestAnimationFrame(frame);
  });
}

let token = 0;
/** Play one figure: light its nodes in order. Re-rendering the figure stops a play in progress. */
export async function play(fig, button) {
  const mine = ++token, fast = reduceMotion();
  const nodes = [...fig.querySelectorAll(".sk-node")];
  fig.classList.add("sk-playing");
  nodes.forEach((n) => n.classList.remove("sk-lit", "sk-now"));
  if (button) button.disabled = true;
  for (const node of nodes) {
    if (mine !== token || !fig.classList.contains("sk-playing") || !node.isConnected) break;
    node.classList.add("sk-lit", "sk-now");
    const val = node.classList.contains("sk-box") && node !== nodes[0] ? node.querySelector(".sk-val") : null;
    if (val && !fast) await retype(val, 650); else await wait(fast ? 150 : node.classList.contains("sk-box") ? 450 : 600);
    node.classList.remove("sk-now");
  }
  fig.classList.remove("sk-playing");
  if (button) {
    button.disabled = false;
    if (button.dataset.again) button.textContent = button.dataset.again;
  }
}
/** Stop any play and show the figure complete (call after re-rendering it). */
export const settle = (fig) => fig.classList.remove("sk-playing");
/** Add the sketch filter to the page once, and wire every [data-sketch-play="figure id"] button. */
export function wirePlayButtons(root = document) {
  if (!document.getElementById("sk-sketch")) document.body.insertAdjacentHTML("beforeend", SKETCH_DEFS);
  root.querySelectorAll("[data-sketch-play]").forEach((b) =>
    b.addEventListener("click", () => play(document.getElementById(b.dataset.sketchPlay), b)));
}
