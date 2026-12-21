// Chapter 6 hybrid encryption demo: a browser port of ch6/hybrid_encryption/hybrid_encryption_system.py
// on the Web Crypto API. Same algorithms and the same byte layout as the Python code:
//   ciphertext_1     = RSA-OAEP-2048(session key) ‖ IV (12) ‖ AES-256-GCM(layer keys as JSON) ‖ tag (16)
//   ciphertext_{k+1} = IV_k (16) ‖ AES-256-CBC(layer k key, IV_k, PKCS#7(input of layer k))
//   IV_k             = SHA-256(SHA-256(input) ‖ uint32be(k) ‖ first 8 bytes of layer k key)[0:16]
// The crypto functions are exported so they can be checked against the Python implementation.

import { box, arrow, lane, handoff, resetTilt, settle, wirePlayButtons } from "../assets/sketch.js";

const subtle = globalThis.crypto?.subtle;
const utf8 = new TextEncoder();
const text = new TextDecoder();

export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const sha256 = async (b) => new Uint8Array(await subtle.digest("SHA-256", b));
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** RSA key pair for key wrapping, and one random AES-256 key per layer. */
export async function generateKeys(numLayers) {
  const rsa = await subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    false, ["encrypt", "decrypt"]);
  const layerKeys = {};
  for (let i = 1; i <= numLayers; i++) layerKeys[`layer_${i}`] = random(32);
  return { publicKey: rsa.publicKey, privateKey: rsa.privateKey, layerKeys, numLayers };
}

/** The layer keys as Python's json.dumps writes them, with bytes as hex. */
export const layerKeysJson = (layerKeys) =>
  "{" + Object.entries(layerKeys).map(([k, v]) => `"${k}": "${toHex(v)}"`).join(", ") + "}";
const parseLayerKeys = (bytes) =>
  Object.fromEntries(Object.entries(JSON.parse(text.decode(bytes))).map(([k, v]) => [k, fromHex(v)]));

/** Stage 1: hybrid encryption. A fresh session key encrypts the data; RSA encrypts the session key. */
export async function hybridEncrypt(data, publicKey, session = random(32), iv = random(12)) {
  const key = await subtle.importKey("raw", session, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, data));
  const wrappedKey = new Uint8Array(await subtle.encrypt({ name: "RSA-OAEP" }, publicKey, session));
  const ciphertext = sealed.slice(0, -16), tag = sealed.slice(-16);
  return { wrappedKey, iv, ciphertext, tag, bytes: concat(wrappedKey, iv, ciphertext, tag) };
}
export async function hybridDecrypt(bytes, privateKey) {
  const k = privateKey.algorithm.modulusLength / 8;
  const session = new Uint8Array(await subtle.decrypt({ name: "RSA-OAEP" }, privateKey, bytes.slice(0, k)));
  const key = await subtle.importKey("raw", session, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(k, k + 12) }, key, bytes.slice(k + 12)));
  return { session, plain };
}

/** Stage 2: deterministic AES-256-CBC. The IV is derived from the input, so equal inputs give equal outputs. */
export async function deterministicIv(data, key, layerId) {
  return (await sha256(concat(await sha256(data), u32(layerId), key.slice(0, 8)))).slice(0, 16);
}
export async function deterministicEncrypt(data, key, layerId) {
  const iv = await deterministicIv(data, key, layerId);
  const k = await subtle.importKey("raw", key, "AES-CBC", false, ["encrypt"]);
  return concat(iv, new Uint8Array(await subtle.encrypt({ name: "AES-CBC", iv }, k, data)));
}
export async function deterministicDecrypt(bytes, key) {
  const k = await subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
  return new Uint8Array(await subtle.decrypt({ name: "AES-CBC", iv: bytes.slice(0, 16) }, k, bytes.slice(16)));
}
/** Apply layers 1..n; returns the output of every layer. Also how a search term is encrypted. */
export async function layered(data, layerKeys, numLayers) {
  const outputs = [];
  let current = data;
  for (let i = 1; i <= numLayers; i++) {
    current = await deterministicEncrypt(current, layerKeys[`layer_${i}`], i);
    outputs.push(current);
  }
  return outputs;
}

