// Chapter 2 map of the GDPR principles: draws the curved connectors between the root, each principle and
// what it requires, and highlights one branch on hover or focus. The map is readable without this script.
const map = document.getElementById("pmMap");
const wires = document.getElementById("pmWires");
const rootNode = document.getElementById("pmRoot");
const rows = [...map.querySelectorAll(".pm-row")];
const NS = "http://www.w3.org/2000/svg";

function curve(x1, y1, x2, y2) {
  const dx = Math.max(24, (x2 - x1) * 0.55);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}
function draw() {
  wires.replaceChildren();
  if (getComputedStyle(wires).display === "none") return;
  const box = map.getBoundingClientRect();
  const at = (el) => { const r = el.getBoundingClientRect(); return { l: r.left - box.left, r: r.right - box.left, y: r.top - box.top + r.height / 2 }; };
  const root = at(rootNode);
  for (const row of rows) {
    const node = at(row.querySelector(".pm-node"));
    const add = (d, cls) => {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      p.setAttribute("class", cls);
      p.dataset.branch = row.dataset.branch;
      wires.append(p);
    };
    add(curve(root.r, root.y, node.l, node.y), "trunk");
    for (const leaf of row.querySelectorAll(".pm-leaf")) {
      const l = at(leaf);
      add(curve(node.r, node.y, l.l, l.y), "twig");
    }
  }
}
function focus(row) {
  map.classList.toggle("pm-focus", !!row);
  rows.forEach((r) => r.classList.toggle("pm-on", r === row));
  wires.querySelectorAll("path").forEach((p) => p.classList.toggle("pm-on", !!row && p.dataset.branch === row.dataset.branch));
}
// Rows use display: contents, so listen on their visible boxes.
for (const row of rows) {
  for (const el of row.querySelectorAll(".pm-node, .pm-leaf")) {
    el.addEventListener("pointerenter", () => focus(row));
    el.addEventListener("pointerleave", () => focus(null));
  }
  row.querySelector(".pm-node").addEventListener("focus", () => focus(row));
  row.querySelector(".pm-node").addEventListener("blur", () => focus(null));
}
new ResizeObserver(draw).observe(map);
document.fonts?.ready.then(draw);
draw();
