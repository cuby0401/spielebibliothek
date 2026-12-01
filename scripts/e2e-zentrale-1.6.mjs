// Ende-zu-Ende-Test für Zentrale 1.6.0: Multiplayer und MCP-Server. Das Beispiel „Vier gewinnt“ wird als Entwurf hochgeladen und in zwei Tabs
// geöffnet (im Entwurf darf man gegen sich selbst spielen: admin1 und admin1-2). Lobby, Raum erstellen, mit Code beitreten, Raum-Karte,
// Züge über den Host, Host verlässt den Raum → der andere übernimmt mit dem Spielstand.
// Aufruf (macht scripts/e2e-alle.sh): node scripts/e2e-zentrale-1.6.mjs <ordner> <upload-passwort>
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { request as httpAnfrage } from "node:http";
import { setTimeout as warte } from "node:timers/promises";
const G = process.env.E2E_G || "http://127.0.0.1:18088", U = process.env.E2E_U || "http://upload.localhost:18090";
const DIR = process.argv[2], PW = process.argv[3];
const chrome = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [...(process.env.CHROME_BIN ? ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] : []), "--headless=new", "--remote-debugging-port=9333", `--user-data-dir=${DIR}/chrome-profil`, "--no-first-run", "about:blank"], { stdio: "ignore" });
process.on("exit", () => chrome.kill());
let ws, nr = 0; const offen = new Map(); const navigiert = []; const fehler = []; const ergebnis = []; const rahmen = new Map();   // Tab-Session → iframe-Session
const ok = (bed, text) => { ergebnis.push((bed ? "✓ " : "✗ ") + text); if (!bed) process.exitCode = 1; };
function cdp(method, params = {}, sessionId) {
  const id = ++nr; ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((ja, nein) => offen.set(id, { ja, nein }));
}
async function eval_(S, ausdruck) {
  const r = await cdp("Runtime.evaluate", { expression: ausdruck, awaitPromise: true, returnByValue: true }, S);
  if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function bis(S, ausdruck, ms = 10000) { const ende = Date.now() + ms; while (Date.now() < ende) { if (await eval_(S, ausdruck).catch(() => false)) return true; await warte(250); } return false; }
const imSpiel = (S, ausdruck) => eval_(rahmen.get(S), ausdruck);
async function bisImSpiel(S, ausdruck, ms = 10000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) { if (rahmen.get(S) && await imSpiel(S, ausdruck).catch(() => false)) return true; await warte(250); }
  return false;
}
async function tab() {
  const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
  const S = (await cdp("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  await cdp("Page.enable", {}, S); await cdp("Runtime.enable", {}, S);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `new MutationObserver(() => { for (const d of document.querySelectorAll('dialog[data-art="bestaetigen"][open]:not([data-e2e])')) {
    d.dataset.e2e = "1"; setTimeout(() => d.querySelector(".b-dialog__fuss .b-knopf--primaer, .b-dialog__fuss .b-knopf--gefahr").click(), 50); } }).observe(document, { subtree: true, childList: true, attributes: true });` }, S);
  await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, S);
  return S;
}
// MCP-Server: im Teststand unter dem Hostnamen mcp.localhost auf dem Port der Bibliothek (Caddy wählt nach dem Host-Kopf)
function mcp(pfad, { methode = "POST", body, token, form } = {}) {
  const g = new URL(G);
  const daten = form ? new URLSearchParams(form).toString() : body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((ja, nein) => {
    const r = httpAnfrage({ host: g.hostname, port: g.port, path: pfad, method: methode, headers: {
      Host: "mcp.localhost", ...(daten ? { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}) } }, (a) => {
      let t = ""; a.on("data", (c) => { t += c; }); a.on("end", () => { let j = null; try { j = JSON.parse(t); } catch { /* kein JSON */ } ja({ status: a.statusCode, json: j, kopf: a.headers }); });
    });
    r.on("error", nein);
    if (daten) r.write(daten);
    r.end();
  });
}
(async () => {
  let v = null;
  for (let i = 0; i < 60 && !v; i++) { await warte(250); v = await fetch("http://127.0.0.1:9333/json/version").then((r) => r.json()).catch(() => null); }
  if (!v) throw new Error("Chrome startet nicht");
  ws = new WebSocket(v.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && offen.has(d.id)) { const o = offen.get(d.id); offen.delete(d.id); d.error ? o.nein(new Error(d.error.message)) : o.ja(d.result); }
    if (d.method === "Runtime.exceptionThrown") fehler.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === "Page.frameRequestedNavigation") navigiert.push(d.params.url);   // Rücksprung zur „App“ (gibt es nicht wirklich)
    if (d.method === "Target.attachedToTarget" && d.params.targetInfo.type === "iframe" && d.sessionId) {
      rahmen.set(d.sessionId, d.params.sessionId);
      cdp("Runtime.enable", {}, d.params.sessionId).catch(() => {});
    }
  });

  // 1) Beispiel als Entwurf hochladen
  const A = await tab();
  await cdp("Page.navigate", { url: U + "/" }, A);
  await bis(A, `!!document.getElementById("anmeldeform")`);
  await eval_(A, `document.getElementById("passwort").value=${JSON.stringify(PW)}; document.getElementById("anmeldeform").requestSubmit(); true`);
  ok(await bis(A, `!document.getElementById("bereich").hidden`), "Upload-Seite: angemeldet");
  const zip = readFileSync(`${DIR}/vier-gewinnt.zip`).toString("base64");
  const status = await eval_(A, `(async () => { const b = Uint8Array.from(atob(${JSON.stringify(zip)}), (c) => c.charCodeAt(0));
    const fd = new FormData(); fd.append("datei", new Blob([b]), "vier-gewinnt.zip"); fd.append("neu", "Erste Version");
    return (await fetch("/api/upload/spiele/vier-gewinnt", { method: "POST", headers: { "X-Upload": "1" }, body: fd })).status; })()`);
  ok(status === 200, "Vier gewinnt als Entwurf hochgeladen");

  // 2) Tab A: Lobby, Raum erstellen
  await cdp("Page.navigate", { url: G + "/#/entwurf/admin1/vier-gewinnt" }, A);
  ok(await bis(A, `!!document.getElementById("mp-lobby")`), "Lobby erscheint statt des Spiels");
  ok(await eval_(A, `document.getElementById("mp-lobby").textContent.includes("2 Spieler")`), "Lobby nennt die Spielerzahl aus der game.json");
  ok(await eval_(A, `{ const r = document.getElementById("rahmen"); const b = r.getBoundingClientRect(), l = document.getElementById("mp-lobby").getBoundingClientRect();
    document.getElementById("buehne").hasAttribute("data-inhalt") && Math.abs(b.bottom - l.bottom) < 2 && getComputedStyle(r).backgroundColor === "rgba(0, 0, 0, 0)" }`),
    "1.6.2: Kein leerer Spielrahmen unter der Lobby");
  await eval_(A, `document.getElementById("mp-neu").click(); true`);
  ok(await bis(A, `!document.getElementById("mp-karte").hidden && /^[A-Z]{4}$/.test(document.getElementById("mp-code").textContent)`), "Raum erstellt, Raum-Karte mit Code");
  const code = await eval_(A, `document.getElementById("mp-code").textContent`);
  ok(await bisImSpiel(A, `document.getElementById("status").textContent.includes("Warte auf einen Mitspieler")`), "Spiel läuft im Raum: Host wartet auf Mitspieler");
  ok(await eval_(A, `!document.getElementById("buehne").hasAttribute("data-inhalt")`), "1.6.2: Im Raum hat das Spiel wieder den vollen Rahmen");
  // 1.6.4: Vollbild ohne Fullscreen-API (wie auf dem iPhone): der Rahmen füllt den Bildschirm, „Vollbild beenden“ holt ihn zurück
  await eval_(A, `delete Element.prototype.requestFullscreen; delete Element.prototype.webkitRequestFullscreen; document.getElementById("vollbild").click(); true`);
  ok(await bis(A, `{ const r = document.getElementById("rahmen").getBoundingClientRect(), aus = document.querySelector(".b-buehne__aus");
    document.getElementById("buehne").hasAttribute("data-vollbild") && r.top === 0 && r.left === 0 && Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - innerHeight) < 2
    && getComputedStyle(aus).display !== "none" }`), "1.6.4: Vollbild ohne Fullscreen-API füllt den Bildschirm, mit Knopf zum Beenden");
  await eval_(A, `document.querySelector(".b-buehne__aus").click(); true`);
  ok(await bis(A, `!document.getElementById("buehne").hasAttribute("data-vollbild") && getComputedStyle(document.querySelector(".b-buehne__aus")).display === "none"`),
    "1.6.4: „Vollbild beenden“ stellt die normale Ansicht wieder her");

  // 3) Tab B: mit Code beitreten
  const B = await tab();
  await cdp("Page.navigate", { url: G + "/#/entwurf/admin1/vier-gewinnt" }, B);
  ok(await bis(B, `!!document.getElementById("mp-lobby")`), "Zweiter Tab: Lobby");
  ok(await bis(B, `document.getElementById("mp-raeume").textContent.includes(${JSON.stringify(code)})`), "Zweiter Tab: Raum steht unter „Offene Räume“");
  await eval_(B, `{ const i = document.querySelector("#mp-lobby input"); i.value = ${JSON.stringify(code.toLowerCase())}; i.dispatchEvent(new Event("input")); document.getElementById("mp-beitreten").click(); } true`);
  ok(await bis(B, `document.getElementById("mp-karte").textContent.includes("(du)") && document.querySelectorAll("#mp-inhalt .b-zeile").length === 2`), "Zweiter Tab: im Raum, zwei Spieler in der Raum-Karte");
  ok(await bis(A, `document.querySelectorAll("#mp-inhalt .b-zeile").length === 2 && document.getElementById("mp-titel").textContent.includes("2/2")`), "Erster Tab sieht den Mitspieler");

  // 4) Spielen: Host startet, Züge gehen über den Host
  ok(await bisImSpiel(A, `!document.getElementById("neu").hidden`), "Host hat „Spiel starten“");
  ok(await bisImSpiel(B, `document.getElementById("neu").hidden && document.getElementById("status").textContent.includes("Host")`), "Mitspieler wartet auf den Host");
  await imSpiel(A, `document.getElementById("neu").click(); true`);
  ok(await bisImSpiel(A, `document.getElementById("status").textContent.includes("Du bist dran")`), "Host ist dran");
  ok(await bisImSpiel(B, `document.getElementById("status").textContent.includes("ist dran")`), "Mitspieler sieht, wer dran ist");
  await imSpiel(B, `document.querySelector('.feld[data-spalte="3"]').click(); true`);
  ok(await bisImSpiel(B, `document.getElementById("fehler").textContent.includes("nicht dran")`), "Zug außer der Reihe: der Host lehnt ab");
  await imSpiel(A, `document.querySelector('.feld[data-spalte="3"]').click(); true`);
  ok(await bisImSpiel(B, `document.querySelectorAll('.feld[data-farbe="0"]').length === 1 && document.getElementById("status").textContent.includes("Du bist dran")`), "Zug des Hosts kommt beim Mitspieler an");
  await imSpiel(B, `document.querySelector('.feld[data-spalte="4"]').click(); true`);
  ok(await bisImSpiel(A, `document.querySelectorAll('.feld[data-farbe="1"]').length === 1`), "Zug des Mitspielers kommt beim Host an");

  // 5) Host verlässt den Raum → B wird Host und spielt mit demselben Stand weiter
  await eval_(A, `document.getElementById("mp-verlassen").click(); true`);
  ok(await bis(A, `!!document.getElementById("mp-lobby")`), "Verlassen: zurück in der Lobby");
  ok(await bis(B, `document.getElementById("mp-karte").textContent.includes("Host") && document.querySelectorAll("#mp-inhalt .b-zeile").length === 1`), "Mitspieler ist jetzt allein und Host");
  ok(await bisImSpiel(B, `!document.getElementById("neu").hidden && document.querySelectorAll('.feld[data-farbe]').length === 2`), "Neuer Host hat den Spielstand übernommen");

  // 6) A kommt per Code zurück, B wirft A raus
  await eval_(A, `{ const i = document.querySelector("#mp-lobby input"); i.value = ${JSON.stringify(code)}; i.dispatchEvent(new Event("input")); document.getElementById("mp-beitreten").click(); } true`);
  ok(await bis(B, `document.querySelectorAll("#mp-inhalt .b-zeile").length === 2`), "Erster Tab wieder im Raum");
  ok(await bisImSpiel(A, `document.querySelectorAll('.feld[data-farbe]').length === 2`), "Zurückgekehrter Spieler bekommt den aktuellen Stand");
  await eval_(B, `document.querySelector('#mp-inhalt [aria-label$="rauswerfen"]').click(); true`);
  ok(await bis(A, `!!document.getElementById("mp-lobby")`), "Rausgeworfen: zurück in der Lobby");

  // 6b) Eine Maske (1.6.4): Kachel und „Zusammen spielen“ → Selbst hosten / Beitreten. Gruppe mit vorgewähltem Spiel, Bot dazu,
  //     „Spielen“, der Bot zieht, „Neue Runde“. Ein zweiter Tab wartet auf „Beitreten“ und sieht die neue Gruppe ohne Klick.
  await cdp("Page.navigate", { url: G + "/#/zusammen" }, B);
  ok(await bis(B, `!!document.getElementById("zusammen-beitreten") && document.getElementById("zusammen-gruppen").textContent.includes("Gerade keine offenen Gruppen")`),
    "1.6.4: „Beitreten“ zeigt: gerade keine offenen Gruppen");
  await cdp("Page.bringToFront", {}, A);
  await cdp("Page.navigate", { url: G + "/#/" }, A);
  ok(await bis(A, `!!document.getElementById("gruppe-gruenden")`), "1.6.2: Startseite hat „Zusammen spielen“");
  await eval_(A, `document.getElementById("gruppe-gruenden").click(); true`);
  ok(await bis(A, `location.hash === "#/zusammen" && !!document.getElementById("zusammen-hosten") && !!document.getElementById("zusammen-beitreten")`),
    "1.6.4: „Zusammen spielen“ fragt: Selbst hosten oder Beitreten");
  await cdp("Page.navigate", { url: G + "/#/spiel/admin1/vier-gewinnt" }, A);
  ok(await bis(A, `location.hash === "#/zusammen?spiel=" + encodeURIComponent("admin1/vier-gewinnt") && document.getElementById("zusammen-hosten").textContent.includes("Vier gewinnt")`),
    "1.6.4: Kachel eines Multiplayer-Spiels führt in dieselbe Maske, das Spiel ist genannt");
  await eval_(A, `document.getElementById("zusammen-gruenden").click(); true`);
  ok(await bis(A, `/^[A-Z]{4}$/.test((document.getElementById("gruppe-code") || {}).textContent || "") && location.hash.startsWith("#/gruppe/")`), "Gruppe gegründet, Code und Link #/gruppe/CODE");
  const gcode = await eval_(A, `document.getElementById("gruppe-code").textContent`);
  ok(await eval_(A, `location.hash === "#/gruppe/${gcode}"`), "Adresse ist der Beitrittslink");
  ok(await bis(A, `(document.getElementById("gruppe-auswahl") || {}).textContent?.includes("Ausgewählt: Vier gewinnt") && document.getElementById("gruppe-spielen").disabled
    && document.getElementById("gruppe-status").textContent.includes("Noch 1 Spieler fehlt")`), "1.6.4: Spiel aus der Kachel vorgewählt, „Spielen“ wartet auf einen zweiten Spieler");
  await cdp("Page.bringToFront", {}, B);   // die Liste frischt sich nur im sichtbaren Tab auf
  ok(await bis(B, `document.getElementById("zusammen-gruppen").textContent.includes("${gcode}")
    && document.getElementById("zusammen-gruppen").textContent.includes("„Vier gewinnt“ gewählt")`, 8000),
    "1.6.4: Wer auf „Beitreten“ wartet, sieht die neue Gruppe ohne Klick (frischt sich selbst auf)");
  await cdp("Page.navigate", { url: "about:blank" }, B);   // B tritt nicht bei – derselbe Spieler würde A den Platz wegnehmen
  await cdp("Page.bringToFront", {}, A);
  ok(await bis(A, `[...document.querySelectorAll("#gruppe-kacheln .b-kachel--aus")].some((k) => k.textContent.includes("Nur allein spielbar"))`),
    "Einzelspieler-Spiele stehen ausgegraut mit Grund da");
  ok(await eval_(A, `[...document.querySelectorAll("#gruppe-kacheln .b-kachel:not(.b-kachel--aus)")].some((k) => k.textContent.includes("Vier gewinnt") && k.textContent.includes("Ausgewählt"))`),
    "1.6.4: Vier gewinnt ist in der Liste als „Ausgewählt“ markiert");
  await eval_(A, `document.getElementById("gruppe-qr").click(); true`);
  ok(await bis(A, `{ const i = document.querySelector("#gruppe-qr-dialog img"); !!i && i.complete && i.naturalWidth > 50 }`), "1.6.4: QR-Code zum Beitreten wird angezeigt");
  await eval_(A, `document.querySelector("#gruppe-qr-dialog .b-dialog__fuss .b-knopf--primaer").click(); true`);
  ok(await bis(A, `!document.querySelector("#gruppe-qr-dialog[open]")`), "QR-Dialog schließt");
  await eval_(A, `document.getElementById("gruppe-bot").click(); true`);
  ok(await bis(A, `[...document.querySelectorAll(".b-menue__eintrag")].some((e) => e.textContent === "Mittel")`), "Bot hinzufügen: Stufen leicht/mittel/schwer");
  await eval_(A, `[...document.querySelectorAll(".b-menue__eintrag")].find((e) => e.textContent === "Mittel").click(); true`);
  ok(await bis(A, `document.querySelectorAll("#gruppe-mitglieder .b-zeile").length === 2 && document.getElementById("gruppe-mitglieder").textContent.includes("Bot 1 (Mittel)")`),
    "Bot sitzt in der Gruppe");
  ok(await bis(A, `[...document.querySelectorAll("#gruppe-kacheln .b-kachel:not(.b-kachel--aus)")].some((k) => k.textContent.includes("Vier gewinnt"))`),
    "Mit Bot passt Vier gewinnt");
  ok(await bis(A, `UI.meldungsVerlauf().some((m) => String(m.text || m).includes("Bot 1 (Mittel) ist dabei"))`), "1.6.4: Meldung, wer dazukommt");
  ok(await bis(A, `!document.getElementById("gruppe-spielen").disabled && document.getElementById("gruppe-status").textContent.includes("Alle sind bereit")`),
    "1.6.4: Mit Bot kann der Host starten, alle sind bereit");
  await eval_(A, `document.getElementById("gruppe-spielen").click(); true`);
  ok(await bis(A, `location.hash === "#/spiel/admin1/vier-gewinnt?gruppe=${gcode}" && !document.getElementById("mp-karte").hidden`, 15000), "Host tippt „Spielen“: alle wechseln ins Spiel, Adresse mit dem Code der Gruppe");
  ok(await bis(A, `document.getElementById("mp-code").textContent === "${gcode}" && document.getElementById("mp-titel").textContent.startsWith("Gruppe ${gcode}")`),
    "1.6.4: Im Spiel steht derselbe Code wie in der Gruppe – es gibt nur einen Code");
  ok(await bis(A, `!!document.getElementById("mp-gruppe-zurueck") && document.getElementById("mp-inhalt").textContent.includes("Bot 1 (Mittel)")`),
    "Raum-Karte: Bot aus der Gruppe dabei, „Zurück zur Gruppe“");
  ok(await bisImSpiel(A, `!document.getElementById("neu").hidden && document.getElementById("status").textContent.includes("starte")`), "Host kann mit dem Bot starten");
  await imSpiel(A, `document.getElementById("neu").click(); true`);
  ok(await bisImSpiel(A, `document.getElementById("status").textContent.includes("Du bist dran")`), "Spiel gegen den Bot läuft");
  await imSpiel(A, `document.querySelector('.feld[data-spalte="3"]').click(); true`);
  ok(await bisImSpiel(A, `document.querySelectorAll('.feld[data-farbe="1"]').length === 1 && document.getElementById("status").textContent.includes("Du bist dran")`, 8000),
    "Der Bot zieht von selbst (im Browser des Hosts)");
  const raum1 = await eval_(A, `Bridge.mp.raum.code`);
  await eval_(A, `document.getElementById("mp-nochmal").click(); true`);
  ok(await bis(A, `!!Bridge.mp.raum && Bridge.mp.raum.code !== ${JSON.stringify(raum1)} && location.hash === "#/spiel/admin1/vier-gewinnt?gruppe=${gcode}"
    && !document.getElementById("mp-karte").hidden && document.getElementById("mp-code").textContent === "${gcode}"
    && document.getElementById("mp-inhalt").textContent.includes("Bot 1 (Mittel)")`, 15000), "1.6.4: „Neue Runde“: frische Partie mit denselben Leuten samt Bot, Code bleibt");
  ok(await bisImSpiel(A, `!document.getElementById("neu").hidden && document.querySelectorAll('.feld[data-farbe]').length === 0`), "Neue Runde beginnt mit leerem Brett");
  await imSpiel(A, `document.getElementById("neu").click(); true`);
  ok(await bisImSpiel(A, `document.getElementById("status").textContent.includes("Du bist dran")`), "Neue Runde läuft");
  await imSpiel(A, `document.querySelector('.feld[data-spalte="2"]').click(); true`);
  ok(await bisImSpiel(A, `document.querySelectorAll('.feld[data-farbe]').length === 2`, 8000), "Zug und Antwort des Bots");
  const raum2 = await eval_(A, `Bridge.mp.raum.code`);
  await eval_(A, `document.getElementById("mp-gruppe-zurueck").click(); true`);
  ok(await bis(A, `location.hash === "#/gruppe/${gcode}" && !!document.getElementById("gruppe-zum-spiel")`), "Zurück zur Gruppe: „Ihr spielt Vier gewinnt“ mit „Zum Spiel“");
  ok(await eval_(A, `!!Bridge.mp.raum && Bridge.mp.raum.code === ${JSON.stringify(raum2)} && !!document.querySelector("#rahmen iframe")`),
    "1.6.4: Im Menü bleibt das Spiel verbunden und läuft im Hintergrund weiter");
  await cdp("Page.navigate", { url: G + "/#/" }, A);
  ok(await bis(A, `!!document.getElementById("gruppe-gruenden") && !!Bridge.mp.raum && Bridge.mp.raum.code === ${JSON.stringify(raum2)}`), "1.6.4: Auch auf der Startseite bleibt das Spiel verbunden");
  await eval_(A, `document.getElementById("gruppe-gruenden").click(); true`);
  ok(await bis(A, `location.hash === "#/gruppe/${gcode}" && !!document.getElementById("gruppe-zum-spiel")`), "Startseite → Gruppe");
  await eval_(A, `document.getElementById("gruppe-zum-spiel").click(); true`);
  ok(await bis(A, `location.hash === "#/spiel/admin1/vier-gewinnt?gruppe=${gcode}" && !document.getElementById("mp-karte").hidden`), "„Zum Spiel“ führt zurück");
  ok(await bisImSpiel(A, `document.querySelectorAll('.feld[data-farbe]').length === 2`),
    "1.6.4: Zurück im Spiel steht dieselbe Partie da (nicht neu geladen)");
  await eval_(A, `document.getElementById("mp-gruppe-zurueck").click(); true`);
  ok(await bis(A, `location.hash === "#/gruppe/${gcode}"`), "wieder in der Gruppe");
  await eval_(A, `document.getElementById("gruppe-verlassen").click(); true`);
  ok(await bis(A, `location.hash === "#/" || location.hash === ""`), "Gruppe verlassen: zurück zur Startseite");
  ok(await bis(A, `!Bridge.mp.raum && !document.querySelector("#rahmen iframe")`), "1.6.4: Mit der Gruppe endet auch das Spiel im Hintergrund");

  // 7) MCP: Schlüssel für Claude Code auf der Upload-Seite, Werkzeuge über den MCP-Server
  // Tab A nach vorn: Im Hintergrund-Tab laufen keine Animationen, Dialoge schließen dort nie fertig
  await cdp("Page.bringToFront", {}, A);
  await cdp("Page.navigate", { url: U + "/" }, A);
  ok(await bis(A, `!document.getElementById("bereich").hidden && !!document.getElementById("ki-zugang")`), "Upload-Seite: Bereich „KI-Zugang (Claude)“");
  ok(await bis(A, `document.getElementById("ki-zugang").textContent.includes("Noch keine KI verbunden")`), "Noch kein KI-Zugang");
  await eval_(A, `document.getElementById("ki-neu").click(); true`);
  ok(await bis(A, `!!document.querySelector("dialog[open] input")`), "Name für den Schlüssel wird abgefragt");
  await eval_(A, `{ const i = document.querySelector("dialog[open] input"); i.value = "E2E-Laptop"; i.dispatchEvent(new Event("input"));
    document.querySelector("dialog[open] .b-dialog__fuss .b-knopf--primaer").click(); } true`);
  const befehlDa = await bis(A, `!!document.getElementById("ki-schluessel") && document.getElementById("ki-schluessel").textContent.includes("claude mcp add")`);
  ok(befehlDa, "Befehl für Claude Code wird angezeigt" + (befehlDa ? "" : " – Meldungen: " + await eval_(A, `JSON.stringify(UI.meldungsVerlauf()) + JSON.stringify([...document.querySelectorAll("dialog")].map((d) => d.id + ":" + d.open + ":" + d.textContent.slice(0, 160)))`)));
  const befehl = await eval_(A, `document.querySelector("#ki-schluessel pre").textContent`);
  const schluessel = (befehl.match(/Bearer (sbk_[A-Za-z0-9_-]+)/) || [])[1];
  ok(!!schluessel, "Schlüssel steht im Befehl");
  await eval_(A, `document.querySelector("#ki-schluessel .b-dialog__fuss .b-knopf--primaer").click(); true`);
  ok(await bis(A, `document.getElementById("ki-zugang").textContent.includes("E2E-Laptop (Claude Code)")`), "Schlüssel steht in der Liste");
  ok((await mcp("/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status === 401, "MCP ohne Schlüssel: 401");
  const init = await mcp("/mcp", { token: schluessel, body: { jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "e2e" } } } });
  ok(init.status === 200 && init.json?.result?.serverInfo?.name === "spielebibliothek", "MCP: initialize");
  const spiele = await mcp("/mcp", { token: schluessel, body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "meine_spiele", arguments: {} } } });
  ok(spiele.json?.result?.content?.[0]?.text?.includes("vier-gewinnt"), "MCP: meine_spiele kennt den Entwurf");
  const hb = await mcp("/mcp", { token: schluessel, body: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "handbuch", arguments: { kapitel: "multiplayer" } } } });
  ok(hb.json?.result?.content?.[0]?.text?.includes("GameSave.multiplayer.spiel"), "MCP: Handbuch-Kapitel Multiplayer");

  // 8) Claude-App: Freigabe auf der Upload-Seite (OAuth)
  const reg = await mcp("/oauth/register", { body: { client_name: "Claude", redirect_uris: ["http://localhost:9/rueckweg"] } });
  ok(reg.status === 201, "OAuth: Anwendung registriert");
  const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  await cdp("Page.navigate", { url: U + "/upload/mcp-freigabe.html?" + new URLSearchParams({ client_id: reg.json.client_id, redirect_uri: "http://localhost:9/rueckweg",
    state: "e2e", code_challenge: challenge, code_challenge_method: "S256", response_type: "code" }) }, A);
  ok(await bis(A, `!!document.getElementById("mcp-erlauben") && document.body.textContent.includes("„Claude“ möchte auf deine Spiele zugreifen")`), "Freigabe-Seite fragt nach");
  await eval_(A, `document.getElementById("mcp-erlauben").click(); true`);
  let ziel = "";
  for (let i = 0; i < 40 && !ziel; i++) { await warte(250); ziel = navigiert.find((u) => u.startsWith("http://localhost:9/")) || ""; }
  const oauthCode = new URL(ziel.startsWith("http") ? ziel : "http://x/").searchParams.get("code");
  ok(!!oauthCode && new URL(ziel).searchParams.get("state") === "e2e", "Erlauben: zurück zur App mit Code");
  const tok = await mcp("/oauth/token", { form: { grant_type: "authorization_code", code: oauthCode || "", redirect_uri: "http://localhost:9/rueckweg",
    client_id: reg.json.client_id, code_verifier: verifier } });
  ok(tok.status === 200 && tok.json?.access_token, "OAuth: Code gegen Zugang getauscht");
  ok((await mcp("/mcp", { token: tok.json?.access_token, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).json?.result?.tools?.length === 7, "MCP mit dem Zugang der Claude-App");

  const ohneFehler = fehler.filter((f) => !/ResizeObserver/.test(f));
  ok(ohneFehler.length === 0, "keine JavaScript-Fehler" + (ohneFehler.length ? ": " + ohneFehler.slice(0, 3).join(" | ") : ""));
  console.log(ergebnis.join("\n"));
  chrome.kill();
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log(ergebnis.join("\n")); console.log("ABBRUCH: " + e.message); chrome.kill(); process.exit(1); });