/** HybridEncryptionSystem.encrypt: wrap the layer keys, unwrap them, then apply the layers. */
export async function encrypt(data, keys) {
  const wrap = await hybridEncrypt(utf8.encode(layerKeysJson(keys.layerKeys)), keys.publicKey);
  const unwrapped = parseLayerKeys((await hybridDecrypt(wrap.bytes, keys.privateKey)).plain);
  const layers = await layered(data, unwrapped, keys.numLayers);
  return { wrap, layers, final: layers[layers.length - 1] };
}
/** HybridEncryptionSystem.decrypt: unwrap the layer keys with the private key, then remove the layers in reverse. */
export async function decrypt(ciphertext1, final, privateKey, numLayers) {
  const { session, plain } = await hybridDecrypt(ciphertext1, privateKey);
  const layerKeys = parseLayerKeys(plain);
  const steps = [];
  let current = final;
  for (let i = numLayers; i >= 1; i--) {
    current = await deterministicDecrypt(current, layerKeys[`layer_${i}`]);
    steps.push({ layer: i, out: current });
  }
  return { session, steps, plain: current };
}

// ----------------------------------------------------------------------------
// Page
// ----------------------------------------------------------------------------
if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const short = (bytes, head = 24) => {
    const h = toHex(bytes);
    return h.length <= head * 2 + 12 ? h : `${h.slice(0, head * 2)}…${h.slice(-8)}`;
  };
  const hexCell = (bytes, head) => `<span class="hex" title="${esc(toHex(bytes))}">${esc(short(bytes, head))}</span>`;
  const B = (n) => `${n.toLocaleString("en")} B`;
  const RECORDS = ["gdprbookuser1@example.com", "gdprbookuser2@example.com", "gdprbookuser3@example.com",
                   "gdprbookusersupport@example.com", "gdprbookuser1@example.com"];

  let keys = null, last = null, db = [];

  const setProgress = (msg, isError = false) => { $("progress").textContent = msg; $("progress").classList.toggle("error", isError); };

  async function ensureKeys(n, fresh = false) {
    if (keys && keys.numLayers === n && !fresh) return false;
    const t = performance.now();
    keys = await generateKeys(n);
    const spki = new Uint8Array(await subtle.exportKey("spki", keys.publicKey));
    keys.fingerprint = toHex(await sha256(spki)).slice(0, 32);
    keys.ms = performance.now() - t;
    $("keyState").textContent = `Keys generated in this browser in ${(keys.ms / 1000).toFixed(2)} s.`;
    return true;
  }

  async function run({ fresh = false } = {}) {
    if (!subtle) {
      setProgress("This browser does not offer the Web Crypto API here. Open the page over https or http://localhost in a recent browser.", true);
      return;
    }
    const value = $("f_value").value;
    if (!value) { setProgress("Enter a value to encrypt.", true); return; }
    const n = Number($("f_layers").value);
    $("run").disabled = $("rekey").disabled = true;
    try {
      setProgress(keys && !fresh && keys.numLayers === n ? "Encrypting…" : "Generating an RSA-2048 key pair and the layer keys…");
      const newKeys = await ensureKeys(n, fresh);
      const t = performance.now();
      const data = utf8.encode(value);
      const first = await encrypt(data, keys);
      const second = await encrypt(data, keys);
      const back = await decrypt(first.wrap.bytes, first.final, keys.privateKey, n);
      db = [];
      for (const r of RECORDS) db.push({ value: r, final: (await encrypt(utf8.encode(r), keys)).final });
      last = { value, data, first, second, back, n };
      render();
      $("tamperResult").innerHTML = "";
      await search();
      setProgress(`${newKeys ? "New keys. " : ""}Encrypted and decrypted in ${(performance.now() - t).toFixed(0)} ms. The steps below show every byte string.`);
    } catch (err) {
      console.error(err);
      setProgress(`Encryption failed: ${err && err.message ? err.message : err}`, true);
    } finally {
      $("run").disabled = $("rekey").disabled = false;
    }
  }

  function render() {
    const { value, first, second, back, n } = last;
    const c1 = first.wrap.bytes, fin = first.final;
    const ok = back.plain.length === last.data.length && same(back.plain, last.data);
    // Stored record
    $("r_store").innerHTML =
      `<tr><th scope="row">ciphertext_1<span>wrapped layer keys</span></th><td>${hexCell(c1, 14)}<em>${B(c1.length)}</em></td></tr>` +
      `<tr><th scope="row">ciphertext_${n + 1}<span>the record, ${n} layer${n > 1 ? "s" : ""}</span></th><td>${hexCell(fin, 14)}<em>${B(fin.length)}</em></td></tr>`;
    $("r_plain").innerHTML = `${esc(text.decode(back.plain))}<span class="he-tag ${ok ? "ok" : "bad"}">${ok ? "matches the original" : "does not match"}</span>`;
    $("tally").innerHTML =
      `<div><b>${n}</b><span>deterministic layers</span></div>` +
      `<div><b>${(c1.length + fin.length).toLocaleString("en")}</b><span>bytes stored for ${last.data.length} bytes of data</span></div>` +
      `<div><b>${ok ? "✓" : "✕"}</b><span>decrypts to the original</span></div>`;
    // 1. keys
    $("w1").innerHTML =
      `<tr><td>RSA public key</td><td>RSA-OAEP, 2048 bit</td><td class="v">SHA-256 fingerprint ${esc(keys.fingerprint)}</td><td class="why">Encrypts the session key. Can be shared with any system that stores data.</td></tr>` +
      `<tr><td>RSA private key</td><td>RSA-OAEP, 2048 bit</td><td class="v muted">not extractable from this browser</td><td class="why">Decrypts the session key. Only whoever may read the data holds it.</td></tr>` +
      Object.entries(keys.layerKeys).map(([k, v], i) =>
        `<tr><td>${esc(k)}</td><td>AES-256</td><td class="v">${hexCell(v, 10)}</td><td class="why">Encrypts layer ${i + 1} of the record.</td></tr>`).join("");
    // 2. key wrapping
    const w = first.wrap;
    $("w2json").textContent = layerKeysJson(Object.fromEntries(Object.entries(keys.layerKeys).map(([k, v]) => [k, v.slice(0, 4)])))
      .replace(/"([0-9a-f]{8})"/g, '"$1…"');
    $("w2").innerHTML = [
      ["Encrypted session key", w.wrappedKey, "RSA-OAEP with the public key. A new random 32-byte session key is made for every call."],
      ["IV", w.iv, "12 random bytes for AES-GCM."],
      ["Encrypted layer keys", w.ciphertext, "AES-256-GCM with the session key. Same length as the JSON above."],
      ["Tag", w.tag, "GCM authentication tag. Any change to the bytes makes decryption fail."],
    ].map(([part, b, how]) => `<tr><td>${part}</td><td class="num">${B(b.length)}</td><td class="v">${hexCell(b, 10)}</td><td class="why">${how}</td></tr>`).join("") +
      `<tr class="sum"><td>ciphertext_1</td><td class="num">${B(w.bytes.length)}</td><td colspan="2" class="why">Stored next to the record. Without the private key it cannot be opened.</td></tr>`;
    $("w2bar").innerHTML = [["rsa", w.wrappedKey.length, "RSA"], ["iv", w.iv.length, "IV"], ["gcm", w.ciphertext.length, "AES-GCM"], ["tag", w.tag.length, "tag"]]
      .map(([c, len, l]) => `<span class="seg s-${c}" style="flex-grow:${len}" title="${l}: ${len} bytes"><b>${l}</b>${len}</span>`).join("");
    // 3. layers
    let input = last.data;
    $("w3").innerHTML = `<tr><td>Record</td><td class="v">—</td><td class="num">${B(input.length)}</td><td class="v typed">${esc(value)}</td></tr>` +
      first.layers.map((out, i) => {
        const row = `<tr><td>Layer ${i + 1}</td><td class="v">${hexCell(out.slice(0, 16), 8)}</td><td class="num">${B(out.length)}</td><td class="v">${hexCell(out, 16)}</td></tr>`;
        input = out;
        return row;
      }).join("");
    // 4. determinism
    const eq1 = same(first.wrap.bytes, second.wrap.bytes), eqN = same(first.final, second.final);
    $("w4").innerHTML =
      `<tr><td>ciphertext_1</td><td class="v">${hexCell(first.wrap.bytes, 8)}</td><td class="v">${hexCell(second.wrap.bytes, 8)}</td><td>${eq1 ? '<span class="dec same">Same</span>' : '<span class="dec diff">Different</span>'}</td></tr>` +
      `<tr><td>ciphertext_${n + 1}</td><td class="v">${hexCell(first.final, 8)}</td><td class="v">${hexCell(second.final, 8)}</td><td>${eqN ? '<span class="dec same">Same</span>' : '<span class="dec diff">Different</span>'}</td></tr>`;
    // 5. decryption
    $("w5").innerHTML =
      `<tr><td>ciphertext_1</td><td>RSA-OAEP with the private key, then AES-GCM</td><td class="v">${n} layer keys recovered</td></tr>` +
      back.steps.map((s) => `<tr><td>Layer ${s.layer}</td><td>AES-256-CBC with layer_${s.layer}</td><td class="v">${s.layer === 1 ? `<span class="typed">${esc(text.decode(s.out))}</span>` : hexCell(s.out, 12)}</td></tr>`).join("");
    document.querySelectorAll(".he [data-n1]").forEach((el) => { el.textContent = `ciphertext_${n + 1}`; });
    renderFigures();
  }

  // ---------------------------------------------------------------------------
  // Figures 1 and 2: the book's Fig. 6.3 and 6.4, drawn with the values of this run
  // ---------------------------------------------------------------------------
  const hexShort = (b, n = 10) => { const h = toHex(b); return h.length > n * 2 + 4 ? `${h.slice(0, n * 2)}…` : h; };
  function keysShown(lk) {
    const e = Object.entries(lk), top = e.slice(0, 3).map(([k, v]) => `${k} ${toHex(v).slice(0, 8)}…`);
    if (e.length > 3) top.push(`+ ${e.length - 3} more`);
    return top.join("\n");
  }
  const ALG1 = { algo: "Algorithm 1", how: "RSA-OAEP + AES-GCM" }, ALG2 = { algo: "Algorithm 2", how: "AES-256-CBC" };

  function renderFigures() {
    const { first, back, n, value, data } = last;
    const w = first.wrap, lk = keys.layerKeys, keyBytes = utf8.encode(layerKeysJson(lk)).length;
    const pct1 = (b) => (b / w.bytes.length) * 100, pct2 = (b) => (b / first.final.length) * 100;
    const keysBox = (title, note) => box({ kind: "keys", title, note, value: keysShown(lk), meta: B(keyBytes), pct: pct1(keyBytes) });
    const c1Box = (note) => box({ title: "Ciphertext 1", note, value: hexShort(w.bytes), meta: B(w.bytes.length), pct: 100 });
    // Figure 1: encryption (Fig. 6.3)
    resetTilt(0);
    let enc = lane("Stage 1 · key wrapping", false,
      keysBox("Random layer keys", "secret keys for Algorithm 2") + arrow({ ...ALG1, label: "encrypt", key: "public key" }) +
      c1Box("stored") + arrow({ ...ALG1, label: "decrypt", key: "private key" }) + keysBox("Decrypted layer keys", "for Algorithm 2"));
    enc += handoff("layer keys, one per layer");
    let layersHtml = box({ kind: "data", title: "Data", note: "input", value, pool: "text", meta: B(data.length), pct: pct2(data.length) });
    first.layers.forEach((out, i) => {
      const final = i === n - 1;
      layersHtml += arrow({ ...ALG2, label: `layer ${i + 1} encryption`, key: `layer_${i + 1}` }) +
        box({ kind: final ? "out" : "cipher", title: `Ciphertext ${i + 2}`, note: final ? "stored" : "", value: hexShort(out), meta: B(out.length), pct: pct2(out.length) });
    });
    enc += lane("Deterministic layered encryption", true, layersHtml);
    $("fig-enc-body").innerHTML = enc;
    // Figure 2: decryption (Fig. 6.4)
    resetTilt(2);
    let dec = lane("Stage 1 · key unwrapping", false,
      c1Box("stored") + arrow({ ...ALG1, label: "decrypt", key: "private key" }) + keysBox("Decrypted layer keys", "for Algorithm 2"));
    dec += handoff("layer keys, used in reverse order");
    let back2 = box({ kind: "data", title: `Ciphertext ${n + 1}`, note: "stored input", value: hexShort(first.final), meta: B(first.final.length), pct: 100 });
    back.steps.forEach((s, i) => {
      const lastStep = i === back.steps.length - 1;
      back2 += arrow({ ...ALG2, label: `layer ${s.layer} decryption`, key: `layer_${s.layer}` }) +
        box({ kind: lastStep ? "out" : "cipher", title: lastStep ? "Decrypted data" : `Ciphertext ${s.layer}`, note: lastStep ? "output" : "",
              value: lastStep ? text.decode(s.out) : hexShort(s.out), pool: lastStep ? "text" : "hex", meta: B(s.out.length), pct: pct2(s.out.length) });
    });
    dec += lane("Deterministic layered decryption", true, back2);
    $("fig-dec-body").innerHTML = dec;
    settle($("fig-enc")); settle($("fig-dec"));
  }
  wirePlayButtons();

  async function search() {
    if (!keys || !db.length) return;
    const term = $("f_search").value;
    const enc = (await layered(utf8.encode(term), keys.layerKeys, keys.numLayers)).at(-1);
    $("searchTerm").innerHTML = `Encrypted search term: ${hexCell(enc, 12)}`;
    const seen = new Map();
    db.forEach((r) => { const h = toHex(r.final); seen.set(h, (seen.get(h) || 0) + 1); });
    $("w4db").innerHTML = db.map((r, i) => {
      const hit = same(enc, r.final), dup = seen.get(toHex(r.final)) > 1;
      return `<tr class="${hit ? "hit" : ""}"><td class="num">${i + 1}</td><td class="v">${hexCell(r.final, 12)}${dup ? '<span class="he-tag warn">same as another row</span>' : ""}</td>` +
             `<td>${hit ? '<span class="dec same">Match</span>' : '<span class="dec none">No match</span>'}</td><td class="v muted">${esc(r.value)}</td></tr>`;
    }).join("");
  }

  async function tamper(which) {
    if (!last) return;
    const { first, n } = last;
    const c1 = first.wrap.bytes.slice(), fin = first.final.slice();
    let html;
    if (which === "wrap") {
      c1[first.wrap.wrappedKey.length + 12] ^= 0x01;
      try { await decrypt(c1, fin, keys.privateKey, n); html = `<b>Accepted.</b> This should not happen.`; }
      catch { html = `<b class="good">Rejected.</b> One bit of the encrypted layer keys was changed. AES-GCM checks the tag, finds that it no longer matches, and refuses to decrypt. Nothing is returned.`; }
    } else {
      fin[0] ^= 0x01;
      try {
        const out = (await decrypt(first.wrap.bytes, fin, keys.privateKey, n)).plain;
        const changed = text.decode(out);
        html = `<b class="bad">Accepted without an error.</b> One bit of ciphertext_${n + 1} was changed, and decryption returned <span class="typed">${esc(changed)}</span> instead of <span class="typed">${esc(last.value)}</span>. ` +
               `AES-CBC has no integrity check, so a modified record can decrypt to a different value and nobody is warned.`;
      } catch {
        html = `<b>Rejected</b> by a padding error, by chance. AES-CBC itself has no integrity check: most changes are not detected.`;
      }
    }
    $("tamperResult").innerHTML = html;
  }

  $("form").addEventListener("submit", (e) => { e.preventDefault(); run(); });
  $("rekey").addEventListener("click", () => run({ fresh: true }));
  $("searchForm").addEventListener("submit", (e) => { e.preventDefault(); search(); });
  $("tamperWrap").addEventListener("click", () => tamper("wrap"));
  $("tamperRecord").addEventListener("click", () => tamper("record"));
  run();
}
