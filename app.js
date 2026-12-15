const app = document.getElementById("app");
const view = document.getElementById("view");

let state = null;
let draft = [];
let banner = "";
let undoId = null;
let undoLeft = 0;
let undoTimer = null;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

function localToday() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function formatDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("fr-CA", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  });
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString("fr-CA", { hour: "numeric", minute: "2-digit" });
}

function dayNum(iso) {
  return String(Number(iso.slice(8, 10)));
}

async function load() {
  const today = localToday();
  let res;
  try {
    res = await fetch("/api/progression?today=" + encodeURIComponent(today));
  } catch {
    state = null;
    banner = "Impossible de joindre tes données. Réessaie.";
    render();
    return;
  }
  if (res.status === 401 || res.status === 403) {
    state = { gate: true };
    render();
    return;
  }
  if (!res.ok) {
    state = null;
    banner = "Impossible de joindre tes données. Réessaie.";
    render();
    return;
  }
  state = await res.json();
  banner = "";
  render();
}

function render() {
  const tab = app.dataset.tab || "today";
  if (!state || state.gate || !state.today) {
    view.innerHTML = state && state.gate ? gateHtml() : bootHtml();
    return;
  }
  view.innerHTML = pageHtml(state);
  app.dataset.tab = tab;
  document.querySelectorAll(".tab").forEach((el) => {
    el.classList.toggle("on", el.dataset.tab === tab);
    el.setAttribute("aria-selected", el.dataset.tab === tab ? "true" : "false");
  });
  const fill = document.querySelector(".goalfill");
  if (fill) fill.style.transform = "scaleX(" + Math.min(1, state.todayTotal / 100) + ")";
  const max = Math.max(1, ...state.days.map((d) => d.total));
  document.querySelectorAll(".sparkbar").forEach((bar) => {
    const total = Number(bar.dataset.total || 0);
    bar.style.setProperty("--p", String(Math.round((total / max) * 100)));
  });
}

function bootHtml() {
  return '<div class="boot"><p>' + esc(banner || "Chargement…") + '</p>'
    + (banner ? '<button class="retry" type="button" data-act="reload">Réessayer <span class="arrow">→</span></button>' : "")
    + "</div>";
}

function gateHtml() {
  return '<div class="gate"><div class="kicker">100 pompes</div>'
    + "<h1>CONNECTE-TOI<br>POUR CONTINUER.</h1>"
    + '<p class="hint">Tes séances sont liées à la personne déjà connectée. Il n’y a pas de compte à créer ici.</p>'
    + '<button class="retry" type="button" data-act="reload">Réessayer <span class="arrow">→</span></button></div>';
}

function pageHtml(s) {
  const name = s.viewer && s.viewer.name ? s.viewer.name : "Toi";
  const done = s.todayTotal >= 100;
  const kicker = s.todayTotal === 0
    ? "Aujourd’hui · pas encore"
    : (done ? "Aujourd’hui · dans la banque" : "Aujourd’hui · en cours");
  const todaySessions = s.sessions.filter((row) => row.performedOn === s.today);
  const older = state.days.map((d, i) => ({ ...d, older: i < 7 }));

  return ''
    + '<header class="top"><div class="top-row"><div class="wk">'
    + '<span class="brand">100</span>'
    + '<span class="tabname title-today">Aujourd’hui</span>'
    + '<span class="tabname title-chart">Graphique</span>'
    + '<span class="tabname title-history">Historique</span>'
    + '</div><div class="who">' + esc(name) + '</div></div>'
    + '<div class="daylbl">' + esc(formatDay(s.today)) + '</div>'
    + '<div class="rule2"></div></header>'
    + (banner ? '<div class="err" role="alert">' + esc(banner) + "</div>" : "")
    + '<div class="scroller">'
    + dataCopy(s)
    + '<section class="band' + (done ? " done" : "") + '">'
    + '<div class="hero"><div class="kicker">' + kicker + "</div>"
    + '<div class="big">' + s.todayTotal + "</div>"
    + '<div class="herofoot"><div class="subhead">' + (done ? "DANS LA BANQUE." : "POMPES") + "</div>"
    + '<div class="heroact">Objectif 100</div></div>'
    + '<div class="goaltrack" aria-hidden="true"><div class="goalfill"></div></div></div>'
    + statRow(s)
    + "</section>"
    + chartPane(s, older)
    + '<div class="layout">'
    + todayPane(todaySessions)
    + historyPane(s)
    + "</div></div>"
    + undoBar()
    + '<nav class="tabs" aria-label="Sections">'
    + tabBtn("today", "Aujourd’hui")
    + tabBtn("chart", "Graphique")
    + tabBtn("history", "Historique")
    + "</nav>";
}

