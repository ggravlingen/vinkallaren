"use strict";
const $ = (id) => document.getElementById(id);
const TYPES = ["rött", "vitt", "rosé", "mousserande", "sött", "starkvin"];
const GROUPS = [...TYPES, ""];
const GROUP = { "rött": "Röda", "vitt": "Vita", "rosé": "Rosé", "mousserande": "Mousserande", "sött": "Söta", "starkvin": "Starkviner", "": "Utan typ" };
const STATUS = { nu: "Drick nu", snart: "Drick snart", vänta: "Vänta", passerat: "Passerat", okänt: "Inget drickfönster" };
const CURRENCIES = ["SEK", "EUR", "DKK", "NOK", "USD", "GBP", "CHF", "CZK", "HUF", "PLN", "AUD", "NZD", "ZAR", "CAD", "JPY"];
const collator = new Intl.Collator("sv");
let wines = [], ai = false, editing = null, photo = null, framed = null, fromQueue = null, drinking = null, rating = null, reading = 0;

// Text läggs alltid in som textnoder, aldrig som HTML
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== ""));
  return el;
}

// temporary: felet beror på nätet, inloggningen eller servern, så samma sak kan lyckas senare
const temporary = (error) => Object.assign(error, { temporary: true });
async function api(path, method = "GET", body, timeout = 0) {
  let res;
  const stop = new AbortController();
  const timer = timeout && setTimeout(() => stop.abort(), timeout);
  try {
    res = await fetch(`api/${path}`, {
      signal: stop.signal,
      method, body: body instanceof Blob ? body : body && JSON.stringify(body),
      headers: body && !(body instanceof Blob) ? { "Content-Type": "application/json" } : {},
    });
  } catch { clearTimeout(timer); throw temporary(Object.assign(new Error("Ingen kontakt med appen. Försök igen."), { offline: true })); }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  clearTimeout(timer);
  if (res.ok) return data;
  const detail = data?.detail;
  const text = Array.isArray(detail)
    ? (detail[0].msg.startsWith("Value error, ") ? detail[0].msg.slice(13) : `Kontrollera fältet ${FIELDS[detail[0].loc.at(-1)] ?? ""}`.trim())
    : detail ?? `Något gick fel (${res.status})`;
  throw Object.assign(new Error(text), { match: data?.match, temporary: ![400, 409, 413, 415, 422].includes(res.status) });
}
const FIELDS = { vintage: "Årgång", quantity: "Antal flaskor", drink_from: "Drick från år", drink_to: "Drick till år", date: "Datum", price: "Pris per flaska", currency: "Valuta", purchased: "Inköpsdatum", value: "Marknadsvärde", value_currency: "Valuta" };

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
// Första giltiga datumet i en text, t.ex. en inklistrad länk. Skrivs 2011-07-19 eller 20110719
function findDate(text) {
  for (const part of text.match(/\d+(-\d+)*/g) ?? []) {
    const found = /^(\d{4})-?(\d\d)-?(\d\d)$/.exec(part);
    if (!found || found[1] < "1800" || found[1] > "2200") continue;
    const date = found.slice(1).join("-"), real = new Date(`${date}T00:00:00Z`);
    if (!isNaN(real) && real.toISOString().startsWith(date)) return date; // 2011-02-30 finns inte
  }
  return "";
}
function years(w) {
  if (w.drink_from && w.drink_to) return w.drink_from === w.drink_to ? `${w.drink_to}` : `${w.drink_from}–${w.drink_to}`;
  return w.drink_from ? `från ${w.drink_from}` : w.drink_to ? `till ${w.drink_to}` : "";
}
const amount = (n, currency) => `${n.toLocaleString("sv-SE", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} ${currency}`;
const price = (w) => (w.price === null ? "" : amount(w.price, w.currency));
// Skillnaden mellan marknadsvärde och inköpspris, som "+151 SEK (+51 %)"
function change(value, cost, currency) {
  const diff = value - cost, sign = { signDisplay: "exceptZero" };
  const part = cost ? ` (${Math.round((diff / cost) * 100).toLocaleString("sv-SE", sign)} %)` : "";
  return `${Math.round(diff).toLocaleString("sv-SE", sign)} ${currency}${part}`;
}
const comparable = (w) => w.price !== null && w.value !== null && w.currency === w.value_currency;
// Systembolagets sida för vinet, om det är köpt där och numret är ifyllt
const shopUrl = (w) => {
  const number = w.store_ref.replace(/[\s-]/g, "");
  return /systembolaget/i.test(w.store) && /^\d+$/.test(number) ? `https://www.systembolaget.se/produkt/vin/${number}/` : "";
};
const shopLink = (w) => {
  const href = shopUrl(w);
  return href
    ? h("a", { href, target: "_blank", rel: "noopener noreferrer", ariaLabel: `${w.store_ref}, öppna hos Systembolaget` }, w.store_ref) : w.store_ref;
};
const picture = (w) => w.framed || w.photo
  ? h("img", { className: "pic", src: `api/photo/${w.framed || w.photo}`, alt: "", loading: "lazy" })
  : h("span", { className: "pic", ariaHidden: "true" }, (title(w)[0] || "").toUpperCase());

// --- Start ---

