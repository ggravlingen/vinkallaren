"use strict";
const $ = (id) => document.getElementById(id);
const TYPES = ["rött", "vitt", "rosé", "mousserande", "sött", "starkvin"];
const GROUPS = [...TYPES, ""];
const GROUP = { "rött": "Röda", "vitt": "Vita", "rosé": "Rosé", "mousserande": "Mousserande", "sött": "Söta", "starkvin": "Starkviner", "": "Utan typ" };
const STATUS = { nu: "Drick nu", snart: "Drick snart", vänta: "Vänta", passerat: "Passerat", okänt: "Inget drickfönster" };
const CURRENCIES = ["SEK", "EUR", "DKK", "NOK", "USD", "GBP", "CHF", "CZK", "HUF", "PLN", "AUD", "NZD", "ZAR", "CAD", "JPY"];
const collator = new Intl.Collator("sv");
let wines = [], ai = false, editing = null, photo = null, drinking = null, rating = null, reading = 0;

// Text läggs alltid in som textnoder, aldrig som HTML
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== ""));
  return el;
}

async function api(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(`api/${path}`, {
      method, body: body instanceof Blob ? body : body && JSON.stringify(body),
      headers: body && !(body instanceof Blob) ? { "Content-Type": "application/json" } : {},
    });
  } catch { throw new Error("Ingen kontakt med appen. Försök igen."); }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.ok) return data;
  const detail = data?.detail;
  const text = Array.isArray(detail)
    ? (detail[0].msg.startsWith("Value error, ") ? detail[0].msg.slice(13) : `Kontrollera fältet ${FIELDS[detail[0].loc.at(-1)] ?? ""}`.trim())
    : detail ?? `Något gick fel (${res.status})`;
  throw Object.assign(new Error(text), { match: data?.match });
}
const FIELDS = { vintage: "Årgång", quantity: "Antal flaskor", drink_from: "Drick från år", drink_to: "Drick till år", date: "Datum", price: "Pris per flaska", currency: "Valuta" };

const box = $("toast");
let toastTimer, toastOn = false;
function hideToast() {
  toastOn = false;
  box.remove();
}
function placeToast() {
  // Allt utanför en öppen dialog är inaktivt, så där blir meddelandet en rad under rubriken
  const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
  if (dialog) dialog.querySelector(".bar").after(box); else document.body.append(box);
}
function toast(text, undo) {
  box.replaceChildren(h("span", {}, text));
  if (undo) box.append(h("button", { type: "button", onclick: () => { hideToast(); undo().catch((e) => toast(e.message)); } }, "Ångra"));
  toastOn = true;
  placeToast();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 8000 : 4000);
}
for (const d of document.querySelectorAll("dialog")) d.addEventListener("close", () => { if (toastOn) placeToast(); });

const title = (w) => [w.producer, w.name].filter(Boolean).join(" ");
const full = (w) => [title(w), w.vintage].filter(Boolean).join(" ");
const bottles = (n) => `${n} ${n === 1 ? "flaska" : "flaskor"}`;
const grapes = (w) => w.grapes.split(",").map((g) => g.trim()).filter(Boolean);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
function years(w) {
  if (w.drink_from && w.drink_to) return w.drink_from === w.drink_to ? `${w.drink_to}` : `${w.drink_from}–${w.drink_to}`;
  return w.drink_from ? `från ${w.drink_from}` : w.drink_to ? `till ${w.drink_to}` : "";
}
const price = (w) => (w.price === null ? "" : `${w.price.toLocaleString("sv-SE", { minimumFractionDigits: w.price % 1 ? 2 : 0 })} ${w.currency}`);
// Systembolagets sida för vinet, om det är köpt där och numret är ifyllt
const shopLink = (w) => {
  const number = w.store_ref.replace(/[\s-]/g, "");
  return /systembolaget/i.test(w.store) && /^\d+$/.test(number)
    ? h("a", { href: `https://www.systembolaget.se/produkt/vin/${number}/`, target: "_blank", rel: "noopener noreferrer", ariaLabel: `${w.store_ref}, öppna hos Systembolaget` }, w.store_ref) : w.store_ref;
};
const picture = (w) => w.photo
  ? h("img", { className: "pic", src: `api/photo/${w.photo}`, alt: "", loading: "lazy" })
  : h("span", { className: "pic", ariaHidden: "true" }, (title(w)[0] || "").toUpperCase());

