// Runs a notebook page (built by build.py, type "notebook") in the browser with Pyodide.
// All cells share one Python namespace, like a Jupyter kernel. Output appears under each cell:
// printed text, warnings, the value of the last expression (tables as HTML), and matplotlib figures.

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const root = document.querySelector(".nb");
const config = JSON.parse(root.dataset.config);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------------------------------------------------------------------------
// Editor: a textarea over a highlighted copy of the same text
// ---------------------------------------------------------------------------
const KEYWORDS = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(" "));
const BUILTINS = new Set("print len range dict list set tuple str int float bool type isinstance enumerate zip sorted sum min max abs open super map filter any all round repr getattr hasattr".split(" "));
const TOKEN = /(#[^\n]*)|([rbfu]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))|(@[\w.]+)|\b(\d[\d_]*\.?\d*(?:e[+-]?\d+)?)\b|\b([A-Za-z_]\w*)\b/gi;
function highlight(code) {
  let html = "", at = 0;
  for (const m of code.matchAll(TOKEN)) {
    html += esc(code.slice(at, m.index));
    const [t, comment, string, deco, num, word] = m;
    if (comment) html += `<span class="t-c">${esc(t)}</span>`;
    else if (string) html += `<span class="t-s">${esc(t)}</span>`;
    else if (deco) html += `<span class="t-d">${esc(t)}</span>`;
    else if (num) html += `<span class="t-n">${esc(t)}</span>`;
    else if (KEYWORDS.has(word)) html += `<span class="t-k">${esc(t)}</span>`;
    else if (BUILTINS.has(word)) html += `<span class="t-b">${esc(t)}</span>`;
    else html += esc(t);
    at = m.index + t.length;
  }
  return html + esc(code.slice(at)) + "\n";
}
const cells = [...root.querySelectorAll(".nb-cell")];
for (const cell of cells) {
  const ta = cell.querySelector(".nb-code"), hl = cell.querySelector(".nb-hl");
  const sync = () => { hl.innerHTML = highlight(ta.value); ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight}px`; };
  ta.addEventListener("input", sync);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); runCell(cell); }
    else if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); document.execCommand("insertText", false, "    "); }
  });
  cell.querySelector(".nb-run").addEventListener("click", () => runCell(cell));
  sync();
}
root.classList.add("nb-ready");
window.addEventListener("resize", () => cells.forEach((c) => { const ta = c.querySelector(".nb-code"); ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight}px`; }));

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------
const SETUP = `
import io, base64, warnings
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
plt.show = lambda *args, **kwargs: None
# Pyodide ships a newer matplotlib than the notebooks were written for; its deprecation notices are not about the reader's code.
warnings.filterwarnings("ignore", category=matplotlib.MatplotlibDeprecationWarning)
from pyodide.code import eval_code_async

def _nb_figures():
    out = []
    for n in plt.get_fignums():
        buf = io.BytesIO()
        plt.figure(n).savefig(buf, format="png", bbox_inches="tight", dpi=80)
        out.append(base64.b64encode(buf.getvalue()).decode())
    plt.close("all")
    return out

def _nb_value(v):
    if v is None:
        return None
    html = getattr(v, "_repr_html_", None)
    if callable(html):
        try:
            h = html()
            if h:
                return ["html", h]
        except Exception:
            pass
    return ["text", repr(v)]

async def _nb_run(src):
    try:
        value = await eval_code_async(src, globals())
        return [_nb_value(value), _nb_figures()]
    except BaseException:
        _nb_figures()
        raise
`;

let py = null, starting = null, count = 0, busy = false, sink = null;
const status = (msg, isError = false) => { $("nbStatus").textContent = msg; $("nbStatus").classList.toggle("nb-bad", isError); };
const state = (msg) => { $("nbState").textContent = msg; };