function statRow(s) {
  return '<div class="statrow">'
    + stat("Aujourd’hui", String(s.todayTotal))
    + stat("Jours de suite", s.streak + "<small> j</small>")
    + stat("Séances", String(s.sessionCount))
    + "</div>";
}

function stat(label, valueHtml) {
  return '<div class="stat"><div class="statlbl">' + label + '</div><div class="statval">' + valueHtml + "</div></div>";
}

function tabBtn(id, label) {
  return '<button class="tab" type="button" data-tab="' + id + '" role="tab">' + label + "</button>";
}

function todayPane(rows) {
  const chips = draft.map((n, i) =>
    '<button class="chip" type="button" data-act="drop" data-i="' + i + '" aria-label="Retirer la série de ' + n + '">' + n + " ×</button>"
  ).join("");
  const logged = rows.length
    ? '<div class="sechead"><div class="t">Déjà enregistré</div><div class="fill"></div></div><div class="logged">'
      + rows.map((row) =>
        '<div class="lrow"><div class="lsets">' + row.sets.join(" + ") + "</div>"
        + '<div class="lmeta">' + esc(formatTime(row.createdAt)) + " · " + row.total + "</div></div>"
      ).join("") + "</div>"
    : '<p class="empty">Pas encore de séance aujourd’hui. Ajoute tes séries, puis enregistre.</p>';
  return '<section class="pane pane-today">'
    + '<div class="sechead"><div class="t">Ta séance</div><div class="fill"></div></div>'
    + '<p class="hint">Une séance, plusieurs séries. Le total du jour s’additionne.</p>'
    + '<div class="addrow"><label class="sr" for="reps">Nombre de pompes dans la série</label>'
    + '<input class="reps" id="reps" inputmode="numeric" autocomplete="off" enterkeyhint="done" placeholder="Pompes">'
    + '<button class="addbtn" type="button" data-act="add" aria-label="Ajouter la série">Ajouter</button></div>'
    + '<div class="chips">' + chips + "</div>"
    + '<button class="cta" type="button" data-act="save"' + (draft.length ? "" : " disabled") + ">Enregistrer la séance <span class=\"arrow\">→</span></button>"
    + '<p class="footnote">100, c’est l’objectif. Chaque série compte, et la séance reste liée à toi.</p>'
    + logged
    + "</section>";
}

function chartPane(s, days) {
  const cols = days.map((d) => {
    const now = d.date === s.today ? " now" : "";
    const older = d.older ? " older" : "";
    return '<div class="sparkcol' + older + '"><div class="sparktrack" aria-hidden="true">'
      + '<div class="sparkbar' + now + '" data-total="' + d.total + '"></div></div>'
      + '<div class="sparkn">' + d.total + "</div>"
      + '<div class="sparkd">' + dayNum(d.date) + "</div></div>";
  }).join("");
  return '<section class="pane pane-chart" aria-label="Graphique des quatorze derniers jours">'
    + '<div class="sechead"><div class="t">Graphique</div><div class="fill"></div></div>'
    + '<p class="chartsub mobile-only">Total de pompes par jour, 7 derniers jours.</p>'
    + '<p class="chartsub desk-only">Total de pompes par jour, 14 derniers jours.</p>'
    + '<div class="spark">' + cols + "</div>"
    + '<div class="tail"></div></section>';
}

function historyPane(s) {
  const groups = [];
  for (const row of s.sessions) {
    const last = groups[groups.length - 1];
    if (!last || last.date !== row.performedOn) groups.push({ date: row.performedOn, rows: [row] });
    else last.rows.push(row);
  }
  const body = groups.length
    ? groups.map((g) => {
      const dayTotal = g.rows.reduce((n, row) => n + row.total, 0);
      return '<div class="hday">' + esc(formatDay(g.date)) + " · " + dayTotal + "</div>"
        + g.rows.map((row) =>
          '<div class="hrow"><div><div class="htime">' + esc(formatTime(row.createdAt)) + "</div>"
          + '<div class="hsets">' + row.sets.join(" + ") + "</div></div>"
          + '<div class="htotal">' + row.total + "</div></div>"
        ).join("");
    }).join("")
    : '<p class="empty">Rien encore. Ta première séance va s’afficher ici.</p>';
  return '<section class="pane pane-history">'
    + '<div class="sechead"><div class="t">Historique</div><div class="fill"></div></div>'
    + '<p class="hint">Tes séances, de la plus récente à la plus ancienne.</p>'
    + body
    + '<div class="tail"></div></section>';
}