// --- Hemma ---

function options(select, label, values) {
  const old = select.value;
  select.replaceChildren(new Option(label, ""), ...values.map(([v, t]) => new Option(t, v)));
  select.value = values.some(([v]) => v === old) ? old : "";
}
const unique = (values) => [...new Set(values.filter(Boolean))].sort(collator.compare);

const ORDER = {
  window: (a, b) => (a.drink_to ?? 9999) - (b.drink_to ?? 9999) || (a.drink_from ?? 9999) - (b.drink_from ?? 9999) || ORDER.name(a, b),
  name: (a, b) => collator.compare(title(a), title(b)) || (a.vintage ?? 0) - (b.vintage ?? 0),
  new: (a, b) => b.id - a.id,
};

function showHome() {
  const home = wines.filter((w) => w.quantity > 0);
  const pairs = (values) => unique(values).map((v) => [v, capital(v)]);
  options($("f-type"), "Alla typer", TYPES.filter((t) => home.some((w) => w.type === t)).map((t) => [t, capital(t)]));
  options($("f-country"), "Alla länder", pairs(home.map((w) => w.country)));
  options($("f-grape"), "Alla druvor", pairs(home.flatMap(grapes)));
  options($("f-status"), "Alla lägen", Object.entries(STATUS).filter(([s]) => home.some((w) => w.status === s)));
  const picked = ["f-type", "f-country", "f-grape", "f-status"].filter((id) => $(id).value).length;
  $("more").textContent = picked ? `Filter (${picked})` : "Filter";

  const ready = $("ready").getAttribute("aria-pressed") === "true";
  const words = $("q").value.toLocaleLowerCase("sv").split(/\s+/).filter(Boolean);
  const shown = home.filter((w) => {
    const text = [w.producer, w.name, w.vintage, w.type, w.country, w.region, w.grapes, w.note, w.food, w.store, w.store_ref].join(" ").toLocaleLowerCase("sv");
    return words.every((x) => text.includes(x))
      && (!ready || ["nu", "snart", "passerat"].includes(w.status))
      && (!$("f-type").value || w.type === $("f-type").value)
      && (!$("f-country").value || w.country === $("f-country").value)
      && (!$("f-grape").value || grapes(w).includes($("f-grape").value))
      && (!$("f-status").value || w.status === $("f-status").value);
  }).sort(ready ? ORDER.window : ORDER[$("sort").value]);
  $("sort").disabled = ready;

  const sum = (list) => list.reduce((n, w) => n + w.quantity, 0);
  const soon = sum(home.filter((w) => w.status === "snart")), late = sum(home.filter((w) => w.status === "passerat"));
  $("summary").replaceChildren(h("b", {}, bottles(sum(home))),
    soon ? `, ${soon} bör drickas i år` : "", late ? `, ${late} har passerat sitt drickfönster` : "");
  $("summary").hidden = $("tools").hidden = !home.length;
  $("home-empty").textContent = !home.length ? "Inga flaskor hemma än. Tryck på Lägg till och fota din första etikett."
    : !shown.length ? "Inga viner passar sökningen." : "";
  const item = (w) => h("li", {}, h("button", { type: "button", className: "item", onclick: () => openWine(w.id) },
    picture(w),
    h("span", { className: "txt" },
      h("span", { className: "title" }, full(w)),
      w.region || w.country ? h("span", { className: "sub" }, w.region || w.country) : null,
      w.status === "okänt" ? null : h("span", { className: "sub" }, h("span", { className: `tag ${w.status}` }, STATUS[w.status]), ` ${years(w)}`),
      // Visar varför vinet kom med när man söker på mat
      words.some((x) => w.food.toLocaleLowerCase("sv").includes(x)) ? h("span", { className: "sub" }, `Passar till: ${w.food}`) : null),
    h("span", { className: "count" }, `${w.quantity}`, h("small", {}, " st"))));
  const groups = GROUPS.map((t) => [t, shown.filter((w) => w.type === t)]).filter(([, list]) => list.length);
  $("wines").replaceChildren(...groups.map(([t, list]) => h("section", {},
    h("h2", { className: "group" }, GROUP[t], h("span", {}, bottles(sum(list)))),
    h("ul", { className: "list" }, list.map(item)))));
}

// --- Druckit ---

