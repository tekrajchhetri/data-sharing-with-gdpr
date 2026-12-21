import { box, arrow, lane, handoff, resetTilt, settle, wirePlayButtons } from "../assets/sketch.js";

// ----------------------------------------------------------------------------
// Purposes: what each type of request needs (the necessity matrix)
// ----------------------------------------------------------------------------
const FIELDS = [
  { id: "email",         label: "E-mail address", el: "f_email" },
  { id: "phone",         label: "Telephone",      el: "f_phone" },
  { id: "date_of_birth", label: "Date of birth",  el: "f_dob" },
  { id: "country",       label: "Country",        el: "f_country" },
];
const PURPOSES = {
  technical:        { label: "Technical fault",   purpose: "Diagnose a reported fault and reply by e-mail",
                      fields: ["email", "country"], text: [] },
  delivery:         { label: "Delivery",          purpose: "Ship or re-ship goods and reply by e-mail",
                      fields: ["email", "country"], text: ["private_person", "private_address"] },
  billing:          { label: "Billing or refund", purpose: "Correct a charge or pay a refund and reply by e-mail",
                      fields: ["email", "country"], text: ["private_person", "account_number"] },
  account_recovery: { label: "Account recovery",  purpose: "Verify identity, unlock the account and reply by e-mail",
                      fields: ["email", "country", "date_of_birth"], text: ["private_person", "private_date", "account_number"] },
};
const CATEGORY = {
  private_person: "name", private_address: "postal address", account_number: "account number", private_date: "date",
  private_email: "e-mail address", private_phone: "telephone number", private_url: "web address", secret: "password or key",
};

const EXAMPLES = {
  billing: { type: "billing", email: "maria.keller@example.org", phone: "+43 660 555 0142", dob: "1984-07-22", country: "AT",
    message: "Hello, I am Maria Keller and I was charged twice for my March invoice. Please refund to IBAN AT61 1904 3002 3457 3201. You can reach me at maria.keller@example.org or +43 660 555 0142." },
  delivery: { type: "delivery", email: "j.okafor@example.com", phone: "+353 85 555 0199", dob: "1991-11-03", country: "IE",
    message: "The replacement router never arrived. Please ship it to 14 Harbour Road, Galway H91 X2Y4. Thanks, James Okafor" },
  technical: { type: "technical", email: "sita.gurung@example.org", phone: "+977 9812 555 019", dob: "1996-02-14", country: "NP",
    message: "My name is Sita Gurung. The mobile app crashes every time I open the billing tab since the last update. Callback number +977 9812 555 019." },
  account_recovery: { type: "account_recovery", email: "lan.nguyen@example.com", phone: "+33 6 55 50 12 34", dob: "1988-04-12", country: "FR",
    message: "This is Nguyen Thi Lan, date of birth 12/04/1988. I cannot pass identity verification and my account 00482-771-93 is locked." },
  secret: { type: "technical", email: "dev@example.net", phone: "+49 151 5550 1234", dob: "1989-05-30", country: "DE",
    message: "I pasted my API token sk-live-7Qm2Zx9LpA4tVb81KdE0 into the chat widget by mistake. Please rotate it. Requests to the usage endpoint also return 500 since yesterday." },
};
// Why a field or an identifier type is, or is not, necessary for a purpose.
const FIELD_WHY = {
  email:         { keep: "It is the channel for the reply." },
  country:       { keep: "Needed to route the request to the regional team." },
  phone:         { drop: "Replies are sent by e-mail, so a telephone number is not needed." },
  date_of_birth: { keep: "Used as a factor to verify identity before the account is unlocked.",
                   drop: "The request can be handled without knowing the customer's date of birth." },
};
const KEEP_WHY = {
  delivery:         { private_person: "A parcel needs a named recipient.", private_address: "A parcel needs a destination." },
  billing:          { private_person: "A refund is paid to a named account holder.", account_number: "A refund cannot be paid without the account." },
  account_recovery: { private_person: "Identity is verified against the account holder's name.", private_date: "A date of birth is a verification factor.",
                      account_number: "It identifies the account to unlock." },
};
const DROP_WHY = {
  private_person:  "The request can be handled without knowing who wrote it. The reply goes to the e-mail address.",
  private_address: "A postal address is not needed for this purpose. A change of address is a separate request.",
  account_number:  "No account needs to be identified for this purpose.",
  private_date:    "A personal date is not needed for this purpose.",
  private_email:   "The reply address is already collected in the form field.",
  private_phone:   "Replies are sent by e-mail.",
  private_url:     "A personal web address is not needed for this purpose.",
  secret:          "Never necessary. Support staff should not hold a customer's password or key.",
};

