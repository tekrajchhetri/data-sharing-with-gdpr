// Site-wide search. The build writes search-index.json: one record per section of every page
// ({u: url, t: page title, h: section heading, k: kind, x: text}). It is fetched the first time
// the search opens; matching runs in the browser, so nothing typed is sent anywhere.
(() => {
  const button = document.querySelector("[data-search-open]");
  if (!button) return;
  const base = new URL("../", document.currentScript.src);          // assets/ sits at the site root
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  button.hidden = false;
  button.querySelector("kbd").textContent = isMac ? "⌘K" : "Ctrl K";

  const SUGGEST = ["data minimization", "consent", "Article 6", "encryption", "right to erasure", "interoperability"];
  // Lower case, no accents, and British -ise/-isation spelled -ize/-ization (the site uses both), applied to text and query alike.
  // Each replacement keeps the length, so highlight offsets still line up.
  const fold = (s) => s.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/(?<=\p{L}{3})is(?=(?:ations?|e[sd]?|ing)\b)/gu, "iz");
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let index = null, loading = null, results = [], active = 0;

  const dialog = document.createElement("dialog");
  dialog.className = "search-dialog";
  dialog.setAttribute("aria-label", "Search the site");
  dialog.innerHTML =
    `<form method="dialog" class="search-form" role="search">` +
      `<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.25" stroke="currentColor" stroke-width="1.3"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>` +
      `<input type="search" placeholder="Search chapters, guides, demos and notebooks" aria-label="Search" autocomplete="off" spellcheck="false" ` +
      `role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list">` +
      `<button type="submit" class="search-close" aria-label="Close search">Esc</button>` +
    `</form>` +
    `<p class="search-meta" aria-live="polite"></p>` +
    `<ul class="search-results" id="search-results" role="listbox" aria-label="Results"></ul>`;
  document.body.append(dialog);
  const input = dialog.querySelector("input"), list = dialog.querySelector(".search-results"), meta = dialog.querySelector(".search-meta");

  async function load() {
    if (index) return index;
    loading ??= fetch(new URL("search-index.json", base)).then((r) => r.json()).then((records) => {
      index = records.map((r) => ({ ...r, ft: fold(r.t), fh: fold(r.h), fx: fold(r.x), fk: fold(r.k) }));
      return index;
    });
    return loading;
  }

  // Every term must appear (a word starting with it); titles and headings count more than body text.
  function search(query) {
    const terms = fold(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!terms.length) return [];
    const res = terms.map((t) => new RegExp(`(^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u"));
    const phrase = fold(query).trim();
    const scored = [];
    for (const r of index) {
      let score = 0, all = true;
      for (const re of res) {
        const s = (re.test(r.ft) ? 8 : 0) + (re.test(r.fh) ? 5 : 0) + (re.test(r.fk) ? 2 : 0) + (re.test(r.fx) ? 1 : 0);
        if (!s) { all = false; break; }
        score += s;
      }
      if (!all) continue;
      if (phrase.length > 3 && (r.fh.includes(phrase) || r.ft.includes(phrase))) score += 10;
      else if (phrase.length > 3 && r.fx.includes(phrase)) score += 4;
      if (!r.h) score += 1;                                          // the page itself before its sections
      scored.push({ r, score });
    }
    scored.sort((a, b) => b.score - a.score);
    // At most three sections per page, so one long guide does not fill the list.
    const perPage = new Map(), out = [];
    for (const s of scored) {
      const page = s.r.u.split("#")[0], n = perPage.get(page) || 0;
      if (n >= 3) continue;
      perPage.set(page, n + 1);
      out.push(s.r);
      if (out.length >= 24) break;
    }
    return { hits: out, terms, total: scored.length };
  }

  /** Highlight the terms in a piece of text (matching is done on the folded copy, so offsets line up for Latin text). */
  function mark(text, terms) {
    const f = fold(text);
    if (f.length !== text.length) return esc(text);
    const spans = [];
    for (const t of terms) {
      const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gu");
      for (const m of f.matchAll(re)) spans.push([m.index + m[1].length, m.index + m[1].length + m[2].length]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    let html = "", at = 0;
    for (const [s, e] of spans) { if (s < at) continue; html += esc(text.slice(at, s)) + `<mark>${esc(text.slice(s, e))}</mark>`; at = e; }
    return html + esc(text.slice(at));
  }
  function snippet(r, terms) {
    const f = r.fx;
    let at = Math.min(...terms.map((t) => { const i = f.indexOf(t); return i < 0 ? Infinity : i; }));
    if (!isFinite(at)) at = 0;
    const start = Math.max(0, at - 60), end = Math.min(r.x.length, start + 190);
    return (start > 0 ? "…" : "") + mark(r.x.slice(start, end), terms) + (end < r.x.length ? "…" : "");
  }

  function render() {
    const q = input.value.trim();
    if (!q) {
      results = [];
      meta.textContent = "";
      list.innerHTML = `<li class="search-hint" role="presentation"><span>Try</span>${SUGGEST.map((s) => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</li>`;
      return;
    }
    const { hits, terms, total } = search(q);
    results = hits;
    active = 0;
    meta.textContent = total ? `${total} section${total === 1 ? "" : "s"} match` : "";
    list.innerHTML = hits.length ? hits.map((r, i) =>
      `<li role="option" id="search-opt-${i}" aria-selected="${i === 0}"><a href="${esc(new URL(r.u, base).href)}">` +
      `<span class="search-kind">${esc(r.k || "Page")}</span>` +
      `<span class="search-title">${mark(r.t, terms)}${r.h ? `<span class="search-sep"> › </span>${mark(r.h, terms)}` : ""}</span>` +
      `<span class="search-snippet">${snippet(r, terms)}</span></a></li>`).join("")
      : `<li class="search-empty" role="presentation">No results for “${esc(q)}”. Try a shorter or different word.</li>`;
    select(0);
  }
  function select(i) {
    if (!results.length) { input.removeAttribute("aria-activedescendant"); return; }
    active = (i + results.length) % results.length;
    list.querySelectorAll("[role=option]").forEach((li, n) => li.setAttribute("aria-selected", String(n === active)));
    input.setAttribute("aria-activedescendant", `search-opt-${active}`);
    list.querySelector(`#search-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }

  async function open() {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    render();
    if (!index) {
      meta.textContent = "Loading the index…";
      try { await load(); meta.textContent = ""; render(); }
      catch { meta.textContent = "The search index could not be loaded."; }
    }
  }

  button.addEventListener("click", open);
  input.addEventListener("input", () => { if (index) render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); select(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); select(active - 1); }
    else if (e.key === "Enter" && results[active]) { e.preventDefault(); list.querySelector(`#search-opt-${active} a`).click(); }
  });
  list.addEventListener("click", (e) => {
    const s = e.target.closest("[data-q]");
    if (s) { input.value = s.dataset.q; render(); input.focus(); return; }
    if (e.target.closest("a")) dialog.close();                      // same-page anchors: close so the section is visible
  });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });  // click on the backdrop
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); open(); }
  });
})();