const score = (r) => (r ? `${r} av 5` : "Inget betyg");
async function showLog() {
  const list = await api("tastings");
  $("log-empty").textContent = list.length ? "" : "Inget druckit än. Tryck på Drack en på ett vins sida så hamnar det här.";
  $("tastings").replaceChildren(...list.map((t) => h("li", {}, h("button", { type: "button", className: "item", onclick: () => openWine(t.wine_id) },
    picture(t),
    h("span", { className: "txt" },
      h("span", { className: "title" }, full(t)),
      h("span", { className: "sub" }, `${t.date}, ${score(t.rating).toLowerCase()}`),
      t.note ? h("span", { className: "quote" }, t.note) : null)))));
}

async function refresh() {
  wines = await api("wines");
  showHome();
  if (!$("log").hidden) await showLog();
}
async function view(name) {
  for (const id of ["home", "log"]) $(id).hidden = id !== name;
  for (const b of document.querySelectorAll("[data-view]")) b.toggleAttribute("aria-current", b.dataset.view === name);
  document.querySelector("main").scrollTop = 0;
  await refresh();
}

// --- Ett vin ---

function windowBar(w) {
  if (!w.drink_from || !w.drink_to) return null;
  const now = new Date().getFullYear();
  const start = Math.min(w.drink_from, now) - 1, span = Math.max(w.drink_to, now) + 2 - start;
  const at = (y) => `${((y - start) / span) * 100}%`;
  const range = h("i"), mark = h("b");
  range.style.left = at(w.drink_from);
  range.style.width = `${((w.drink_to + 1 - w.drink_from) / span) * 100}%`;
  mark.style.left = at(now + 0.5);
  return h("div", { className: "window", role: "img", ariaLabel: `Drickfönster ${years(w)}, nu ${now}` }, range, mark);
}

async function openWine(id) {
  let w;
  try { w = await api(`wines/${id}`); } catch (e) { return toast(e.message); }
  const facts = [["Typ", capital(w.type)], ["Land", w.country], ["Region", w.region], ["Druvor", w.grapes], ["Pris", price(w)], ["Köpt hos", w.store], ["Artikelnummer", shopLink(w)]].filter(([, v]) => v);
  const dialog = $("wine");
  dialog.replaceChildren(
    h("div", { className: "bar" }, h("h2", { id: "wine-title" }, full(w)), h("button", { type: "button", onclick: () => dialog.close() }, "Stäng")),
    h("div", { className: "body" },
      w.photo ? h("img", { className: "big", src: `api/photo/${w.photo}`, alt: "Vinets etikett" }) : null,
      h("p", {}, h("b", {}, w.quantity ? `${bottles(w.quantity)} hemma` : "Inga flaskor hemma")),
      w.status === "okänt" ? null : h("div", {}, h("span", { className: `tag ${w.status}` }, STATUS[w.status]), ` ${years(w)}`,
        w.drink_estimated ? h("span", { className: "dim" }, " (uppskattat av AI)") : null, windowBar(w)),
      facts.length ? h("dl", {}, facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])) : null,
      w.food || w.food_why ? h("div", {}, h("h3", {}, "Passar till"), w.food ? h("p", { className: "note" }, w.food) : null,
        w.food_why ? h("p", { className: "note dim" }, w.food_why) : null) : null,
      w.note ? h("p", { className: "note" }, w.note) : null,
      w.tastings.length ? h("div", {}, h("h3", {}, "Druckit"), h("ul", { className: "past" }, w.tastings.map((t) =>
        h("li", {}, h("button", { type: "button", className: "item", onclick: () => openDrink(w, t) }, h("span", { className: "txt" },
          h("span", {}, `${t.date}, ${score(t.rating).toLowerCase()}`), t.note ? h("span", { className: "quote" }, t.note) : null)))))) : null,
      h("div", { className: "row" },
        h("button", { type: "button", onclick: () => openEdit(w) }, "Ändra"),
        ai && w.photo ? h("button", { type: "button", onclick: () => { openEdit(w); analyze(); } }, "Ny AI-analys") : null,
        h("button", { type: "button", className: "danger", onclick: () => removeWine(w) }, "Ta bort vinet"))),
    h("div", { className: "foot" },
      h("button", { type: "button", onclick: () => more(w, 1).catch((e) => toast(e.message)) }, "En till flaska"),
      w.quantity ? h("button", { type: "button", className: "primary", onclick: () => openDrink(w) }, "Drack en") : null));
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