// Output of the same model for the billing example, computed beforehand, so the page shows a result before the model is loaded.
const PRECOMPUTED_BILLING = [
  { entity_group: "private_person", score: 0.9999997, word: " Maria Keller" },
  { entity_group: "account_number", score: 0.9936964, word: " IBAN AT61 1904 3002 3457 3201" },
  { entity_group: "private_email",  score: 0.9999937, word: " maria.keller@example.org" },
  { entity_group: "private_phone",  score: 0.9999939, word: " +43 660 555 0142" },
];

// ----------------------------------------------------------------------------
// Pure logic
// ----------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const typeName = (label) => CATEGORY[label] || label;

/** The browser pipeline returns entity text without character offsets: find each one in order. */
function locateSpans(text, entities) {
  const spans = [];
  let cursor = 0;
  for (const e of entities) {
    const word = (e.word || "").trim();
    if (!word) continue;
    const at = text.indexOf(word, cursor);
    if (at < 0) continue;
    const score = typeof e.score === "number" ? e.score : null;
    const last = spans[spans.length - 1];
    if (last && last.label === e.entity_group && /^\s*$/.test(text.slice(last.end, at))) {
      last.end = at + word.length;                       // join fragments of one span
      if (score != null) last.score = last.score == null ? score : Math.min(last.score, score);
    } else {
      spans.push({ label: e.entity_group, start: at, end: at + word.length, score });
    }
    cursor = at + word.length;
  }
  return spans.map((s) => ({ ...s, text: text.slice(s.start, s.end) }));
}

/** Apply the purpose to the submission: decide every field and every identifier, with the reason. */
function minimise(submission, rawSpans) {
  const rule = PURPOSES[submission.type];
  const fieldRows = FIELDS.map((f) => {
    const keep = rule.fields.includes(f.id);
    return { label: f.label, value: submission[f.id].trim(), keep, why: FIELD_WHY[f.id][keep ? "keep" : "drop"] };
  }).filter((r) => r.value);
  const spans = rawSpans.map((s) => {
    const keep = rule.text.includes(s.label);
    return { ...s, keep, why: keep ? KEEP_WHY[submission.type][s.label] : DROP_WHY[s.label] || "Not needed for this purpose." };
  });
  const storedFields = [{ label: "Type of request", value: rule.label }, ...fieldRows.filter((r) => r.keep)];
  const dropped = [
    ...fieldRows.filter((r) => !r.keep).map((r) => ({ source: "Form field", item: r.label, value: r.value })),
    ...spans.filter((s) => !s.keep).map((s) => ({ source: "Message", item: typeName(s.label), value: s.text })),
  ];
  return { rule, message: submission.message, fieldRows, spans, storedFields, dropped, kept: spans.filter((s) => s.keep).length };
}

/** Message as HTML, with each span drawn by `draw(span)`. */
function markup(message, spans, draw) {
  let html = "", cursor = 0;
  for (const s of spans) {
    html += esc(message.slice(cursor, s.start)) + draw(s);
    cursor = s.end;
  }
  return html + esc(message.slice(cursor));
}
const drawStored = (s) => (s.keep ? esc(s.text) : `<span class="ph">${esc(s.label)}</span>`);
const drawType = (s) => `<mark class="hl c-${esc(s.label)}">${esc(s.text)}</mark><span class="dm-tag t-${esc(s.label)}">${esc(typeName(s.label))}</span>`;
const drawDecision = (s) => (s.keep
  ? `<mark class="hl c-${esc(s.label)}">${esc(s.text)}</mark><span class="dm-tag t-${esc(s.label)}">${esc(typeName(s.label))} · kept</span>`
  : `<span class="dropped">${esc(s.text)}</span><span class="dm-tag t-drop">${esc(typeName(s.label))} · not collected</span>`);