let loaded = false, startShown = "", mealStep = 0, mealDay = "";
const at = (w) => `${w.quantity === 1 ? "1 flaska" : `${w.quantity} flaskor`} ${full(w)}`;
const WHY = { passerat: "har passerat sitt drickfönster", snart: "bör drickas i år", nu: "är bra att dricka nu" };
// Rätterna i Passar till, och förklaringen till en av dem. Äldre texter har en gemensam förklaring,
// som bara hör till rätten om den är ensam
const dishes = (w) => w.food.split(/[,;\n](?![^(]*\))/).map((d) => d.trim().replace(/\.$/, "")).filter(Boolean);
function whyOf(w, dish) {
  const start = `${dish}: `.toLocaleLowerCase("sv"), line = w.food_why.split("\n").find((l) => l.toLocaleLowerCase("sv").startsWith(start));
  return line ? line.slice(start.length).trim() : dishes(w).length === 1 ? w.food_why : "";
}
// Rätter till det som är mest bråttom. Finns inget sådant, till det som är drickfärdigt
function meals(home) {
  const list = home.filter((w) => w.food.trim()).sort(ORDER.window);
  const late = list.filter((w) => w.status === "passerat"), year = list.filter((w) => w.status === "snart");
  const pool = late.length || year.length ? [...late, ...year] : list.filter((w) => w.status === "nu");
  const found = new Map();
  for (const w of pool) for (const dish of dishes(w)) {
    const key = dish.toLocaleLowerCase("sv");
    if (!found.has(key)) found.set(key, { dish: capital(dish), wines: [] });
    if (!found.get(key).wines.includes(w)) found.get(key).wines.push(w);
  }
  const all = [...found.values()];
  // Ett nytt förslag varje dag, bland de viner som är lika bråttom
  const first = all.filter((m) => m.wines[0].status === pool[0].status && pool.indexOf(m.wines[0]) < 5).length;
  return { all, first };
}
function showMeal(home) {
  const { all, first } = meals(home);
  if (!all.length) return $("meal").replaceChildren();
  const { dish, wines: fits } = all[(Date.parse(today()) / 864e5 % first + mealStep) % all.length];
  const why = fits.map((w) => whyOf(w, dish)).find(Boolean);
  const some = fits.slice(0, 3), reasons = [...new Set(some.map((w) => w.status))];
  const words = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} och ${list.at(-1)}` : list[0]);
  const text = words(reasons.map((r) => `${words(some.filter((w) => w.status === r).map(at))} som ${WHY[r]}`));
  $("meal").replaceChildren(h("h2", { className: "group" }, "Vad ska jag äta?"), h("div", { className: "card" },
    h("h3", {}, dish),
    h("p", {}, reasons[0] === "nu" ? `Passar bra, för du har ${text}.` : `Köp hem till det här, för du har ${text}.`),
    why ? h("p", { className: "sub" }, why) : null,
    h("div", { className: "row" },
      h("button", { type: "button", onclick: () => (fits.length > 1 ? openWines({ q: dish }) : openWine(fits[0].id)) }, fits.length > 1 ? "Visa vinerna" : "Visa vinet"),
      all.length > 1 ? h("button", { type: "button", id: "meal-next", onclick: () => { mealStep++; showMeal(home); $("meal-next").focus(); } }, "Annat förslag") : null)));
}
// Det som väntar på dig: kön, osända bilder och påbörjade anteckningar
function todo() {
  const photos = sending.filter((s) => !s.note), left = sending.filter((s) => s.note), drafts = left.filter((s) => s.draft).length;
  const n = queue.length + photos.length, rows = [], some = (k, text) => (k ? `${k} ${text}` : "");
  const list = (...texts) => texts.filter(Boolean).join(", ");
  if (n) rows.push(["queue", `${n} ${n === 1 ? "bild" : "bilder"} i kön`, list(
    some(queue.filter((q) => q.status === "klar").length, "att granska"), some(queue.filter((q) => q.status === "väntar" || q.status === "läser").length, "läses"),
    some(queue.filter((q) => q.status === "fel").length, "gick inte att läsa"),
    some(photos.filter((s) => s.ready && !s.saved && !s.error).length, "inte sparade i telefonen"),
    some(photos.filter((s) => s.error).length, "behöver rättas"), some(photos.filter((s) => s.saved && s.wait && !s.error).length, "väntar på nätet"),
    some(photos.filter((s) => !s.error && !s.wait && (s.saved || !s.ready)).length, "skickas"))]);
  const notesLeft = left.length - drafts, wrong = left.filter((s) => s.error).length;
  if (drafts) rows.push(["log", `${drafts} ${drafts === 1 ? "påbörjad anteckning" : "påbörjade anteckningar"}`, "Från Drack ute"]);
  if (notesLeft) rows.push(["log", `${notesLeft} ${notesLeft === 1 ? "anteckning" : "anteckningar"} att skicka`, wrong ? some(wrong, "behöver rättas") : "Skickas när det finns nät"]);
  return rows;
}
function showStart() {
  const home = wines.filter((w) => w.quantity > 0), rows = todo(), n = queue.length + sending.filter((s) => !s.note).length;
  $("badge").hidden = !n;
  $("badge").textContent = n || "";
  $("start-tab").ariaLabel = n ? `Start, ${n} i kön` : "Start";
  if (mealDay !== today()) { mealDay = today(); mealStep = 0; }
  const state = JSON.stringify([loaded, wines, rows, notes.length, mealDay]);
  if (state === startShown) return; // rör inte sidan i onödan, då behåller knapparna fokus
  startShown = state;
  $("todo").replaceChildren(...rows.map(([to, title, text]) => h("li", {}, h("button", { type: "button", className: "item go", onclick: () => view(to).catch((e) => toast(e.message)) },
    h("span", { className: "txt" }, h("span", { className: "title" }, title), text ? h("span", { className: "sub" }, text) : null)))));
  if (!loaded) return;
  $("find").hidden = !home.length;
  showMeal(home);

  const now = home.filter((w) => w.drink_to && w.status !== "vänta").sort(ORDER.window), soon = now.filter((w) => w.drink_to <= new Date().getFullYear() + 1);
  const shown = (soon.length ? soon : now).slice(0, 4);
  $("soon").replaceChildren(...(shown.length ? [
    h("h2", { className: "group" }, soon.length ? "Drick snart" : "Bra att dricka nu", h("button", { type: "button", className: "quiet", onclick: () => openWines({ ready: true }) }, "Visa alla")),
    h("ul", { className: "list" }, shown.map((w) => wineRow(w)))] : []));

  const thisYear = flasks(home.filter((w) => w.status === "snart")), late = flasks(home.filter((w) => w.status === "passerat"));
  $("overview").hidden = !wines.length && !notes.length;
  $("summary").replaceChildren(h("b", {}, bottles(flasks(home))),
    thisYear ? `, ${thisYear} bör drickas i år` : "", late ? `, ${late} har passerat sitt drickfönster` : "");
  $("cellar").replaceChildren(...numbers([...parts(home, GROUP, "type"), ...worthOf(home).money.filter(([k]) => k !== "Snitt per flaska")]));
  $("start-empty").textContent = home.length ? "" : "Inga flaskor hemma än. Tryck på Lägg till och fota din första etikett.";
}
// Listan med en ny sökning. Gamla filter nollställs, annars kan de dölja träffarna
function openWines({ q = "", ready = false }) {
  for (const id of ["f-type", "f-country", "f-grape", "f-status"]) $(id).value = "";
  $("q").value = q;
  $("ready").setAttribute("aria-pressed", ready);
  showHome(); // direkt, även utan nät
  view("home").catch((e) => toast(e.message));
}

// --- Viner ---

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

const flasks = (list) => list.reduce((n, w) => n + w.quantity, 0);
const parts = (list, names, key) => Object.entries(names).map(([k, label]) => [label, flasks(list.filter((w) => w[key] === k))])
  .filter(([, n]) => n).map(([label, n]) => [label, bottles(n)]);
const numbers = (rows) => rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]);
// Olika valutor räknas aldrig ihop
function worthOf(home) {
  const priced = home.filter((w) => w.price !== null), worth = home.filter((w) => w.value !== null), both = home.filter(comparable);
  const total = (list, key) => list.reduce((n, w) => n + w[key] * w.quantity, 0);
  const money = unique([...priced.map((w) => w.currency), ...worth.map((w) => w.value_currency)]).flatMap((c) => {
    const bought = priced.filter((w) => w.currency === c), now = worth.filter((w) => w.value_currency === c), pair = both.filter((w) => w.currency === c);
    const show = (n) => `${Math.round(n).toLocaleString("sv-SE")} ${c}`;
    return [
      ...(bought.length ? [["Inköpsvärde", show(total(bought, "price"))], ["Snitt per flaska", show(total(bought, "price") / flasks(bought))]] : []),
      ...(now.length ? [["Marknadsvärde", show(total(now, "value"))]] : []),
      ...(pair.length ? [["Sedan köpet", change(total(pair, "value"), total(pair, "price"), c)]] : [])];
  });
  return { priced, worth, both, money };
}
// Visar varför vinet kom med när man söker på mat (words)
const wineRow = (w, words = []) => h("li", {}, h("button", { type: "button", className: "item", onclick: () => openWine(w.id) },
  picture(w),
  h("span", { className: "txt" },
    h("span", { className: "head" }, h("span", { className: "title" }, full(w)),
      h("span", { className: "count" }, `${w.quantity}`, h("small", {}, " st"))),
    w.region || w.country ? h("span", { className: "sub" }, w.region || w.country) : null,
    w.status === "okänt" ? null : h("span", { className: "sub" }, h("span", { className: `tag ${w.status}` }, STATUS[w.status]), ` ${years(w)}`),
    words.some((x) => w.food.toLocaleLowerCase("sv").includes(x)) ? h("span", { className: "sub" }, `Passar till: ${w.food}`) : null)));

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

  $("tools").hidden = !home.length;
  $("home-empty").textContent = !home.length ? "Här är det tomt. Tryck på Lägg till och fota din första etikett."
    : !shown.length ? "Inga viner passar sökningen." : "";
  const groups = GROUPS.map((t) => [t, shown.filter((w) => w.type === t)]).filter(([, list]) => list.length);
  $("wines").replaceChildren(...groups.map(([t, list]) => h("section", {},
    h("h2", { className: "group" }, GROUP[t], h("span", {}, bottles(flasks(list)))),
    h("ul", { className: "list" }, list.map((w) => wineRow(w, words))))));
}

// --- Druckit ---

const score = (r) => (r ? `${r} av 5` : "Inget betyg");
const drunk = (t) => [t.date, t.out ? t.place || "ute" : "", score(t.rating).toLowerCase()].filter(Boolean).join(", ");
const decimal = (n) => n.toLocaleString("sv-SE", { maximumFractionDigits: 1 });
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
// Viner med betyg och vinets snitt, så att sex flaskor av samma vin inte väger sex gånger
function rated(tastings) {
  const byWine = new Map();
  for (const t of tastings) if (t.rating) byWine.set(t.wine_id, [...(byWine.get(t.wine_id) ?? []), t]);
  return wines.filter((w) => byWine.has(w.id)).map((w) => ({ w, score: mean(byWine.get(w.id).map((t) => t.rating)), last: byWine.get(w.id)[0].date }));
}

let allAgain = false;
function showAgain(tastings) {
  const same = (w) => title(w).toLocaleLowerCase("sv");
  const home = new Set(wines.filter((w) => w.quantity > 0).map(same)); // en annan årgång hemma räknas som köpt
  const list = rated(tastings).filter((r) => r.score >= 4 && !r.w.quantity && !home.has(same(r.w)))
    .sort((a, b) => b.score - a.score || b.last.localeCompare(a.last));
  const shown = allAgain ? list : list.slice(0, 5);
  $("again-list").hidden = !list.length;
  $("again-list").replaceChildren(h("h2", { className: "group" }, "Köp igen", h("span", {}, "Högt betyg, slut hemma")),
    h("ul", { className: "list" }, shown.map(({ w, score: s }) => {
      const url = shopUrl(w);
      return h("li", {}, h("button", { type: "button", className: "item", onclick: () => openWine(w.id) }, picture(w),
        h("span", { className: "txt" }, h("span", { className: "title" }, full(w)),
          h("span", { className: "sub" }, `${decimal(s)} av 5`),
          price(w) || w.store ? h("span", { className: "sub" }, [price(w), w.store].filter(Boolean).join(", ")) : null)),
        url ? h("a", { className: "buy", href: url, target: "_blank", rel: "noopener noreferrer", ariaLabel: `Köp ${full(w)} hos Systembolaget` }, "Köp") : null);
    })),
    shown.length < list.length ? h("button", { type: "button", className: "quiet", onclick: () => { allAgain = true; showAgain(tastings); } }, `Visa alla ${list.length}`) : "");
}

async function showLog() {
  const list = await api("tastings");
  showAgain(list);
  $("log-title").hidden = !list.length;
  $("log-empty").textContent = list.length || notes.length || sending.some((s) => s.note) ? "" : "Inget druckit än. Tryck på Drack en på ett vins sida så hamnar det här.";
  $("tastings").replaceChildren(...list.map((t) => h("li", {}, h("button", { type: "button", className: "item", onclick: () => openWine(t.wine_id) },
    picture(t.out_photo ? { photo: t.out_photo } : t),
    h("span", { className: "txt" },
      h("span", { className: "title" }, full(t)),
      h("span", { className: "sub" }, drunk(t)),
      t.note ? h("span", { className: "quote" }, t.note) : null)))));
}

// --- Statistik ---

async function openStats() {
  let tastings;
  try { tastings = await api("tastings"); } catch (e) { return toast(e.message); }
  const home = wines.filter((w) => w.quantity > 0);
  const section = (heading, rows, note) => h("section", {}, h("h3", {}, heading),
    rows.length ? h("dl", { className: "numbers" }, numbers(rows)) : null,
    note ? h("p", { className: "sub" }, note) : null);

  const { priced, worth, both, money } = worthOf(home);
  const without = flasks(home) - flasks(priced), unvalued = flasks(home) - flasks(worth);
  const gaps = [without ? `${bottles(without)} saknar inköpspris.` : "", worth.length && unvalued ? `${bottles(unvalued)} saknar marknadsvärde.` : "",
    both.length && flasks(both) < flasks(home) ? `Sedan köpet räknas på ${bottles(flasks(both))} som har båda i samma valuta.` : ""].filter(Boolean).join(" ");

  const cellar = tastings.filter((t) => !t.out), out = tastings.length - cellar.length + notes.length;
  const scores = [...rated(tastings), ...notes.filter((q) => q.found && q.rating).map((q) => ({ w: q.found, score: q.rating }))], year = today().slice(0, 4);
  const likes = (values) => {
    const found = new Map();
    for (const { w, score: s } of scores) for (const v of new Set(values(w).filter(Boolean).map(capital))) found.set(v, [...(found.get(v) ?? []), s]);
    return [...found].filter(([, list]) => list.length > 1).sort((a, b) => mean(b[1]) - mean(a[1]) || b[1].length - a[1].length)
      .slice(0, 5).map(([k, list]) => [k, `${decimal(mean(list))} (${list.length} viner)`]);
  };
  const taste = [["Typ", likes((w) => [w.type])], ["Land", likes((w) => [w.country])], ["Druva", likes(grapes)]].filter(([, rows]) => rows.length);

  const dialog = $("stats");
  dialog.replaceChildren(
    h("div", { className: "bar" }, h("h2", { id: "stats-title" }, "Statistik"), h("button", { type: "button", onclick: () => dialog.close() }, "Stäng")),
    h("div", { className: "body" },
      home.length ? section("Värde hemma", money, money.length ? gaps : "Fyll i pris eller marknadsvärde på dina viner så räknas värdet ut här.") : null,
      home.length ? section("Hemma", parts(home, GROUP, "type")) : null,
      home.length ? section("När de ska drickas", parts(home, STATUS, "status")) : null,
      section("Druckit", cellar.length || out ? [["Hemifrån i år", bottles(cellar.filter((t) => t.date.startsWith(year)).length)], ["Hemifrån totalt", bottles(cellar.length)],
        ...(out ? [["Ute", `${out} ${out === 1 ? "gång" : "gånger"}`]] : []),
        ...(scores.length ? [["Snittbetyg", `${decimal(mean(scores.map((r) => r.score)))} av 5`]] : [])] : [], cellar.length || out ? "" : "Inget druckit än."),
      h("section", {}, h("h3", {}, "Det här brukar du tycka om"),
        taste.map(([label, rows]) => [h("p", { className: "sub" }, label), h("dl", { className: "numbers" }, rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))]).flat(),
        h("p", { className: "sub" }, taste.length ? "Snittbetyg av 5. Bara det du har satt betyg på i minst två viner är med." : "Sätt betyg på fler viner, så syns det här vilka typer, länder och druvor du gillar bäst."))));
  dialog.showModal();
  dialog.scrollTop = 0;
}

async function refresh() {
  [wines] = await Promise.all([api("wines"), loadQueue()]);
  loaded = true;
  showStart();
  showHome();
  if (!$("log").hidden) await showLog();
}
async function view(name) {
  for (const id of ["start", "home", "log", "queue"]) $(id).hidden = id !== name;
  for (const b of document.querySelectorAll("[data-view]")) b.toggleAttribute("aria-current", b.dataset.view === (name === "queue" ? "start" : name));
  $("add").hidden = name === "queue";
  $("add-queue").hidden = name !== "queue"; // i kön fylls kön på
  document.querySelector("main").scrollTop = 0;
  await refresh();
}

// --- Kön: foton som väntar på att bli viner ---

const QUEUE = { "väntar": "Väntar på att läsas", "läser": "Läser etiketten …", klar: "Klar att granska", fel: "Gick inte att läsa" };
let queue = [], notes = [], notesShown = "", sending = [], isSending = false, queueRun = 0, queueShown = "";
async function loadQueue() {
  const run = ++queueRun;
  const list = await api("queue");
  if (run !== queueRun) return; // ett nyare svar är på väg
  queue = list.filter((q) => !q.out);
  notes = list.filter((q) => q.out);
  showQueue();
}
function showQueue() {
  showNotes();
  const photosLeft = sending.filter((s) => !s.note); // osända anteckningar visas under Vill köpa
  const count = queue.length + photosLeft.length;
  showStart();
  if (!count && !$("queue").hidden) view("start").catch((e) => toast(e.message));
  const failed = photosLeft.filter((s) => s.error).length, waiting = photosLeft.filter((s) => s.wait).length, left = photosLeft.length - failed;
  const exposed = photosLeft.filter((s) => s.ready && !s.saved && !s.error).length;
  const photos = (n) => `${n} ${n === 1 ? "bild" : "bilder"}`;
  $("queue-info").className = exposed ? "error" : "";
  $("queue-info").textContent = exposed ? `${photos(exposed)} kunde inte sparas i telefonen. Håll sidan öppen tills allt är skickat.`
    : photosLeft.some((s) => !s.ready) ? "Sparar bilderna i telefonen. Håll sidan öppen ett ögonblick."
    : waiting ? `Ingen kontakt med Home Assistant. ${photos(left)} ligger sparade i telefonen och skickas när nätet är tillbaka.`
    : left ? `Skickar bilder, ${left} kvar. De är sparade i telefonen tills de har kommit fram.`
    : failed ? `${photos(failed)} kunde inte skickas.`
    : "Tryck på ett vin för att granska och spara det, eller på bilden för att se den större.";
  const state = JSON.stringify([queue, photosLeft.map((s) => [s.url, s.error, s.wait, s.ready, s.saved, s.count])]);
  if (state === queueShown) return; // rör inte listan i onödan, då behåller knapparna fokus
  queueShown = state;
  const side = (...buttons) => h("div", { className: "side" }, buttons);
  const button = (text, onclick, className = "") => h("button", { type: "button", className, onclick }, text);
  const counter = (x, name, set) => h("div", { className: "counter", role: "group", ariaLabel: `Antal flaskor, ${name}` },
    h("button", { type: "button", ariaLabel: "En flaska mindre", disabled: x.count <= 1, onclick: () => set(x, x.count - 1) }, "−"),
    h("span", {}, `${x.count} st`),
    h("button", { type: "button", ariaLabel: "En flaska till", disabled: x.count >= 999, onclick: () => set(x, x.count + 1) }, "+"));
  $("queued").replaceChildren(
    ...queue.map((q) => h("li", {},
      h("button", { type: "button", className: "thumb", ariaLabel: `Öppna bilden${q.found ? ` av ${full(q.found)}` : ""}`, onclick: () => openViewer(`api/photo/${q.photo}`) },
        h("img", { className: "pic", src: `api/photo/${q.photo}`, alt: "" })),
      h("button", { type: "button", className: "item", disabled: q.status === "väntar" || q.status === "läser", onclick: () => openQueued(q) },
        h("span", { className: "txt" },
          h("span", { className: "title" }, q.found ? full(q.found) : "Nytt vin"),
          h("span", { className: `sub${q.status === "läser" ? " busy" : ""}` }, q.found || q.status !== "klar" ? QUEUE[q.status] : "Fyll i uppgifterna själv"),
          q.error ? h("span", { className: "sub" }, q.error) : null)),
      side(counter(q, q.found ? full(q.found) : "nytt vin", countQueued), q.status === "fel" && ai ? button("Läs igen", () => api(`queue/${q.id}/retry`, "POST").then(loadQueue).catch((e) => toast(e.message))) : null,
        button("Ta bort", () => removeQueued(q), "danger")))),
    ...photosLeft.map((s, i) => h("li", {},
      h("div", { className: "item" }, h("img", { className: "pic", src: s.url, alt: "" }),
        h("span", { className: "txt" }, h("span", { className: "title" }, s.name || `Bild ${i + 1}`),
          h("span", { className: "sub" }, s.error || (!s.ready ? "Sparas i telefonen …" : !s.saved ? "Inte sparad i telefonen"
            : s.wait ? "Sparad i telefonen, skickas när nätet är tillbaka" : "Sparad i telefonen, väntar på att skickas")))),
      side(s.error ? null : counter(s, s.name || `bild ${i + 1}`, countUnsent), s.error ? button("Försök igen", () => { s.error = ""; sendPhotos(); }) : null,
        !s.error && !s.wait ? null : button("Ta bort", () => {
          if (!confirm("Ta bort bilden? Den är inte skickad och går inte att få tillbaka.")) return;
          drop(s);
          showQueue();
        }, "danger")))));
}
// Antalet syns direkt. Ändringarna sparas i tur och ordning, så att den sista alltid gäller
let counting = Promise.resolve();
function countQueued(q, count) {
  q.count = count;
  const run = ++queueRun; // ett svar som är på väg har det gamla antalet
  showQueue();
  counting = counting.then(() => api(`queue/${q.id}`, "PUT", { count })).catch((e) => toast(`Antalet sparades inte. ${e.message}`))
    .then(() => (run === queueRun ? loadQueue().catch(() => {}) : null));
}
function countUnsent(s, count) {
  s.count = count;
  showQueue();
  counting = counting.then(async () => {
    const photo = await outbox.get(s.key);
    if (photo && !s.gone) await outbox.put({ ...photo, count: s.count });
    if (s.gone) await outbox.remove(s.key);
  }).catch((e) => console.error("Antalet kunde inte sparas i telefonen", e));
}

// Osända bilder sparas i telefonen (IndexedDB) och tas bort först när servern har bekräftat dem.
// Sidan kan laddas om när som helst, till exempel när Home Assistants app tappar nätet.
const outbox = {
  async run(mode, work) {
    const db = await new Promise((done, fail) => {
      const open = indexedDB.open("vinkallaren", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("photos", { keyPath: "key" });
      open.onsuccess = () => done(open.result);
      open.onerror = open.onblocked = () => fail(open.error ?? new Error("Lagringen är upptagen"));
    });
    try {
      return await new Promise((done, fail) => {
        const tx = db.transaction("photos", mode, { durability: "strict" }), request = work(tx.objectStore("photos"));
        tx.oncomplete = () => done(request.result); // först nu är det säkert sparat
        tx.onerror = tx.onabort = () => fail(tx.error ?? new Error("Gick inte att spara"));
      });
    } finally { db.close(); }
  },
  put: (photo) => outbox.run("readwrite", (store) => store.put(photo)),
  get: (key) => outbox.run("readonly", (store) => store.get(key)),
  keys: () => outbox.run("readonly", (store) => store.getAllKeys()),
  remove: (key) => outbox.run("readwrite", (store) => store.delete(key)),
};
const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

function unsent(key, file, name, more = {}) {
  return { key, file, name, url: file ? URL.createObjectURL(file) : "", error: "", wait: false, ready: false, saved: false, count: 1, ...more };
}
function drop(s) {
  s.gone = true;
  sending = sending.filter((x) => x !== s);
  if (s.url) URL.revokeObjectURL(s.url);
  outbox.remove(s.key).catch(() => {});
}
// Originalen sparas innan något annat görs med dem, det går fort. Förminskning och sändning kommer efter
async function addPhotos(files) {
  const added = files.map((file) => unsent(newKey(), file, file.name));
  const time = Date.now();
  sending.push(...added);
  showQueue();
  for (const [i, s] of added.entries()) {
    try {
      await outbox.put({ key: s.key, name: s.name, time: time + i, type: s.file.type, data: await s.file.arrayBuffer(), count: s.count });
      s.saved = true;
      if (s.gone) await outbox.remove(s.key); // togs bort medan den sparades
    } catch (e) {
      console.error("Bilden kunde inte sparas i telefonen", e);
      toast("Telefonen kunde inte spara bilden. Håll sidan öppen tills den är skickad.");
    }
    s.ready = true;
    showQueue();
  }
  await sendPhotos();
}
// En anteckning (Drack ute) med sin bild. draft: inte klar än och ska inte skickas.
// Skrivs i tur och ordning, så att en äldre text aldrig hamnar ovanpå en nyare
function keepNote(s) {
  clearTimeout(s.timer);
  s.timer = 0;
  return s.writing = Promise.resolve(s.writing).catch(() => {}).then(async () => {
    if (s.gone) return;
    try {
      await outbox.put({ key: s.key, name: s.name, time: s.time, type: s.file?.type, data: s.file && await s.file.arrayBuffer(),
        small: s.small, note: s.note, draft: s.draft });
      s.saved = true;
    } catch (e) { s.saved = false; throw e; }
    if (s.gone) await outbox.remove(s.key);
  });
}
async function sendNote(s) {
  let note = s.note;
  const name = `${s.key}.jpg`, sure = (done) => { if (done?.photo !== name) throw temporary(new Error("Oväntat svar")); return done; };
  sure(await api(`photo?key=${s.key}`, "POST", s.small ? s.file : await shrink(s.file), 90000));
  s.sent = sure(await api("notes", "POST", { ...note, photo: name }, 30000)).id;
  while (s.sent && !s.gone && s.note !== note) { // ändrades under tiden
    note = s.note;
    sure(await api(`notes/${s.sent}`, "PUT", note, 30000));
  }
  if (s.sent && s.gone) await api(`queue/${s.sent}`, "DELETE"); // togs bort under tiden
}
async function restorePhotos() {
  const found = [];
  for (const key of await outbox.keys()) {
    const photo = await outbox.get(key);
    if (photo && !sending.some((s) => s.key === key))
      found.push({ time: photo.time, item: unsent(key, photo.data && new Blob([photo.data], { type: photo.type }), photo.name,
        { ready: true, saved: true, count: photo.count ?? 1, time: photo.time, small: photo.small, note: photo.note, draft: photo.draft }) });
  }
  if (found.some((f) => f.item.draft)) toast("Du har en påbörjad anteckning under Druckit.");
  sending.unshift(...found.sort((a, b) => a.time - b.time).map((f) => f.item));
  await sendPhotos();
}
async function sendPhotos() {
  showQueue();
  if (isSending) return;
  isSending = true;
  for (let s; (s = sending.find((x) => x.ready && !x.draft && !x.error && !x.wait));) {
    try {
      // Nyckeln gör att samma bild aldrig hamnar två gånger i kön, även om svaret försvann på vägen
      const done = s.note ? await sendNote(s) : await api(`queue?key=${s.key}&count=${s.count}`, "POST", await shrink(s.file), 90000);
      if (!s.note && done?.photo !== `${s.key}.jpg`) throw temporary(new Error("Oväntat svar")); // t.ex. en inloggningssida
      if (done?.id && done.count !== s.count) await api(`queue/${done.id}`, "PUT", { count: s.count }); // ändrades under tiden
      drop(s);
      await loadQueue().catch(() => {});
    } catch (e) {
      if (!e.temporary) s.error = e.message;
      else for (const x of e.offline ? sending : [s]) x.wait = true; // utan nät är det ingen idé att prova resten
    }
    showQueue();
  }
  isSending = false;
}
function retrySending() {
  if (!sending.some((s) => s.wait)) return;
  for (const s of sending) s.wait = false;
  sendPhotos();
}
async function removeQueued(q) {
  if (!confirm(`Ta bort ${q.found ? `bilden av ${full(q.found)}` : "bilden"} ur kön? Det går inte att ångra.`)) return;
  try { await api(`queue/${q.id}`, "DELETE"); } catch (e) { toast(e.message); }
  await loadQueue().catch((e) => toast(e.message));
}
// Drucket ute: bildanteckningar som väntar på att vinet köps
function showNotes() {
  const left = sending.filter((s) => s.note);
  const state = JSON.stringify([notes, left.map((s) => [s.key, s.url, s.note, s.draft, s.error, s.wait, s.saved])]);
  if (state === notesShown) return;
  notesShown = state;
  $("notes-list").hidden = !notes.length && !left.length;
  if (left.length) $("log-empty").textContent = "";
  $("notes").replaceChildren(...left.toReversed().map((s) =>
    h("li", {}, h("button", { type: "button", className: "item", onclick: () => openUnsent(s) },
      s.url ? h("img", { className: "pic", src: s.url, alt: "" }) : h("span", { className: "pic", ariaHidden: "true" }),
      h("span", { className: "txt" },
        h("span", { className: "title" }, "Bildanteckning"),
        h("span", { className: "sub" }, drunk({ ...s.note, out: 1 })),
        h("span", { className: "sub" }, s.draft ? "Inte klar, tryck för att fortsätta" : s.error ? `${s.error} Tryck för att rätta.`
          : !s.saved ? "Inte sparad i telefonen" : s.wait ? "Sparad i telefonen, skickas när nätet är tillbaka" : "Sparad i telefonen, väntar på att skickas"),
        s.note.note ? h("span", { className: "quote" }, s.note.note) : null)))), ...[...notes].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map((q) =>
    h("li", {}, h("button", { type: "button", className: "item", onclick: () => openNote(q) }, picture(q),
      h("span", { className: "txt" },
        h("span", { className: "title" }, q.found ? full(q.found) : "Bildanteckning"),
        h("span", { className: "sub" }, drunk(q)),
        q.found || q.status === "klar" ? null : h("span", { className: `sub${q.status === "läser" ? " busy" : ""}` }, q.status === "fel" ? "Etiketten gick inte att läsa" : QUEUE[q.status]),
        q.note ? h("span", { className: "quote" }, q.note) : null)))));
}
function openQueued(q) {
  openEdit(null, q);
  openFrame();
}
setInterval(() => {
  const shown = !$("queue").hidden || !$("start").hidden ? queue : !$("log").hidden ? notes : [];
  if (!document.hidden && shown.some((q) => q.status === "väntar" || q.status === "läser")) loadQueue().catch(() => {});
}, 5000);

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

const GUIDE = { look: "Titta", smell: "Dofta", taste: "Smaka", serve: "Servera", try: "Prova själv" };
const spark = () => h("span", { className: "spark" });
function guideBox(w) {
  if (!w.guide) return ai ? h("button", { type: "button", className: "quiet", onclick: (e) => writeGuide(w, e.currentTarget) }, spark(), "Om vinet") : null;
  return h("details", { className: "guide" }, h("summary", { className: "quiet" }, spark(), "Om vinet"), h("p", {}, w.guide.about),
    h("dl", {}, Object.entries(GUIDE).filter(([k]) => w.guide[k]).flatMap(([k, label]) => [h("dt", {}, label), h("dd", {}, w.guide[k])])),
    h("div", { className: "source" }, h("p", { className: "sub" }, "Skrivet av AI utifrån druva, ursprung och ålder. Din flaska kan smaka annorlunda."),
      ai ? h("button", { type: "button", className: "quiet", ariaLabel: "Skriv om texten", title: "Skriv om texten", onclick: (e) => writeGuide(w, e.currentTarget) }, spark()) : null));
}
async function writeGuide(w, button) {
  const before = [...button.childNodes];
  button.disabled = true;
  button.replaceChildren("Skriver …");
  button.classList.add("busy");
  try {
    await api(`wines/${w.id}/guide`, "POST");
    if (!button.isConnected || !$("wine").open) return; // ett annat vin har öppnats
    await openWine(w.id);
    const guide = $("wine").querySelector(".guide");
    if (guide) { guide.open = true; guide.scrollIntoView(); }
  } catch (e) {
    toast(e.message);
    button.disabled = false;
    button.replaceChildren(...before);
    button.classList.remove("busy");
  }
}

async function openWine(id) {
  let w;
  try { w = await api(`wines/${id}`); } catch (e) { return toast(e.message); }
  const facts = [["Typ", capital(w.type)], ["Land", w.country], ["Region", w.region], ["Druvor", w.grapes], ["Pris", price(w)], ["Inköpsdatum", w.purchased],
    ["Marknadsvärde", w.value === null ? "" : h("span", {}, `${amount(w.value, w.value_currency)} `, h("span", { className: "when" }, `(${w.valued})`))], ["Sedan köpet", comparable(w) ? change(w.value, w.price, w.currency) : ""], ["Köpt hos", w.store], ["Artikelnummer", shopLink(w)]].filter(([, v]) => v);
  const dialog = $("wine");
  dialog.replaceChildren(
    h("div", { className: "bar" }, h("h2", { id: "wine-title" }, full(w)), h("button", { type: "button", onclick: () => dialog.close() }, "Stäng")),
    h("div", { className: "body" },
      w.photo ? zoomable(h("img", { className: "big", src: `api/photo/${w.framed || w.photo}`, alt: "Öppna vinets bild" }), `api/photo/${w.photo}`) : null,
      h("p", {}, h("b", {}, w.quantity ? `${bottles(w.quantity)} hemma` : "Inga flaskor hemma")),
      w.status === "okänt" ? null : h("div", {}, h("span", { className: `tag ${w.status}` }, STATUS[w.status]), ` ${years(w)}`,
        w.drink_estimated ? h("span", { className: "dim" }, " (uppskattat av AI)") : null, windowBar(w)),
      facts.length ? h("dl", {}, facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])) : null,
      w.food || w.food_why ? h("div", {}, h("h3", {}, "Passar till"), w.food_why.includes("\n") && dishes(w).every((d) => whyOf(w, d))
        ? h("dl", { className: "pairs" }, dishes(w).flatMap((d) => [h("dt", {}, capital(d)), h("dd", {}, whyOf(w, d))]))
        : [w.food ? h("p", { className: "note" }, w.food) : null, w.food_why ? h("p", { className: "note dim" }, w.food_why) : null]) : null,
      guideBox(w),
      w.note ? h("p", { className: "note" }, w.note) : null,
      w.tastings.length ? h("div", {}, h("h3", {}, "Druckit"), h("ul", { className: "past" }, w.tastings.map((t) =>
        h("li", {}, h("button", { type: "button", className: "item", onclick: () => openDrink(w, t) }, t.out_photo ? picture({ photo: t.out_photo }) : null, h("span", { className: "txt" },
          h("span", {}, drunk(t)), t.note ? h("span", { className: "quote" }, t.note) : null)))))) : null,
      h("div", { className: "row" },
        h("button", { type: "button", onclick: () => openEdit(w) }, "Ändra"),
        h("button", { type: "button", className: "danger", onclick: () => removeWine(w) }, "Ta bort vinet"))),
    h("div", { className: "foot" },
      h("button", { type: "button", onclick: () => more(w, 1).catch((e) => toast(e.message)) }, "En till flaska"),
      w.quantity ? h("button", { type: "button", className: "primary", onclick: () => openDrink(w) }, "Drack en") : null));
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

async function more(w, count, purchase = {}, query = "") {
  const now = await api(`wines/${w.id}/add${query}`, "POST", { count, ...purchase });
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
function showPhoto(name, fitted = null) {
  photo = name;
  framed = fitted;
  $("photo").hidden = !name;
  $("again").hidden = !(name && ai);
  $("reframe").hidden = !name;
  if (name) zoomable($("photo"), `api/photo/${name}`).src = `api/photo/${fitted || name}`; else $("photo").removeAttribute("src");
}
function readingText(text = "", kind = "") { $("reading").textContent = text; $("reading").className = kind; }

function openEdit(w, queued = null) {
  editing = w ?? null;
  fromQueue = queued;
  reading++; // ett svar som är på väg hör till ett annat formulär
  form.reset();
  options(form.elements.type, "Välj", TYPES.map((t) => [t, capital(t)]));
  const used = wines.filter((x) => x.currency).map((x) => x.currency); // senast tillagda vinet först
  const valued = wines.filter((x) => x.value_currency).map((x) => x.value_currency);
  for (const field of [form.elements.currency, form.elements.value_currency])
    options(field, "Välj", [...new Set([...CURRENCIES, ...used, ...valued])].map((c) => [c, c]));
  fill({ quantity: queued?.count ?? 1, drink_estimated: false, ...(w ?? queued?.found), currency: w?.currency || used[0] || "SEK", value_currency: w?.value_currency || valued[0] || "SEK" });
  for (const k of ["price", "value"]) if (w?.[k]) form.elements[k].value = `${w[k]}`.replace(".", ",");
  $("changes").hidden = true;
  showPhoto(w?.photo ?? (queued?.out ? null : queued?.photo) ?? null, w?.framed);
  $("many").hidden = !!(w || queued);
  if (queued?.out) readingText(`${queued.found ? "Kontrollera uppgifterna" : "Fyll i uppgifterna"} och ta gärna en ordentlig bild av flaskan.`);
  else if (queued) readingText(queued.found ? "Kontrollera uppgifterna innan du sparar." : queued.error, queued.found ? "" : "bad");
  else readingText(w || ai ? "" : "Lägg in en Bedrock-nyckel i appens inställningar så fyller AI i uppgifterna från bilden.");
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
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
  const canvas = h("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close(); // annars tar minnet slut på telefonen när många bilder skickas
  return jpeg(canvas);
}
const jpeg = (from) => new Promise((ok, no) => from.toBlob((b) => (b ? ok(b) : no(new Error("Bilden gick inte att läsa."))), "image/jpeg", 0.85));

async function usePhoto(file) {
  const run = ++reading;
  const wanted = ai && !editing; // vid ändring byts bara bilden, dina uppgifter rörs inte
  readingText(wanted ? "Läser etiketten …" : "Sparar bilden …", "busy");
  $("save").disabled = true;
  try {
    const { photo: name } = await api("photo", "POST", await shrink(file));
    if (run !== reading) return;
    showPhoto(name);
    openFrame();
    if (!wanted) return readingText();
  } catch (e) {
    if (run === reading) readingText(`${e.message} Du kan också fylla i uppgifterna själv.`, "bad");
    return;
  } finally {
    if (run === reading) $("save").disabled = false;
  }
  if (run === reading) await analyze();
}

// --- Fotomall: bilden beskärs alltid till samma format, med flaskan på samma plats ---

const canvas = $("frame-canvas"), W = canvas.width, H = canvas.height, MIN_ZOOM = 0.35, MAX_ZOOM = 6;
// x och y är bildens mittpunkt räknat från ramens, scale är ramens pixlar per bildpixel
let fit = null;
// Skalan där bilden precis täcker ramen vid en viss lutning
function cover(image, angle) {
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  return Math.max((W * cos + H * sin) / image.width, (W * sin + H * cos) / image.height);
}
const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
function drawFrame() {
  const { image, angle, full } = fit, cos = Math.cos(angle), sin = Math.sin(angle);
  const scale = fit.scale = clamp(fit.scale, full * MIN_ZOOM, full * MAX_ZOOM);
  // Ramens mitt ska alltid ligga inne i bilden, annars går den att dra bort helt
  const u = clamp(fit.x * cos + fit.y * sin, (-image.width * scale) / 2, (image.width * scale) / 2);
  const v = clamp(fit.y * cos - fit.x * sin, (-image.height * scale) / 2, (image.height * scale) / 2);
  fit.x = u * cos - v * sin;
  fit.y = u * sin + v * cos;
  $("zoom").value = Math.log(scale / full / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(W / 2 + fit.x, H / 2 + fit.y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  drawBackdrop(ctx, fit);
  ctx.drawImage(image, -image.width / 2, -image.height / 2);
}
// Fyller ut där bilden inte räcker till, med färgerna längs bildens vänstra och högra kant.
// Där syns bara bakgrunden, så flaskan lämnar ingen skugga.
function edges(image) {
  const small = h("canvas", { width: 2, height: 16 }), ctx = small.getContext("2d"), strip = image.width * 0.06;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, strip, image.height, 0, 0, 1, small.height);
  ctx.drawImage(image, image.width - strip, 0, strip, image.height, 1, 0, 1, small.height);
  return small;
}
function drawBackdrop(ctx, { image, back }) {
  const { width: w, height: t } = image, far = 4 * Math.max(w, t), n = back.height;
  ctx.drawImage(back, 0, 0, 2, 1, -far, -far, 2 * far, far - t / 2 + 2);
  ctx.drawImage(back, 0, n - 1, 2, 1, -far, t / 2 - 2, 2 * far, far);
  ctx.drawImage(back, 0, 0, 2, n, -far, -t / 2, 2 * far, t);
}
// Zoomar kring en punkt i ramen, räknat från mitten
function zoomTo(scale, px = 0, py = 0) {
  const next = clamp(scale, fit.full * MIN_ZOOM, fit.full * MAX_ZOOM), ratio = next / fit.scale;
  fit.x = px + (fit.x - px) * ratio;
  fit.y = py + (fit.y - py) * ratio;
  fit.scale = next;
}
async function openFrame() {
  const name = photo, image = new Image();
  image.src = `api/photo/${name}`;
  try { await image.decode(); } catch { return toast("Bilden gick inte att öppna."); }
  if (photo !== name || !$("edit").open) return;
  const full = cover(image, 0);
  fit = { name, image, x: 0, y: 0, full, scale: full, angle: 0, back: edges(image) };
  $("tilt").value = 0;
  $("frame-error").textContent = "";
  $("use-frame").disabled = false;
  if (!$("frame").open) $("frame").showModal();
  $("frame").scrollTop = 0;
  drawFrame();
}
$("zoom").oninput = () => { zoomTo(fit.full * MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** $("zoom").value); drawFrame(); };
$("tilt").oninput = () => {
  const filled = fit.scale >= cover(fit.image, fit.angle) * 0.999;
  fit.angle = ($("tilt").value * Math.PI) / 180;
  if (filled) zoomTo(Math.max(fit.scale, cover(fit.image, fit.angle))); // inga tomma hörn när man rätar upp
  drawFrame();
};

// Dra och nyp. move får hur mycket fingrarna flyttat sig (dx, dy) och särat på sig (ratio) kring en punkt (x, y)
function gestures(area, spot, move, doubleTap) {
  const fingers = new Map();
  let travel = 0, last = null;
  const measure = () => {
    const [a, b = a] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  area.onpointerdown = (e) => {
    area.setPointerCapture(e.pointerId);
    travel = fingers.size ? Infinity : 0;
    fingers.set(e.pointerId, spot(e));
  };
  area.onpointercancel = (e) => fingers.delete(e.pointerId);
  area.onpointerup = (e) => {
    const point = fingers.get(e.pointerId);
    if (!fingers.delete(e.pointerId) || !doubleTap) return;
    if (travel > 10) { last = null; return; }
    if (last && e.timeStamp - last.time < 350 && Math.hypot(point.x - last.x, point.y - last.y) < 40) {
      last = null;
      doubleTap(point);
    } else last = { ...point, time: e.timeStamp };
  };
  area.onpointermove = (e) => {
    if (!fingers.has(e.pointerId)) return;
    const before = measure();
    fingers.set(e.pointerId, spot(e));
    const now = measure(), dx = now.x - before.x, dy = now.y - before.y;
    travel += Math.hypot(dx, dy);
    move({ x: before.x, y: before.y, dx, dy, ratio: before.gap && now.gap ? now.gap / before.gap : 1 });
  };
  return fingers;
}

const stage = $("stage");
const fingers = gestures(stage, (e) => {
  const r = canvas.getBoundingClientRect(), k = W / r.width;
  return { x: (e.clientX - r.left) * k - W / 2, y: (e.clientY - r.top) * k - H / 2 };
}, ({ x, y, dx, dy, ratio }) => {
  if (ratio !== 1) zoomTo(fit.scale * ratio, x, y);
  fit.x += dx;
  fit.y += dy;
  drawFrame();
});
$("frame").addEventListener("close", () => fingers.clear());
$("use-frame").onclick = async () => {
  $("use-frame").disabled = true;
  $("frame-error").textContent = "";
  const { name } = fit;
  try {
    const { photo: fitted } = await api("photo", "POST", await jpeg(canvas));
    if (photo === name && $("frame").open) { showPhoto(name, fitted); $("frame").close(); }
  } catch (e) { $("frame-error").textContent = e.message; }
  finally { $("use-frame").disabled = false; }
};

// --- Bilden i helskärm ---

const look = { scale: 1, x: 0, y: 0 }, area = $("viewer-area"), big = $("viewer-image");
function drawLook() {
  // Bilden går att dra tills dess kant når rutans, aldrig längre
  const fitted = Math.min(area.clientWidth / big.naturalWidth, area.clientHeight / big.naturalHeight) || 0;
  const roomX = Math.max(0, (big.naturalWidth * fitted * look.scale - area.clientWidth) / 2);
  const roomY = Math.max(0, (big.naturalHeight * fitted * look.scale - area.clientHeight) / 2);
  look.x = clamp(look.x, -roomX, roomX);
  look.y = clamp(look.y, -roomY, roomY);
  big.style.transform = `translate(${look.x}px, ${look.y}px) scale(${look.scale})`;
}
function zoomLook(scale, x, y) {
  const next = clamp(scale, 1, 8), ratio = next / look.scale;
  look.x = x + (look.x - x) * ratio;
  look.y = y + (look.y - y) * ratio;
  look.scale = next;
}
const lookFingers = gestures(area, (e) => {
  const r = area.getBoundingClientRect();
  return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
}, ({ x, y, dx, dy, ratio }) => {
  zoomLook(look.scale * ratio, x, y);
  look.x += dx;
  look.y += dy;
  drawLook();
}, ({ x, y }) => { zoomLook(look.scale > 1 ? 1 : 3, x, y); drawLook(); });
function openViewer(src) {
  Object.assign(look, { scale: 1, x: 0, y: 0 });
  big.style.transform = "";
  big.src = src;
  $("viewer").showModal();
}
big.onerror = () => { if ($("viewer").open) { $("viewer").close(); toast("Bilden gick inte att öppna."); } };
$("viewer").addEventListener("close", () => lookFingers.clear());
window.addEventListener("resize", () => { if ($("viewer").open) drawLook(); });
// Alla bilder med data-zoom öppnas i helskärm, även med tangentbord
document.addEventListener("click", (e) => { const image = e.target.closest("[data-zoom]"); if (image) openViewer(image.dataset.zoom); });
document.addEventListener("keydown", (e) => {
  if (e.target.matches?.("img[data-zoom]") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openViewer(e.target.dataset.zoom); }
});
const zoomable = (image, src) => { image.dataset.zoom = src; image.tabIndex = 0; image.setAttribute("role", "button"); return image; };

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
  for (const k of ["price", "value"]) {
    const sum = v[k].replace(/\s/g, "").replace(",", ".");
    if (sum && !/^\d+(\.\d{1,2})?$/.test(sum)) throw new Error(`${FIELDS[k]} ska vara ett belopp, t.ex. 249 eller 249,50`);
    v[k] = sum ? Number(sum) : null;
  }
  const day = v.purchased.trim();
  v.purchased = findDate(day) || null;
  if (day && !v.purchased) throw new Error("Inköpsdatum ska skrivas som åååå-mm-dd");
  return { ...v, drink_estimated: form.elements.drink_estimated.checked, photo, framed };
}

async function save(force = false) {
  $("edit-error").textContent = "";
  $("duplicate").hidden = true;
  $("save").disabled = true;
  try {
    const body = values();
    const saved = editing ? await api(`wines/${editing.id}`, "PUT", body) : await api(`wines?force=${force}${fromQueue ? `&queue=${fromQueue.id}` : ""}`, "POST", body);
    $("edit").close();
    await refresh();
    if (editing) await openWine(saved.id);
    toast(editing ? "Ändringen är sparad" : `${full(saved)} är tillagt`);
  } catch (e) {
    if (e.match) duplicate(e.match); else $("edit-error").textContent = e.message;
  } finally { $("save").disabled = false; }
}

function duplicate(w) {
  const { quantity: count, price: cost, currency, store, store_ref, purchased, value, value_currency } = values();
  const purchase = { price: cost, currency, store, store_ref, purchased, value, value_currency };
  $("duplicate").replaceChildren(
    h("p", {}, `Du har redan ${full(w)} (${bottles(w.quantity)} hemma).${count && (cost !== null || store || store_ref || purchased || value !== null) ? " Lägger du till flaskor här sparas köpuppgifterna från det nya köpet." : ""}`),
    h("div", { className: "row" },
      count ? h("button", { type: "button", className: "primary", onclick: async () => {
        try { await more(w, count, purchase, fromQueue ? `?queue=${fromQueue.id}` : ""); $("edit").close(); } catch (e) { $("edit-error").textContent = e.message; }
      } }, `Lägg till ${bottles(count)}`) : null,
      h("button", { type: "button", onclick: () => save(true) }, "Spara som nytt vin")));
  $("duplicate").hidden = false;
  $("duplicate").scrollIntoView({ block: "center" });
}

form.onsubmit = (e) => { e.preventDefault(); save(); };
for (const input of document.querySelectorAll("#many input, #add-queue input")) input.onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  $("edit").close();
  addPhotos(files);
  if ($("queue").hidden) return view("queue").catch((err) => toast(err.message));
  $("queued").lastElementChild.scrollIntoView({ block: "nearest" }); // de nya ligger sist
};
for (const input of form.querySelectorAll("input[type=file]:not([multiple])"))
  input.onchange = () => { const [file] = input.files; input.value = ""; if (file) usePhoto(file); };
for (const k of ["drink_from", "drink_to"])
  form.elements[k].oninput = () => { form.elements.drink_estimated.checked = false; $("estimated").hidden = true; };

// --- Drick ---

function setRating(value) {
  rating = value;
  $("rating").replaceChildren(...[1, 2, 3, 4, 5].map((n) => {
    const b = h("button", { type: "button", onclick: () => { setRating(n === rating ? null : n); $("rating").children[n - 1].focus(); noteChanged(); } }, `${n}`);
    b.setAttribute("aria-pressed", n === value);
    b.setAttribute("aria-label", `${n} av 5`);
    return b;
  }));
}
// Samma ruta för en flaska hemifrån (w) och för något som dracks ute: ny, sparad (note), på ett vin (tasting)
// eller osänd (left), som bara finns i telefonen
function openDrink(w, tasting, note = null, left = null) {
  const out = !w || !!tasting?.out, old = tasting ?? note ?? left?.note;
  drinking = { w, tasting, note, out, left };
  const f = $("drink-form").elements;
  $("drink-title").textContent = old && !left?.draft ? "Ändra anteckning" : w ? "Drack en" : "Drack ute";
  $("drink-wine").textContent = w ? full(w) : note?.found ? full(note.found) : "";
  $("drink-wine").hidden = !$("drink-wine").textContent;
  f.note.value = old?.note ?? "";
  f.place.value = old?.place ?? "";
  f.date.value = old?.date ?? today();
  setRating(old?.rating ?? null);
  $("note-label").textContent = out ? "Vad drack du det till?" : "Anteckning (frivilligt)";
  $("place-label").hidden = !out;
  $("drink-pick").hidden = !!(w || note || (left && !left.draft));
  showSnap(left ? left.file && URL.createObjectURL(left.file) : out && old ? `api/photo/${note?.photo ?? tasting.out_photo}` : "");
  $("undo").hidden = !old;
  $("undo").textContent = out ? "Ta bort anteckningen" : "Ta bort och lägg tillbaka flaskan";
  $("buy").hidden = !note;
  $("note-again").hidden = !(note?.status === "fel" && ai);
  $("drink-error").textContent = "";
  $("drink").showModal();
  $("drink").scrollTop = 0;
}
const openNote = (note = null) => openDrink(null, null, note);
function openUnsent(s) {
  if (s.error) Object.assign(s, { error: "", draft: true }); // går att rätta, t.ex. med en annan bild
  openDrink(null, null, null, s);
}
// Utkastet till en ny anteckning sparas i telefonen från första bilden eller ordet
function draft() {
  if (!drinking.left) {
    drinking.left = unsent(newKey(), null, "Drack ute", { ready: true, draft: true, time: Date.now(), note: drinkValues() });
    sending.push(drinking.left);
  }
  return drinking.left;
}
function noteChanged() {
  const { w, note, left } = drinking, values = drinkValues();
  if (w || note || (left && !left.draft) || (!left && !values.note && !values.place && !values.rating)) return;
  const s = draft();
  s.note = values;
  clearTimeout(s.timer);
  s.timer = setTimeout(() => keepNote(s).catch((e) => console.error("Utkastet kunde inte sparas i telefonen", e)), 300);
}
function setPhoto(s, file, small) {
  if (s.url) URL.revokeObjectURL(s.url);
  Object.assign(s, { file, small, url: file ? URL.createObjectURL(file) : "" });
  return keepNote(s).catch((e) => console.error("Bilden kunde inte sparas i telefonen", e));
}
function showSnap(src) {
  if ($("snap").src.startsWith("blob:")) URL.revokeObjectURL($("snap").src);
  $("snap").hidden = !src;
  if (src) zoomable($("snap"), src).src = src; else $("snap").removeAttribute("src");
}
async function snap(file) {
  const now = drinking, s = draft(), old = [s.file, s.small], run = s.snapping = {};
  $("drink-error").textContent = "";
  setPhoto(s, file, false); // originalet först, förminskningen tar tid
  try {
    const blob = await shrink(file);
    if (s.gone || s.snapping !== run) return;
    setPhoto(s, blob, true);
    if (now === drinking) showSnap(URL.createObjectURL(blob));
  } catch (e) {
    if (s.gone || s.snapping !== run || !s.draft) return;
    setPhoto(s, ...old);
    if (now === drinking) $("drink-error").textContent = e.message;
  }
}
const drinkValues = () => {
  const f = $("drink-form").elements;
  return { rating, note: f.note.value, place: f.place.value, date: f.date.value || null };
};
async function saveNote() {
  const { note, left: s } = drinking;
  if (note) return api(`notes/${note.id}`, "PUT", drinkValues());
  if (!s?.file) throw new Error("Ta eller välj en bild först.");
  if (s.gone) return s.sent && api(`notes/${s.sent}`, "PUT", drinkValues()); // hann skickas medan rutan var öppen
  const old = { note: s.note, draft: s.draft };
  Object.assign(s, { note: drinkValues(), draft: false, wait: false });
  try { await keepNote(s); } catch {
    // Utan plats i telefonen får rutan vara öppen tills anteckningen har kommit fram
    s.draft = true;
    try { await sendNote(s); } catch (e) {
      if (!old.draft) Object.assign(s, old);
      throw new Error(`Telefonen kunde inte spara anteckningen. Håll rutan öppen och försök igen. ${e.message}`);
    }
    drop(s);
  }
}
// Det som har skrivits kastas bara om man säger ja
function closeDrink() {
  const s = drinking.left;
  if (s?.draft && !s.gone) {
    const { note, place, rating } = s.note;
    if ((s.file || note || place || rating) && !confirm("Kasta anteckningen? Bilden och texten går inte att få tillbaka.")) return;
    drop(s);
  }
  $("drink").close();
}
async function undo(wid, tid) {
  await api(`tastings/${tid}`, "DELETE");
  await refresh();
  if ($("wine").open) await openWine(wid);
  toast(drinking?.tasting?.id === tid && drinking.out ? "Anteckningen är borttagen" : "Flaskan är tillbaka");
}
$("drink-form").onsubmit = async (e) => {
  e.preventDefault();
  const { w, tasting, note } = drinking, body = drinkValues();
  const button = e.submitter ?? {};
  button.disabled = true;
  $("drink-error").textContent = "";
  try {
    if (!w) {
      await saveNote();
      $("drink").close();
      if (!note) {
        sendPhotos();
        toast("Sparat under Vill köpa");
        await view("log").catch(() => {}); // utan nät finns anteckningen ändå i listan
        return;
      }
      await refresh();
      return toast("Ändringen är sparad");
    }
    const t = tasting ? await api(`tastings/${tasting.id}`, "PUT", body) : await api(`wines/${w.id}/drink`, "POST", body);
    $("drink").close();
    await refresh();
    await openWine(w.id);
    toast(tasting ? "Ändringen är sparad" : w.quantity === 1 ? "Skål! Det var den sista flaskan." : `Skål! ${bottles(w.quantity - 1)} kvar.`,
      tasting ? null : () => undo(w.id, t.id));
  } catch (err) { $("drink-error").textContent = err.message; }
  finally { button.disabled = false; }
};
$("buy").onclick = async () => {
  try {
    const saved = await saveNote();
    $("drink").close();
    openEdit(null, saved);
    await loadQueue().catch(() => {}); // ändringarna ska synas även om formuläret avbryts
  } catch (e) { $("drink-error").textContent = e.message; }
};
$("note-again").onclick = async () => {
  try {
    await saveNote();
    await api(`queue/${drinking.note.id}/retry`, "POST");
    $("drink").close();
    await loadQueue();
  } catch (e) { $("drink-error").textContent = e.message; }
};
$("undo").onclick = async () => {
  if (drinking.out && !confirm("Ta bort anteckningen och bilden? Det går inte att ångra.")) return;
  const s = drinking.left, id = drinking.note?.id ?? (s?.gone && s.sent);
  try {
    if (s && !s.gone) {
      drop(s);
      $("drink").close();
      return toast("Anteckningen är borttagen");
    }
    if (id) {
      await api(`queue/${id}`, "DELETE");
      $("drink").close();
      await refresh();
      return toast("Anteckningen är borttagen");
    }
    await undo(drinking.w.id, drinking.tasting.id);
    $("drink").close();
  } catch (e) { $("drink-error").textContent = e.message; }
};

// --- Textmodell ---

let textRun = 0, textModel = null, textTimer = 0, tried = [];
async function openTexts() {
  const home = wines.filter((w) => w.quantity > 0).sort(ORDER.window);
  try { textModel = await api("text-model"); } catch (e) { return toast(e.message); }
  textRun++;
  tried = textModel.options.map((o) => ({ ...o, region: "" }));
  if (!tried.some((o) => o.id === textModel.model && o.region === textModel.region)) tried.push({ id: textModel.model, name: textModel.model, region: textModel.region });
  options($("texts-wine"), "Välj ett vin", home.map((w) => [`${w.id}`, full(w)]));
  if (!$("texts-wine").value && home.length) $("texts-wine").value = home[0].id;
  $("texts-compare").disabled = !home.length;
  $("texts-error").textContent = "";
  showTexts();
  $("texts").showModal();
  $("texts").scrollTop = 0;
}
function showTexts() {
  const inUse = (o) => o.id === textModel.model && o.region === textModel.region;
  $("texts-results").replaceChildren(...tried.map((o) => h("section", { className: "card" }, h("h3", {}, o.name),
    o.name !== o.id || o.region ? h("p", { className: "sub" }, [o.id, o.region].filter(Boolean).join(", ")) : null,
    o.busy ? h("p", { className: "sub busy" }, "Skriver …") : o.error ? h("p", { className: "sub" }, `Inte tillgänglig. ${o.error}`)
      : o.text ? h("p", { className: "note" }, o.text) : null,
    h("div", { className: "row" }, h("button", { type: "button", disabled: inUse(o) || !!o.busy || !!o.error, onclick: () => useText(o) }, inUse(o) ? "Används nu" : "Använd den här")))));
  const { left, total, failed, error } = textModel.rewrite, n = wines.filter((w) => w.quantity > 0).length;
  $("texts-rewrite").hidden = !n;
  $("texts-start").hidden = !!left;
  $("texts-stop").hidden = !left;
  $("texts-start").textContent = n === 1 ? "Skriv om texterna för mitt vin" : `Skriv om texterna för mina ${n} viner`;
  $("texts-progress").textContent = left ? `Skriver om texterna, ${total - left} av ${total} klara. Du kan stänga rutan under tiden.`
    : total ? `Klart. ${total - failed} av ${total} skrevs om.${failed ? ` Senaste felet: ${error}` : ""}` : "Skriver om Passar till, Varför det passar och Om vinet med modellen du använder nu.";
  clearTimeout(textTimer);
  if (left) textTimer = setTimeout(followTexts, 2500);
}
async function followTexts() {
  try { textModel.rewrite = (await api("text-model")).rewrite; } catch { /* provas igen */ }
  if (!textModel.rewrite.left) await refresh().catch(() => {});
  showTexts();
}
async function tryText(o) {
  const run = textRun;
  Object.assign(o, { busy: true, error: "", text: "" });
  showTexts();
  try {
    const found = await api("text-model/try", "POST", { wine: Number($("texts-wine").value), model: o.id, region: o.region });
    o.text = found.food_why;
  } catch (e) { o.error = e.message; }
  o.busy = false;
  if (run === textRun) showTexts();
}
async function useText(o) {
  try {
    textModel = await api("text-model", "PUT", { model: o.id, region: o.region });
    toast("Nya texter skrivs med den modellen");
  } catch (e) { toast(e.message); }
  showTexts();
}
$("texts-open").onclick = openTexts;
$("texts-compare").onclick = () => {
  if (!$("texts-wine").value) return;
  textRun++;
  tried = tried.map(({ id, name, region }) => ({ id, name, region })); // gamla svar som är på väg räknas inte
  for (const o of tried) tryText(o);
};
$("texts-own").onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements, id = f.model.value.trim(), region = f.region.value.trim();
  $("texts-error").textContent = !id ? "Fyll i modellens id." : !$("texts-wine").value ? "Välj ett vin att jämföra på." : "";
  if ($("texts-error").textContent) return;
  tried = tried.filter((o) => o.id !== id || o.region !== region);
  const o = { id, name: id, region };
  tried.push(o);
  tryText(o);
  $("texts-results").lastChild.scrollIntoView({ block: "center" });
};
$("texts-start").onclick = async () => {
  if (!confirm("Skriva om Passar till, Varför det passar och Om vinet? Det du själv har ändrat i de fälten skrivs över.")) return;
  try { textModel.rewrite = await api("rewrite", "POST"); } catch (e) { toast(e.message); }
  showTexts();
};
$("texts-stop").onclick = async () => {
  try { await api("rewrite", "DELETE"); textModel.rewrite = (await api("text-model")).rewrite; } catch (e) { toast(e.message); }
  showTexts();
};

// --- Knappar ---

for (const b of document.querySelectorAll("[data-view]")) b.onclick = () => view(b.dataset.view).catch((e) => toast(e.message));
for (const b of document.querySelectorAll("[data-close]")) b.onclick = () => b.closest("dialog").close();
$("edit").addEventListener("close", () => { reading++; });
$("add").onclick = () => openEdit();
$("out").onclick = () => openNote();
$("out-add").onclick = () => { $("edit").close(); openNote(); };
$("drink").addEventListener("close", () => { showSnap(""); showQueue(); });
$("drink").addEventListener("cancel", (e) => { e.preventDefault(); closeDrink(); });
$("drink").querySelector("[data-close]").onclick = closeDrink;
$("drink-form").oninput = noteChanged;
// Appen kan stängas när som helst efter att den har lagts undan
const keepNow = () => { const s = drinking?.left; if (s?.timer) keepNote(s).catch(() => {}); };
window.addEventListener("pagehide", keepNow);
document.addEventListener("visibilitychange", () => { if (document.hidden) keepNow(); });
for (const input of $("drink-pick").querySelectorAll("input"))
  input.onchange = () => { const [file] = input.files; input.value = ""; if (file) snap(file); };
$("again").onclick = analyze;
$("stats-open").onclick = openStats;
$("queue-back").onclick = () => view("start").catch((e) => toast(e.message));
$("find").onsubmit = (e) => { e.preventDefault(); $("eat").blur(); openWines({ q: $("eat").value.trim() }); $("eat").value = ""; };
const bought = form.elements.purchased;
bought.onpaste = (e) => {
  const date = findDate(e.clipboardData?.getData("text") ?? "");
  if (date) { e.preventDefault(); bought.value = date; }
};
// Bindestrecken sätts in medan man skriver sist i fältet, sifferknappsatsen saknar dem
bought.oninput = (e) => {
  const digits = bought.value.replace(/-/g, "");
  if (e.inputType !== "insertText" || bought.selectionStart !== bought.value.length || !/^\d{1,8}$/.test(digits)) return;
  bought.value = [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join("-");
};
$("reframe").onclick = openFrame;
// Sökningen byggs när man trycker, av det som står i formuläret just då
$("find-price").onclick = (e) => {
  const words = ["producer", "name", "vintage"].map((k) => form.elements[k].value.trim()).join(" ").split(/[\s/]+/).filter(Boolean);
  if (!words.length) { e.preventDefault(); $("edit-error").textContent = "Fyll i producent eller namn först."; return; }
  $("find-price").href = `https://www.wine-searcher.com/find/${words.map(encodeURIComponent).join("+")}`;
};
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
  retrySending();
});
window.addEventListener("online", retrySending);
setInterval(retrySending, 15000);

api("config").then((c) => { ai = c.ai; $("texts-open").hidden = !ai; queueShown = ""; showQueue(); }).catch(() => {});
restorePhotos().catch((e) => console.error("Osända bilder kunde inte läsas", e));
view("start").catch((e) => { $("start-empty").textContent = e.message; }).finally(repaint);