async function more(w, count, purchase = {}) {
  const now = await api(`wines/${w.id}/add`, "POST", { count, ...purchase });
  await refresh();
  if ($("wine").open) await openWine(w.id);
  toast(`Nu har du ${bottles(now.quantity)}`);
}

async function removeWine(w) {
  const history = w.tastings.length ? " Även det du skrivit i Druckit om vinet försvinner." : "";
  if (!confirm(`Ta bort ${full(w)}?${history} Det går inte att ångra.`)) return;
  try { await api(`wines/${w.id}`, "DELETE"); } catch (e) { return toast(e.message); }
  $("wine").close();
  await refresh();
  toast("Vinet är borttaget");
}

// --- Lägg till och ändra ---

const form = $("edit-form");
function fill(values) {
  for (const [k, v] of Object.entries(values)) {
    const field = form.elements[k];
    if (!field) continue;
    if (field.type === "checkbox") field.checked = v; else field.value = v ?? "";
  }
  $("estimated").hidden = !form.elements.drink_estimated.checked;
}
function showPhoto(name) {
  photo = name;
  $("photo").hidden = !name;
  $("again").hidden = !(name && ai);
  if (name) $("photo").src = `api/photo/${name}`; else $("photo").removeAttribute("src");
}
function readingText(text = "", kind = "") { $("reading").textContent = text; $("reading").className = kind; }

function openEdit(w) {
  editing = w ?? null;
  reading++; // ett svar som är på väg hör till ett annat formulär
  form.reset();
  options(form.elements.type, "Välj", TYPES.map((t) => [t, capital(t)]));
  const used = wines.filter((x) => x.currency).map((x) => x.currency); // senast tillagda vinet först
  options(form.elements.currency, "Välj", [...new Set([...CURRENCIES, ...used])].map((c) => [c, c]));
  fill({ quantity: 1, drink_estimated: false, ...w, currency: w?.currency || used[0] || "SEK" });
  if (w?.price) form.elements.price.value = `${w.price}`.replace(".", ",");
  $("changes").hidden = true;
  showPhoto(w?.photo ?? null);
  readingText(w || ai ? "" : "Lägg in en Bedrock-nyckel i appens inställningar så fyller AI i uppgifterna från bilden.");
  for (const [id, key] of [["producers", "producer"], ["countries", "country"], ["regions", "region"], ["stores", "store"]])
    $(id).replaceChildren(...unique(wines.map((x) => x[key])).map((v) => new Option("", v)));
  $("edit-title").textContent = w ? "Ändra vin" : "Lägg till vin";
  $("edit-error").textContent = "";
  $("duplicate").hidden = true;
  $("save").disabled = $("again").disabled = false;
  $("edit").showModal();
  $("edit").scrollTop = 0;
}

async function shrink(file) {
  let image;
  try { image = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error("Bilden gick inte att öppna. Försök med en annan."); }
  const scale = Math.min(1, 1500 / Math.max(image.width, image.height));
  const canvas = h("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Bilden gick inte att läsa."))), "image/jpeg", 0.85));
}

async function usePhoto(file) {
  const run = ++reading;
  const wanted = ai && !editing; // vid ändring byts bara bilden, dina uppgifter rörs inte
  readingText(wanted ? "Läser etiketten …" : "Sparar bilden …", "busy");
  $("save").disabled = true;
  try {
    const { photo: name } = await api("photo", "POST", await shrink(file));
    if (run !== reading) return;
    showPhoto(name);
    if (!wanted) return readingText();
  } catch (e) {
    if (run === reading) readingText(`${e.message} Du kan också fylla i uppgifterna själv.`, "bad");
    return;
  } finally {
    if (run === reading) $("save").disabled = false;
  }
  if (run === reading) await analyze();
}

// Fyller i formuläret från etiketten. Inget sparas förrän du trycker på Spara.
const LABELS = { producer: "Producent", name: "Namn", vintage: "Årgång", type: "Typ", country: "Land", region: "Region", grapes: "Druvor", window: "Drickfönster", food: "Passar till", food_why: "Varför det passar" };
async function analyze() {
  const run = ++reading;
  readingText("Läser etiketten …", "busy");
  $("changes").hidden = true;
  $("save").disabled = $("again").disabled = true;
  try {
    const found = await api("label", "POST", { photo });
    if (run !== reading) return;
    const changed = apply(found);
    readingText(changed ? "Klart. Kontrollera ändringarna innan du sparar." : "Klart. Kontrollera uppgifterna innan du sparar.");
  } catch (e) {
    if (run === reading) readingText(`${e.message} Du kan också fylla i uppgifterna själv.`, "bad");
  } finally {
    if (run === reading) $("save").disabled = $("again").disabled = false;
  }
}