const confidence = (score) => (score == null ? "" : score >= 0.9995 ? "&gt; 99.9%" : `${(score * 100).toFixed(1)}%`);
const decision = (keep) => (keep ? `<span class="dec keep">Collect</span>` : `<span class="dec drop">Do not collect</span>`);

// ----------------------------------------------------------------------------
// Rendering
// ----------------------------------------------------------------------------
function readForm() {
  return {
    type: document.querySelector('input[name="ticket_type"]:checked').value,
    email: $("f_email").value, phone: $("f_phone").value, date_of_birth: $("f_dob").value, country: $("f_country").value,
    message: $("f_message").value,
  };
}
function showOffice() {
  const rule = PURPOSES[readForm().type];
  $("o_purpose").textContent = rule.purpose;
  $("o_fields").textContent = ["type of request", ...FIELDS.filter((f) => rule.fields.includes(f.id)).map((f) => f.label.toLowerCase()), "message"].join(", ");
  $("o_text").textContent = rule.text.length ? rule.text.map((c) => CATEGORY[c]).join(", ") : "no identifiers";
}
function renderRegister(result, live) {
  $("r_fields").innerHTML = result.storedFields.map((f) => `<tr><th scope="row">${esc(f.label)}</th><td>${esc(f.value)}</td></tr>`).join("");
  $("r_message").innerHTML = markup(result.message, result.spans, drawStored) || "&nbsp;";
  $("r_dropped").innerHTML = result.dropped.length
    ? result.dropped.map((d) => `<tr><td>${esc(d.source)}</td><td>${esc(d.item)}</td><td class="v"><span class="dropped">${esc(d.value)}</span></td></tr>`).join("")
    : `<tr><td class="none" colspan="3">Nothing was withheld: every item submitted is necessary for this purpose.</td></tr>`;
  $("tally").innerHTML =
    `<div><b>${result.storedFields.length - 1 + result.kept}</b><span>items stored</span></div>` +
    `<div><b>${result.dropped.length}</b><span>items not collected</span></div>` +
    `<div><b>${result.spans.length}</b><span>identifiers found in message</span></div>`;
  $("stamp").textContent = live ? "Filtered in this browser" : "Example result";
  $("stamp").classList.toggle("live", live);
}
function renderWalkthrough(result) {
  const { rule, spans, fieldRows } = result;
  const chip = (text, on) => `<span class="chip${on ? "" : " no"}">${esc(text)}</span>`;
  // 1. purpose
  $("w1").innerHTML =
    `<div class="cap">Purpose for “${esc(rule.label)}”</div><p style="margin-bottom:12px"><strong>${esc(rule.purpose)}.</strong></p>` +
    `<div class="chips"><span class="k">Form fields</span>${FIELDS.map((f) => chip(f.label, rule.fields.includes(f.id))).join("")}</div>` +
    `<div class="chips"><span class="k">Identifiers in the message</span>${Object.keys(CATEGORY).map((c) => chip(CATEGORY[c], rule.text.includes(c))).join("")}</div>` +
    `<p class="caveat">Struck through: not necessary for this purpose.</p>`;
  // 2. fields
  $("w2").innerHTML = fieldRows.map((r) =>
    `<tr><td>${esc(r.label)}</td><td class="v">${r.keep ? esc(r.value) : `<span class="dropped">${esc(r.value)}</span>`}</td><td>${decision(r.keep)}</td><td class="why">${esc(r.why)}</td></tr>`).join("");
  // 3. model reading
  $("w3").innerHTML = spans.length ? markup(result.message, spans, drawType)
    : `${esc(result.message)}\n<span class="dm-tag t-drop">no identifiers found</span>`;
  // 4. decisions
  $("w4").innerHTML = spans.length
    ? spans.map((s) => `<tr><td class="v"><mark class="hl c-${esc(s.label)}">${esc(s.text)}</mark></td><td>${esc(typeName(s.label))}</td><td class="num">${confidence(s.score)}</td><td>${decision(s.keep)}</td><td class="why">${esc(s.why)}</td></tr>`).join("")
    : `<tr><td colspan="5" class="why">The model found no identifiers in this message, so the text is stored as typed.</td></tr>`;
  // 5. stored
  $("w5a").innerHTML = markup(result.message, spans, drawDecision) || "&nbsp;";
  $("w5b").innerHTML = markup(result.message, spans, drawStored) || "&nbsp;";
  const droppedFields = fieldRows.filter((r) => !r.keep).length, droppedSpans = spans.length - result.kept;
  $("w5c").textContent =
    `Collection record: ${fieldRows.length - droppedFields} of ${fieldRows.length} form fields stored; ${result.kept} of ${spans.length} identifiers in the message stored; ` +
    `${droppedFields + droppedSpans} items not collected. The stored record is still personal data. Minimization reduces how much is held; it does not anonymize.`;
}
// Figure: the intake filter as a flow, drawn with the values of this submission.
const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const lines = (rows, fmt, empty) => (rows.length ? rows.map(fmt).join("\n") : empty);
function renderFigure(result) {
  const { rule, spans, fieldRows, storedFields, message } = result;
  const kept = fieldRows.filter((r) => r.keep), dropped = fieldRows.filter((r) => !r.keep);
  const keptSpans = spans.filter((s) => s.keep), droppedSpans = spans.filter((s) => !s.keep);
  const nf = fieldRows.length || 1, ns = spans.length || 1;
  const field = (r) => `${r.label}: ${r.value}`;
  const ident = (s) => `${typeName(s.label)}: ${s.text}`;
  const placeholders = markup(message, spans, (s) => (s.keep ? s.text : `[${s.label}]`)).replace(/<[^>]+>/g, "");
  const stored = new DOMParser().parseFromString(placeholders, "text/html").documentElement.textContent;
  resetTilt(0);
  let html = lane("Form fields", false,
    box({ kind: "data", wide: true, title: "Form fields", note: "as submitted", value: lines(fieldRows, field, "none"), pool: "text", meta: `${fieldRows.length} fields`, pct: 100 }) +
    arrow({ algo: "Necessity test", how: `purpose: ${rule.label}`, label: "needed for the purpose?" }) +
    box({ kind: "out", wide: true, title: "Kept fields", note: "collected", value: lines(kept, field, "none"), pool: "text", meta: `${kept.length} of ${fieldRows.length} fields`, pct: (kept.length / nf) * 100 }) +
    arrow({ label: "not needed", discard: true }) +
    box({ kind: "drop", title: "Not collected", note: "discarded", value: lines(dropped, (r) => r.label, "nothing"), pool: "text", meta: `${dropped.length} fields`, pct: (dropped.length / nf) * 100 }));
  html += lane("Free-text message", true,
    box({ kind: "data", wide: true, title: "Message", note: "as typed", value: clip(message, 240) || "(empty)", pool: "text", meta: `${message.length} characters` }) +
    arrow({ algo: "Privacy Filter", how: "openai/privacy-filter", label: "mark identifiers" }) +
    box({ kind: "cipher", wide: true, title: "Identifiers found", note: "by type", value: lines(spans, ident, "none"), pool: "text", meta: `${spans.length} identifiers`, pct: 100 }) +
    arrow({ algo: "Purpose rule", how: `needed: ${rule.text.length ? rule.text.map((c) => CATEGORY[c]).join(", ") : "none"}`, label: "keep or replace" }) +
    box({ kind: "out", wide: true, title: "Stored message", note: "minimized", value: clip(stored, 240) || "(empty)", pool: "text", meta: `${keptSpans.length} of ${spans.length} identifiers kept`, pct: (keptSpans.length / ns) * 100 }) +
    arrow({ label: "replaced", discard: true }) +
    box({ kind: "drop", title: "Not collected", note: "discarded", value: lines(droppedSpans, (s) => s.text, "nothing"), pool: "text", meta: `${droppedSpans.length} identifiers`, pct: (droppedSpans.length / ns) * 100 }));
  html += handoff("written to the store");
  const total = fieldRows.length + spans.length || 1, storedCount = storedFields.length - 1 + keptSpans.length;
  html += lane("After intake", false,
    box({ kind: "out", wide: true, title: "Register entry", note: "stored", value: lines(storedFields, (f) => `${f.label}: ${f.value}`, "") + `\nMessage: ${keptSpans.length} identifier${keptSpans.length === 1 ? "" : "s"} kept`, pool: "text", meta: `${storedCount} of ${total} items`, pct: (storedCount / total) * 100 }) +
    arrow({ label: "discarded after intake", discard: true }) +
    box({ kind: "drop", wide: true, title: "Submission as typed", note: "held in memory only", value: `${dropped.length + droppedSpans.length} items not collected`, pool: "text", meta: "no copy is kept" }));
  $("fig-intake-body").innerHTML = html;
  settle($("fig-intake"));
}
function render(result, live) { renderRegister(result, live); renderWalkthrough(result); renderFigure(result); }
wirePlayButtons();
function fill(key) {
  const ex = EXAMPLES[key];
  document.querySelector(`input[name="ticket_type"][value="${ex.type}"]`).checked = true;
  $("f_email").value = ex.email; $("f_phone").value = ex.phone; $("f_dob").value = ex.dob; $("f_country").value = ex.country;
  $("f_message").value = ex.message;
  showOffice();
}