async function start() {
  if (py) return py;
  if (starting) return starting;
  starting = (async () => {
    const t = performance.now();
    status("Starting Python in this browser. The first time, this downloads about 15–30 MB…");
    state("Starting…");
    const { loadPyodide } = await import(`${PYODIDE}pyodide.mjs`);
    const p = await loadPyodide({ indexURL: PYODIDE });
    p.setStdout({ batched: (s) => sink?.("out", s) });
    p.setStderr({ batched: (s) => sink?.("err", s) });
    const note = (m) => status(m.replace(/^Loading /, "Loading packages: "));
    await p.loadPackage(["micropip", "matplotlib", ...config.packages], { messageCallback: note, errorCallback: note });
    if (config.pip.length) {
      status(`Installing ${config.pip.join(", ")} from PyPI…`);
      await p.pyimport("micropip").install(config.pip);
    }
    for (const f of config.files) {
      const bytes = new Uint8Array(await (await fetch(f.split("/").map(encodeURIComponent).join("/"))).arrayBuffer());
      p.FS.writeFile(decodeURIComponent(f.split("/").pop()), bytes);
    }
    await p.runPythonAsync(SETUP);
    py = p;
    const v = p.runPython("import sys; sys.version.split()[0]");
    state(`Python ${v} ready, started in ${((performance.now() - t) / 1000).toFixed(1)} s.`);
    $("nbRestart").disabled = false;
    return p;
  })();
  try { return await starting; }
  catch (err) { starting = null; state("Could not start."); throw err; }
}

/** Keep the part of a Python traceback that is about the user's code. */
function tidyTraceback(message) {
  const lines = String(message).split("\n");
  const first = lines.findIndex((l) => l.includes('File "<exec>"'));
  return (first > 0 ? ["Traceback (most recent call last):", ...lines.slice(first)] : lines).join("\n").trim();
}

async function runCell(cell) {
  if (busy) return false;
  busy = true;
  const out = cell.querySelector(".nb-out"), prompt = cell.querySelector(".nb-prompt");
  const code = cell.querySelector(".nb-code").value;
  cell.classList.add("nb-running");
  prompt.textContent = "In [*]";
  let ok = true;
  try {
    const p = await start();
    out.classList.remove("nb-saved");
    out.innerHTML = "";
    let stream = null;
    sink = (kind, s) => {
      if (!stream || stream.dataset.kind !== kind) {
        stream = document.createElement("pre");
        stream.className = `nb-stream${kind === "err" ? " nb-stderr" : ""}`;
        stream.dataset.kind = kind;
        out.append(stream);
      }
      stream.textContent += s + "\n";
    };
    status("Running…");
    await p.loadPackagesFromImports(code, { messageCallback: (m) => status(m), errorCallback: () => {} });
    const t = performance.now();
    const result = await p.globals.get("_nb_run")(code);
    const [value, figures] = result.toJs();
    result.destroy();
    for (const png of figures) {
      const img = document.createElement("img");
      img.className = "nb-img"; img.alt = "Figure produced by this cell"; img.src = `data:image/png;base64,${png}`;
      out.append(img);
    }
    if (value) {
      const [kind, body] = value;
      const el = document.createElement(kind === "html" ? "div" : "pre");
      el.className = kind === "html" ? "nb-html" : "nb-text";
      if (kind === "html") el.innerHTML = body; else el.textContent = body;
      out.append(el);
    }
    prompt.textContent = `In [${++count}]`;
    status(`Cell ran in ${((performance.now() - t) / 1000).toFixed(1)} s.`);
  } catch (err) {
    ok = false;
    const pre = document.createElement("pre");
    pre.className = "nb-error";
    pre.textContent = py ? tidyTraceback(err.message) : `Python could not start: ${err.message}`;
    out.append(pre);
    prompt.textContent = py ? `In [${++count}]` : "In [ ]";
    status(py ? "The cell raised an error. See the message under it." : "Python could not start. Check the connection and reload the page.", true);
  } finally {
    sink = null;
    cell.classList.remove("nb-running");
    busy = false;
  }
  return ok;
}

$("nbRunAll").addEventListener("click", async () => {
  $("nbRunAll").disabled = true;
  for (const [i, cell] of cells.entries()) {
    cell.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (!(await runCell(cell))) { status(`Stopped at cell ${i + 1}, which raised an error.`, true); break; }
    if (i === cells.length - 1) status(`All ${cells.length} cells ran.`);
  }
  $("nbRunAll").disabled = false;
});
$("nbRestart").addEventListener("click", async () => {
  if (busy) return;
  py = null; starting = null; count = 0;
  cells.forEach((c) => { c.querySelector(".nb-prompt").textContent = "In [ ]"; });
  $("nbRestart").disabled = true;
  try { await start(); status("Python restarted with an empty namespace. Outputs below are from the previous session."); }
  catch (err) { status(`Python could not start: ${err.message}`, true); }
});