// Tomma svar rör inte det du har. Ersätts något visas det, och kan ångras fält för fält.
function apply(found) {
  const rows = [];
  for (const [key, label] of Object.entries(LABELS)) {
    const keys = key === "window" ? ["drink_from", "drink_to"] : [key];
    if (keys.every((k) => !found[k])) continue;
    const read = () => Object.fromEntries(keys.map((k) => [k, form.elements[k].value.trim()]));
    const show = (v) => (key === "window" ? years(v) : key === "type" ? capital(v[key]) : v[key]);
    const old = read(), estimated = form.elements.drink_estimated.checked;
    const next = Object.fromEntries(keys.map((k) => [k, `${found[k] ?? ""}`]));
    if (keys.every((k) => old[k] === next[k])) continue;
    fill(key === "window" ? { ...next, drink_estimated: true } : next);
    if (keys.every((k) => !old[k])) continue;
    const row = h("li", {}, h("span", {}, `${label}: var ${show(old)}`),
      h("button", { type: "button", ariaLabel: `Behåll tidigare ${label.toLowerCase()}`, onclick: () => {
        fill(key === "window" ? { ...old, drink_estimated: estimated } : old);
        row.remove();
        $("changes").hidden = !$("changes").querySelector("li");
      } }, "Behåll"));
    rows.push(row);
  }
  $("changes").replaceChildren(h("p", {}, "Analysen ändrade det här. Tryck på Behåll för att ta tillbaka det du hade."), h("ul", {}, rows));
  $("changes").hidden = !rows.length;
  if (rows.length) $("changes").scrollIntoView({ block: "center" });
  return rows.length;
}

const YEARS = ["vintage", "drink_from", "drink_to"];
function values() {
  const v = Object.fromEntries(new FormData(form));
  for (const k of [...YEARS, "quantity"]) {
    const text = v[k].trim();
    if (text && !/^\d+$/.test(text)) throw new Error(`${FIELDS[k]} ska vara siffror`);
    if (!text && k === "quantity") throw new Error("Ange antal flaskor");
    v[k] = text ? Number(text) : null;
  }
  const cost = v.price.replace(/\s/g, "").replace(",", ".");
  if (cost && !/^\d+(\.\d{1,2})?$/.test(cost)) throw new Error("Pris per flaska ska vara ett belopp, t.ex. 249 eller 249,50");
  v.price = cost ? Number(cost) : null;
  return { ...v, drink_estimated: form.elements.drink_estimated.checked, photo };
}

async function save(force = false) {
  $("edit-error").textContent = "";
  $("duplicate").hidden = true;
  $("save").disabled = true;
  try {
    const body = values();
    const saved = editing ? await api(`wines/${editing.id}`, "PUT", body) : await api(`wines${force ? "?force=true" : ""}`, "POST", body);
    $("edit").close();
    await refresh();
    if (editing) await openWine(saved.id);
    toast(editing ? "Ändringen är sparad" : `${full(saved)} är tillagt`);
  } catch (e) {
    if (e.match) duplicate(e.match); else $("edit-error").textContent = e.message;
  } finally { $("save").disabled = false; }
}

function duplicate(w) {
  const { quantity: count, price: cost, currency, store, store_ref } = values();
  const purchase = { price: cost, currency, store, store_ref };
  $("duplicate").replaceChildren(
    h("p", {}, `Du har redan ${full(w)} (${bottles(w.quantity)} hemma).${count && (cost !== null || store || store_ref) ? " Lägger du till flaskor här sparas köpuppgifterna från det nya köpet." : ""}`),
    h("div", { className: "row" },
      count ? h("button", { type: "button", className: "primary", onclick: async () => {
        try { await more(w, count, purchase); $("edit").close(); } catch (e) { $("edit-error").textContent = e.message; }
      } }, `Lägg till ${bottles(count)}`) : null,
      h("button", { type: "button", onclick: () => save(true) }, "Spara som nytt vin")));
  $("duplicate").hidden = false;
  $("duplicate").scrollIntoView({ block: "center" });
}