// ----------------------------------------------------------------------------
// Model (loaded on first submit)
// ----------------------------------------------------------------------------
const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
let classifier = null, device = null;

function setProgress(text, fraction, isError = false) {
  $("progress").textContent = text;
  $("progress").classList.toggle("error", isError);
  $("bar").style.display = fraction == null ? "none" : "block";
  if (fraction != null) $("bar").firstElementChild.style.width = `${Math.round(fraction * 100)}%`;
}
async function hasWebGPU() {
  try { return !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { return false; }
}
async function loadModel() {
  if (classifier) return classifier;
  const { pipeline } = await import(TRANSFORMERS);
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status !== "progress" || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let loaded = 0, total = 0;
    for (const [l, t] of files.values()) { loaded += l; total += t; }
    setProgress(`Loading model: ${(loaded / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB`, loaded / total);
  };
  const order = (await hasWebGPU()) ? ["webgpu", "wasm"] : ["wasm"];
  let lastError;
  for (const d of order) {
    try {
      setProgress(`Preparing the model (${d === "webgpu" ? "WebGPU" : "WebAssembly"})…`, 0);
      classifier = await pipeline("token-classification", "openai/privacy-filter", { device: d, dtype: "q4", progress_callback });
      device = d;
      $("engineState").textContent = d === "webgpu" ? "Loaded. Running on WebGPU in this browser." : "Loaded. Running on WebAssembly (WebGPU not available).";
      return classifier;
    } catch (err) { lastError = err; console.warn(`Could not start on ${d}`, err); }
  }
  throw lastError;
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("run");
  button.disabled = true;
  try {
    const submission = readForm();
    const clf = await loadModel();
    setProgress("Reading the message…", null);
    const started = performance.now();
    const entities = submission.message.trim() ? await clf(submission.message, { aggregation_strategy: "simple" }) : [];
    const spans = locateSpans(submission.message, entities);
    render(minimise(submission, spans), true);
    setProgress(`Done in ${((performance.now() - started) / 1000).toFixed(1)} s on ${device === "webgpu" ? "WebGPU" : "WebAssembly"}. The steps below explain each decision.`, null);
  } catch (err) {
    console.error(err);
    setProgress(`The model could not be loaded or run (${err && err.message ? err.message : err}). Open this page in a recent Chrome or Edge, over http://localhost or https, with an internet connection for the first download.`, null, true);
  } finally {
    button.disabled = false;
  }
});
document.querySelectorAll('input[name="ticket_type"]').forEach((r) => r.addEventListener("change", showOffice));
$("example").addEventListener("change", (e) => { fill(e.target.value); setProgress("Example loaded. Submit it to the intake filter.", null); });

// Opening state: the billing example with its precomputed result.
showOffice();
{
  const submission = readForm();
  render(minimise(submission, locateSpans(submission.message, PRECOMPUTED_BILLING)), false);
}
hasWebGPU().then((ok) => { if (!classifier) $("engineState").textContent = ok ? "Not loaded yet. WebGPU is available in this browser." : "Not loaded yet. WebGPU is not available here; WebAssembly will be used."; });