function dataCopy(s) {
  const warning = s.showBackupWarning
    ? '<p class="warntext">La plateforme ne documente pas de sauvegarde. Exporte tes données régulièrement.</p>'
      + '<button class="dismiss" type="button" data-act="dismiss-backup">Compris</button>'
    : "";
  return '<section class="datacopy" aria-label="Copie de tes données">'
    + warning
    + '<div class="exports">'
    + '<button class="exportbtn" type="button" data-act="export" data-format="json">Exporter JSON</button>'
    + '<button class="exportbtn" type="button" data-act="export" data-format="csv">Exporter CSV</button>'
    + "</div></section>";
}

function undoBar() {
  if (!undoId || undoLeft <= 0) return "";
  return '<div class="undobar"><div class="undotxt">Séance enregistrée. Mauvaise touche?</div>'
    + '<button class="undobtn" type="button" data-act="undo">Annuler (' + undoLeft + "s)</button></div>";
}

function addDraft() {
  const input = document.getElementById("reps");
  const n = Number(input && input.value);
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    banner = "Entre un nombre de pompes entre 1 et 300.";
    render();
    const again = document.getElementById("reps");
    if (again) again.focus();
    return;
  }
  draft.push(n);
  banner = "";
  render();
  const again = document.getElementById("reps");
  if (again) again.focus();
}

const JSON_HEADERS = { "content-type": "application/json" };

async function save() {
  if (!draft.length || !state) return;
  const sets = draft.slice();
  const res = await fetch("/api/seances", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ sets, performedOn: state.today }),
  });
  if (!res.ok) {
    banner = "La séance n’a pas été enregistrée. Réessaie.";
    render();
    return;
  }
  const payload = await res.json();
  draft = [];
  undoId = payload.session && payload.session.id;
  startUndo();
  await load();
}

function startUndo() {
  clearInterval(undoTimer);
  undoLeft = 10;
  undoTimer = setInterval(() => {
    undoLeft -= 1;
    const btn = document.querySelector("[data-act=undo]");
    if (undoLeft <= 0 || !btn) {
      clearInterval(undoTimer);
      undoId = null;
      undoLeft = 0;
      if (state) render();
      return;
    }
    btn.textContent = "Annuler (" + undoLeft + "s)";
  }, 1000);
}

async function dismissBackup() {
  const res = await fetch("/api/avertissement", {
    method: "POST",
    headers: JSON_HEADERS,
    body: "{}",
  });
  if (!res.ok) {
    banner = "L’avertissement n’a pas pu être enregistré. Réessaie.";
    render();
    return;
  }
  if (state) state.showBackupWarning = false;
  banner = "";
  render();
}

async function download(format) {
  const res = await fetch("/api/export?format=" + encodeURIComponent(format));
  if (!res.ok) {
    banner = "L’export a échoué. Réessaie.";
    render();
    return;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = format === "csv" ? "pompes.csv" : "pompes.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function undo() {
  if (!undoId) return;
  const id = undoId;
  clearInterval(undoTimer);
  undoId = null;
  undoLeft = 0;
  await fetch("/api/seances/" + id, { method: "DELETE", headers: JSON_HEADERS });
  await load();
}

app.addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (tab) {
    app.dataset.tab = tab.dataset.tab;
    document.querySelectorAll(".tab").forEach((el) => {
      el.classList.toggle("on", el.dataset.tab === tab.dataset.tab);
      el.setAttribute("aria-selected", el.dataset.tab === tab.dataset.tab ? "true" : "false");
    });
    return;
  }
  const act = e.target.closest("[data-act]");
  if (!act) return;
  if (act.dataset.act === "add") addDraft();
  if (act.dataset.act === "save") save();
  if (act.dataset.act === "undo") undo();
  if (act.dataset.act === "reload") load();
  if (act.dataset.act === "dismiss-backup") dismissBackup();
  if (act.dataset.act === "export") download(act.dataset.format);
  if (act.dataset.act === "drop") {
    draft.splice(Number(act.dataset.i), 1);
    banner = "";
    render();
  }
});

app.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "reps") {
    e.preventDefault();
    addDraft();
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

load();