form.onsubmit = (e) => { e.preventDefault(); save(); };
for (const input of form.querySelectorAll("input[type=file]"))
  input.onchange = () => { const [file] = input.files; input.value = ""; if (file) usePhoto(file); };
for (const k of ["drink_from", "drink_to"])
  form.elements[k].oninput = () => { form.elements.drink_estimated.checked = false; $("estimated").hidden = true; };

// --- Drick ---

function setRating(value) {
  rating = value;
  $("rating").replaceChildren(...[1, 2, 3, 4, 5].map((n) => {
    const b = h("button", { type: "button", onclick: () => { setRating(n === rating ? null : n); $("rating").children[n - 1].focus(); } }, `${n}`);
    b.setAttribute("aria-pressed", n === value);
    b.setAttribute("aria-label", `${n} av 5`);
    return b;
  }));
}
function openDrink(w, tasting) {
  drinking = { w, tasting };
  const f = $("drink-form").elements;
  $("drink-title").textContent = tasting ? "Ändra anteckning" : "Drack en";
  $("drink-wine").textContent = full(w);
  f.note.value = tasting?.note ?? "";
  f.date.value = tasting?.date ?? today();
  setRating(tasting?.rating ?? null);
  $("undo").hidden = !tasting;
  $("drink-error").textContent = "";
  $("drink").showModal();
}
async function undo(wid, tid) {
  await api(`tastings/${tid}`, "DELETE");
  await refresh();
  if ($("wine").open) await openWine(wid);
  toast("Flaskan är tillbaka");
}
$("drink-form").onsubmit = async (e) => {
  e.preventDefault();
  const { w, tasting } = drinking, f = e.target.elements;
  const body = { rating, note: f.note.value, date: f.date.value || null };
  const button = e.submitter ?? {};
  button.disabled = true;
  try {
    const t = tasting ? await api(`tastings/${tasting.id}`, "PUT", body) : await api(`wines/${w.id}/drink`, "POST", body);
    $("drink").close();
    await refresh();
    await openWine(w.id);
    toast(tasting ? "Ändringen är sparad" : w.quantity === 1 ? "Skål! Det var den sista flaskan." : `Skål! ${bottles(w.quantity - 1)} kvar.`,
      tasting ? null : () => undo(w.id, t.id));
  } catch (err) { $("drink-error").textContent = err.message; }
  finally { button.disabled = false; }
};
$("undo").onclick = async () => {
  try { await undo(drinking.w.id, drinking.tasting.id); $("drink").close(); } catch (e) { $("drink-error").textContent = e.message; }
};

// --- Start ---

for (const b of document.querySelectorAll("[data-view]")) b.onclick = () => view(b.dataset.view).catch((e) => toast(e.message));
for (const b of document.querySelectorAll("[data-close]")) b.onclick = () => b.closest("dialog").close();
$("edit").addEventListener("close", () => { reading++; });
$("add").onclick = () => openEdit();
$("again").onclick = analyze;
$("q").oninput = showHome;
for (const id of ["sort", "f-type", "f-country", "f-grape", "f-status"]) $(id).onchange = showHome;
$("ready").onclick = () => { $("ready").setAttribute("aria-pressed", $("ready").getAttribute("aria-pressed") !== "true"); showHome(); };
$("more").onclick = () => { $("filters").hidden = !$("filters").hidden; $("more").setAttribute("aria-expanded", !$("filters").hidden); };

// Home Assistants iOS-app kan lämna sidan oritad tills något tvingar fram en omritning.
// Slå därför kort på ett eget lager för sidan och ramen den ligger i. setTimeout i stället
// för requestAnimationFrame, som kan vara pausad då.
let repainting = false;
function repaint() {
  if (repainting) return;
  repainting = true;
  const elements = [document.documentElement];
  try { if (window.frameElement) elements.push(window.frameElement); } catch { /* ramen är inte åtkomlig */ }
  const before = elements.map((el) => el.style.transform);
  for (const el of elements) el.style.transform = "translateZ(0)";
  setTimeout(() => {
    elements.forEach((el, i) => { el.style.transform = before[i]; });
    repainting = false;
  }, 50);
}
const repaintSoon = () => [100, 400, 1000].forEach((ms) => setTimeout(repaint, ms));
window.addEventListener("load", repaintSoon);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  repaintSoon();
  refresh().catch(() => {});
});

api("config").then((c) => { ai = c.ai; }).catch(() => {});
view("home").catch((e) => { $("home-empty").textContent = e.message; }).finally(repaint);
