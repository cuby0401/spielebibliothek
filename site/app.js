// Spielebibliothek – Bibliotheksseite
// Spezifikation: privater Vault des Besitzers → Architektur/Bibliotheksseite
//
// Spielliste kommt aus GET /api/games, Spiele laufen auf play.cuby0401.uk (E14),
// Speichern läuft über lib/bridge.js.
//
// Oberfläche (11.11.2026, E85): ausschließlich aus den UI-Bausteinen (site/ui/, docs/ui-bausteine.md).
// Keine eigenen Knöpfe, Felder, Dialoge oder Klassen – fehlt etwas, kommt zuerst ein neuer Baustein dazu.
//
// Sicherheit: Alles aus game.json ist fremder Inhalt → nur per textContent einsetzen (UI.* macht das).
"use strict";

const ID_MUSTER = /^[a-z0-9][a-z0-9_-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const el = (id) => document.getElementById(id);
let spiele = [];
let aktuellesSpiel = null;
let geparkt = null;   // Spiel einer Gruppe, das im Hintergrund weiterläuft, während man im Menü ist (1.6.4): Spiel-ID
let ichSelbst = null;
let ich = { player: null, uploader: false, admin: false };
let einstellungen = { sortierung: "alphabetisch", favoriten: [], grossansicht: false, bestenliste: true };
const seiten = {};   // Unterseiten (konto.js): name → async (container) => {}
let letzteRoute = "#/";   // wohin „Zurück“ einer Unterseite führt
let suche = "", tagFilter = null;   // Suche und Kategorien in der Übersicht (Zentrale 1.2.0)
let profilName = null;              // für #/profil/<name>
let antragNr = null;                // für #/antrag/<id> (Zentrale 1.3.1)
let antragZurueck = "#/";           // Zurück in der Anfrage: dorthin, wo man herkam
let bisherigeRoute = "";
const idPfad = (id) => id.split("/").map(encodeURIComponent).join("/");
// 1.4.1: In der Bibliothek steht der Anzeigename (falls gesetzt), Links und Admin-Panel bleiben beim Benutzernamen
const anzeige = (name) => (ich.namen && ich.namen[name]) || name;
// 1.5.0: wo es darauf ankommt, wer wirklich dahinter steckt (Anfragen), steht das Handle dabei
const anzeigeMitHandle = (name) => anzeige(name) === name ? "@" + name : `${anzeige(name)} (@${name})`;

async function einstellungenSpeichern(aenderung) {
	Object.assign(einstellungen, aenderung);
	try { einstellungen = await Bridge.json("PUT", "/api/einstellungen", aenderung); }
	catch (e) { if (!(e instanceof Bridge.SitzungAbgelaufen)) meldung("Einstellung nicht gespeichert: " + e.message, "fehler"); }
}

const zahl = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 });
const dezimal = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Formate für Bestenlisten-Werte (game.json: format "zahl" | "dezimal" | "zeit" | "text")
function formatieren(wert, format) {
	if (wert === undefined || wert === null) return "–";
	if (format === "text") return String(wert);
	if (typeof wert !== "number") return String(wert);
	if (format === "dezimal") return dezimal.format(wert);
	if (format === "zeit") { // Millisekunden → m:ss,z bzw. h:mm:ss
		const ms = Math.max(0, Math.round(wert));
		const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
		const zw = (n) => String(n).padStart(2, "0");
		return h ? `${h}:${zw(m)}:${zw(s)}` : `${m}:${zw(s)},${Math.floor(ms / 100) % 10}`;
	}
	return zahl.format(wert);
}

// Meldungen: eine Art für alles (UI.meldung, unten in der Mitte). art "fehler" bleibt bis zum Schließen, "bleibt" ebenso.
function meldung(text, art = "") {
	if (!text) return;
	UI.meldung(text, { art: art === "fehler" ? "fehler" : art === "erfolg" ? "erfolg" : "info", dauer: art === "bleibt" ? 0 : undefined });
}

// ---------- Gerüst: Kopfleiste, Bänder, Fußzeile ----------
const TESTSERVER = "https://test.cuby0401.uk";   // Probe = Testserver (1.4.0, E76)
// Konto-Bereich (Zentrale 1.4.0): diese Seiten bekommen die Seitenleiste (Handy: oben zum Wischen)
const KONTO_SEITEN = [
	{ name: "profil", text: "Profil", ikon: "benutzer" },
	{ name: "meine-spiele", text: "Meine Spiele", ikon: "spiel", rolle: "entwickler" },
	{ name: "spielstaende", text: "Meine Spielstände", ikon: "ordner" },
	{ name: "antraege", text: "Anfragen", ikon: "nachricht" },
	{ name: "einstellungen", text: "Einstellungen", ikon: "einstellungen" },
	{ name: "sicherheit", text: "Sicherheit", ikon: "schild" },
];
const darfSeite = (s) => !s.rolle || (s.rolle === "entwickler" && (ich.uploader || ich.admin));
// Weitere Ziele (Admin-Panel, Tester-Panel), passend zur Rolle
function weitereZiele() {
	const z = [];
	if (ich.admin) z.push({ text: "Admin-Panel", ikon: "schild", href: "/admin/" });
	// Tester-Panel (1.4.0, E76): auf dem Testserver für alle, live für die Rolle Tester (dann auf dem Testserver)
	if (ich.probe || ich.design) z.push({ text: "Tester-Panel", ikon: "test", href: "/tester/" });
	else if (ich.tester) z.push({ text: "Tester-Panel", ikon: "test", href: TESTSERVER + "/tester/", extern: true });
	return z;
}

function geruestBauen() {
	const upload = UI.knopf({ art: "leise", text: "Hochladen", ikon: "hochladen", href: "https://upload.cuby0401.uk", id: "upload-link" });
	upload.target = "_blank"; upload.rel = "noopener"; upload.hidden = true;
	const glockeKnopf = UI.knopf({ art: "leise", nurIkon: true, ikon: "glocke", label: "Meldungen", id: "glocke-knopf" });
	glockeKnopf.append(UI.h("span", { class: "b-zahl", id: "glocke-zahl", hidden: true }));
	const glocke = UI.menue({ ausloeser: glockeKnopf, id: "glocke-liste", label: "Meldungen", breit: true, inhalt: UI.h("div", { id: "glocke-inhalt" }),
		onoeffnen: glockeGeoeffnet });
	glocke.id = "glocke"; glocke.hidden = true;
	const hilfe = UI.knopf({ art: "leise", nurIkon: true, ikon: "hilfe", label: "Hilfe", href: "/hilfe/", id: "hilfe-link" });
	const admin = UI.knopf({ art: "leise", text: "Admin", ikon: "schild", href: "/admin/", id: "admin-link" });
	admin.hidden = true;
	const ort = el("kopf-ort");
	ort.replaceWith(UI.kopfleiste({ id: "kopf", marke: { text: "Spielebibliothek", href: "#/" }, rechts: [upload, glocke, hilfe, admin, UI.h("span", { id: "konto-ort" })] }));

	el("baender").append(
		UI.band({ id: "probe-band", art: "warnung", versteckt: true, text: "Probe-Zentrale – eine Kopie zum Testen. Nichts hier ist live, alle Änderungen bleiben hier." }),
		UI.band({ id: "ansicht-band", art: "akzent", versteckt: true, ikon: "auge",
			aktion: UI.knopf({ art: "standard", groesse: "s", text: "Ansicht beenden", id: "ansicht-ende" }) }),
		UI.band({ id: "abgelaufen", art: "warnung", versteckt: true, text: "Deine Anmeldung ist abgelaufen. Du kannst weiterspielen – dein Fortschritt wird auf diesem Gerät gesichert und nach der nächsten Anmeldung automatisch übertragen.",
			aktion: UI.knopf({ art: "primaer", groesse: "s", text: "Jetzt neu anmelden", onclick: () => location.reload() }) }));
	el("ansicht-band-text").id = "ansicht-text";

	el("fuss-ort").replaceWith(UI.fusszeile({ rechtsId: "zentrale-version",
		links: [{ text: "Hilfe", href: "/hilfe/" }, { text: "Entwickler-Handbuch", href: "/handbuch/" }, { text: "Fehler melden / Idee", href: "#/antraege" }] }));

	spielansichtBauen();
}

// Konto-Menü oben rechts (Bild + Name): alle Konto-Seiten, Admin/Tester, Hilfe, Abmelden – gleich wie im Admin-Panel
function kontoMenueEinrichten() {
	const knopf = UI.knopf({ art: "leise", text: anzeige(ich.player), id: "menue-knopf", titel: "Mein Konto (@" + ich.player + ")" });
	const avatar = UI.avatar({ name: ich.anzeigename || ich.player, groesse: "s" });
	avatar.id = "avatar";
	knopf.prepend(avatar);
	const name = knopf.querySelector(".b-knopf__text"); name.id = "benutzer"; name.title = "@" + ich.player;
	const eintraege = [{ titel: ich.anzeigename ? `${ich.anzeigename} (@${ich.player})` : "@" + ich.player }];
	for (const s of KONTO_SEITEN) if (darfSeite(s)) eintraege.push({ text: s.text, ikon: s.ikon, href: "#/" + s.name });
	const weitere = weitereZiele();
	if (weitere.length) eintraege.push("trenner", ...weitere.map((z) => ({ ...z, rechts: z.extern ? "↗" : undefined })));
	eintraege.push("trenner", { text: "Hilfe", ikon: "hilfe", href: "/hilfe/" }, { text: "Abmelden", ikon: "abmelden", href: "/cdn-cgi/access/logout", gefahr: true });
	el("konto-ort").replaceWith(UI.menue({ ausloeser: knopf, id: "konto-menue", label: "Konto", eintraege }));
	el("admin-link").hidden = !ich.admin;
	// Band oben, solange eine Rolle simuliert wird (gestartet im Admin-Panel → Übersicht)
	if (ich.ansicht) {
		el("ansicht-text").textContent = `Du siehst die Bibliothek als ${ich.ansicht === "spieler" ? "Spieler" : "Entwickler"} – so wie Kollegen mit dieser Rolle. Spielstände und Favoriten bleiben deine.`;
		el("ansicht-band").hidden = false;
		el("ansicht-ende").onclick = () => ansichtWechseln(null);
	}
}

function ansichtWechseln(rolle) {
	Bridge.ansicht = rolle;
	// Beenden: zurück an die Stelle im Admin-Panel, an der die Ansicht gestartet wurde (1.3.0)
	let zurueck = null;
	try { zurueck = JSON.parse(sessionStorage.getItem("ansicht-zurueck") || "null"); sessionStorage.removeItem("ansicht-zurueck"); } catch { /* egal */ }
	if (!rolle && zurueck && typeof zurueck.url === "string" && zurueck.url.startsWith("/admin/")) {
		try { sessionStorage.setItem("admin-scroll", String(zurueck.y || 0)); } catch { /* egal */ }
		location.href = zurueck.url;
		return;
	}
	location.hash = "#/";
	location.reload();
}

// ---------- Übersicht / Startseite in Reihen (Phase 2, Besitzer 10.11.2026: Startseite selbst anordnen) ----------
// Reihenfolge: Favoriten, dann empfohlene Spiele, dann nach gewählter Sortierung
function sortiert(liste) {
	const fav = new Set(einstellungen.favoriten);
	const nach = {
		alphabetisch: (a, b) => a.title.localeCompare(b.title, "de"),
		zuletzt: (a, b) => (b.zuletztGespielt || "").localeCompare(a.zuletztGespielt || "") || a.title.localeCompare(b.title, "de"),
		neu: (a, b) => (b.geaendert || "").localeCompare(a.geaendert || ""),
		meistgespielt: (a, b) => (b.spielzeit || 0) - (a.spielzeit || 0) || a.title.localeCompare(b.title, "de"),
	}[einstellungen.sortierung] || ((a, b) => a.title.localeCompare(b.title, "de"));
	return liste.slice().sort((a, b) => (fav.has(b.id) - fav.has(a.id)) || (b.hervorgehoben - a.hervorgehoben) || nach(a, b));
}

// Daumen hoch – im Spiel und auf der Kachel. Eigene Spiele und „Ansicht als …“: nur Anzeige.
function daumenEigenschaften(spiel) {
	const eigen = spiel.author === ich.player;
	return {
		gesperrt: eigen || !!ich.ansicht,
		text: (spiel.daumen ? String(spiel.daumen) : "") + (eigen ? (spiel.daumen ? " · " : "") + "eigenes Spiel" : ""),
		titel: eigen ? "Eigene Spiele kann man nicht bewerten – die Zahl zeigt die Daumen der anderen"
			: ich.ansicht ? "In der Ansicht als … wird nicht bewertet"
			: spiel.meinDaumen ? "Daumen zurücknehmen" : "Daumen hoch – zeigt dem Entwickler, dass dir das Spiel gefällt",
	};
}
async function daumenUmschalten(spiel) {
	try {
		const d = await Bridge.json("PUT", "/api/daumen/" + idPfad(spiel.id), { an: !spiel.meinDaumen });
		spiel.meinDaumen = d.an;
		spiel.daumen = d.daumen;
	} catch (e) {
		if (!(e instanceof Bridge.SitzungAbgelaufen)) meldung("Daumen nicht gespeichert: " + e.message, "fehler");
	}
}
function daumenKnopf(spiel, { klein, beiWechsel }) {
	const d = daumenEigenschaften(spiel);
	const k = UI.knopf({ art: "leise", groesse: klein ? "s" : undefined, ikon: "daumen", text: klein ? (spiel.daumen ? String(spiel.daumen) : "") : d.text,
		deaktiviert: d.gesperrt, titel: d.titel, onclick: async (ev) => { ev.stopPropagation(); await daumenUmschalten(spiel); beiWechsel(); } });
	k.title = d.titel;
	if (!k.textContent) k.setAttribute("aria-label", d.titel);
	k.dataset.daumen = "";
	k.setAttribute("aria-pressed", String(!!spiel.meinDaumen));
	return k;
}

// „Aktualisiert“: neue Version seit dem letzten Öffnen bzw. Spielen – nur bei Spielen, die man kennt, höchstens 30 Tage
const versionsZeit = (spiel) => (spiel.neu && spiel.neu.zeit) || spiel.geaendert;
function aktualisiert(spiel) {
	const neu = Date.parse(versionsZeit(spiel) || "");
	const basis = Date.parse((einstellungen.gesehen || {})[spiel.id] || spiel.zuletztGespielt || "");
	if (!neu || !basis) return false;
	return neu > basis && Date.now() - neu < 30 * 864e5;
}
function alsGesehenMerken(spiel) {
	const zeit = versionsZeit(spiel);
	if (!zeit) return;
	einstellungen.gesehen = { ...(einstellungen.gesehen || {}), [spiel.id]: zeit };
	Bridge.json("PUT", "/api/einstellungen", { gesehen: { [spiel.id]: zeit } })
		.then((d) => { einstellungen.gesehen = d.gesehen; })
		.catch(() => { /* nur eine Marke – nicht schlimm */ });
}

function spielPfad(id) {
	return Bridge.PLAY + "/play/" + id.split("/").map(encodeURIComponent).join("/") + "/";
}

function kachel(spiel) {
	const marken = [];
	if (spiel.spielDerWoche) marken.push({ text: "Spiel der Woche", art: "warnung", ikon: "stern" });
	if (spiel.offline) marken.push({ text: "offline", art: "gefahr" });
	if (spiel.versteckt) marken.push({ text: "ausgeblendet", art: "gefahr" });
	else if (spiel.hervorgehoben) marken.push({ text: "Empfohlen", art: "akzent" });
	if (aktualisiert(spiel)) marken.push({ text: "Aktualisiert", art: "info" });
	const bild = spiel.vorschau || (spiel.thumbnail ? spielPfad(spiel.id) + spiel.thumbnail.split("/").map(encodeURIComponent).join("/") : null);
	const untertitel = "von " + anzeige(spiel.author) + (spiel.meineSpielzeit >= 60 ? " · du: " + dauer(spiel.meineSpielzeit) : "");
	const k = UI.spielkachel({
		titel: spiel.title, untertitel, beschreibung: spiel.warning ? "⚠ " + spiel.warning : spiel.description, bild, marken, spielId: spiel.id,
		href: spiel.complete ? "#/spiel/" + spiel.id : null, deaktiviert: spiel.complete ? false : "Unvollständig – index.html fehlt",
		favorit: einstellungen.favoriten.includes(spiel.id),
		onfavorit: async (an) => {
			const fav = new Set(einstellungen.favoriten);
			an ? fav.add(spiel.id) : fav.delete(spiel.id);
			await einstellungenSpeichern({ favoriten: [...fav] });
			uebersichtZeigen();
		},
		fuss: [daumenKnopf(spiel, { klein: true, beiWechsel: uebersichtZeigen })],
	});
	const img = k.querySelector(".b-kachel__bild img");
	if (img) img.addEventListener("error", () => { img.replaceWith(UI.ikon("spiel", { groesse: "xl" })); });
	return k;
}

// Die Bereiche der Startseite; Reihenfolge und Sichtbarkeit aus Einstellungen → Startseite
const ABSCHNITT_NAMEN = { weiterspielen: "Weiterspielen", favoriten: "Favoriten", neu: "Neu in der Bibliothek", "spiel-der-woche": "Spiel der Woche", alle: "Alle Spiele" };
let sdwDaten = null;

function werkzeugleiste(sichtbar) {
	const alleTags = [...new Set(sichtbar.flatMap((s) => s.tags || []))].sort((a, b) => a.localeCompare(b, "de"));
	if (tagFilter && !alleTags.includes(tagFilter)) tagFilter = null;
	const such = UI.suche({ id: "suche", platzhalter: "Spiele suchen …", label: "Spiele suchen", wert: suche,
		verzoegerung: 120, oninput: (w) => { suche = w; inhaltZeigen(); } });
	const tags = UI.leiste(alleTags.map((t) => UI.marke({ text: t, an: t === tagFilter, onclick: (ev) => {
		tagFilter = tagFilter === t ? null : t;
		for (const m of ev.currentTarget.parentElement.children) m.setAttribute("aria-pressed", String(m.textContent === tagFilter));
		inhaltZeigen();
	} })), { id: "tag-filter" });
	const sort = UI.auswahl({ id: "sortierung", wert: einstellungen.sortierung,
		optionen: [["alphabetisch", "Alphabetisch"], ["zuletzt", "Zuletzt gespielt"], ["neu", "Neueste zuerst"], ["meistgespielt", "Meistgespielt"]],
		onchange: async (w) => { await einstellungenSpeichern({ sortierung: w }); inhaltZeigen(); } });
	sort.eingabe.setAttribute("aria-label", "Spiele sortieren");
	// Gruppe (1.6.2): zusammen mehrere Multiplayer-Spiele hintereinander – wer schon in einer ist, kommt zurück hinein
	const g = Bridge.gruppe.raum;
	const gruppe = UI.knopf({ art: "standard", ikon: "personen", text: g ? `Gruppe ${g.code}` : "Zusammen spielen", id: "gruppe-gruenden",
		href: g ? `#/gruppe/${g.code}` : "#/zusammen" });
	return UI.stapel([UI.leiste([such, UI.leiste([gruppe, sort])], { verteilt: true }), alleTags.length ? tags : null], { abstand: "s" });
}

function uebersichtZeigen() {
	const ue = el("uebersicht");
	const fokus = document.activeElement && document.activeElement.id === "suche";
	const sichtbar = spiele.filter((s) => !s.testspiel);   // Testspiele (Admin-Panel) erscheinen nie in der Übersicht
	if (!sichtbar.length) {
		ue.replaceChildren(UI.leer({ ikon: "spiel", titel: "Noch keine Spiele", text: ich.uploader ? "Lade das erste Spiel hoch – es erscheint dann hier." : "Sobald jemand ein Spiel hochlädt, erscheint es hier." }));
		return;
	}
	ue.replaceChildren(werkzeugleiste(sichtbar), UI.h("div", { id: "startseite", class: "b-stapel b-stapel--l" }));
	inhaltZeigen();
	if (fokus) { const s = el("suche"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}

function inhaltZeigen() {
	const ziel = el("startseite");
	if (!ziel) return;
	const sichtbar = spiele.filter((s) => !s.testspiel);
	const q = suche.trim().toLowerCase();
	// Suche oder Kategorie aktiv: nur die Treffer, ohne Reihen
	if (q || tagFilter) {
		const treffer = sichtbar.filter((s) => (!tagFilter || (s.tags || []).includes(tagFilter)) &&
			(!q || [s.title, s.description, s.author, anzeige(s.author), ...(s.tags || [])].join(" ").toLowerCase().includes(q)));
		ziel.replaceChildren(UI.abschnitt({ titel: treffer.length === 1 ? "1 Spiel gefunden" : `${treffer.length} Spiele gefunden`,
			inhalt: treffer.length ? UI.raster(sortiert(treffer).map(kachel), { id: "kacheln" })
				: UI.leer({ klein: true, ikon: "suche", titel: "Keine Spiele gefunden", text: "Anderer Suchbegriff oder Kategorie abwählen." }) }));
		return;
	}
	const abschnitte = ((einstellungen.startseite || {}).abschnitte || Object.keys(ABSCHNITT_NAMEN).map((id) => ({ id, sichtbar: true })));
	const teile = [];
	// „Alle Spiele“ steht immer ganz unten und ist nicht einstellbar (Admin-Test 13.11.2026) – auch wenn ältere Einstellungen es verschoben oder ausgeblendet haben
	for (const a of abschnitte) {
		if (a.sichtbar === false || a.id === "alle") continue;
		const t = abschnittBauen(a.id, sichtbar);
		if (t) teile.push(t);
	}
	teile.push(abschnittBauen("alle", sichtbar));
	ziel.replaceChildren(...teile);
}

function abschnittBauen(id, sichtbar) {
	const titel = ABSCHNITT_NAMEN[id];
	const spielbar = sichtbar.filter((s) => s.complete);
	if (id === "weiterspielen") {
		const l = spielbar.filter((s) => s.zuletztGespielt).sort((a, b) => b.zuletztGespielt.localeCompare(a.zuletztGespielt)).slice(0, 12);
		return l.length ? UI.abschnitt({ id: "reihe-weiterspielen", titel, inhalt: UI.reihe(l.map(kachel)) }) : null;
	}
	if (id === "favoriten") {
		const fav = new Set(einstellungen.favoriten);
		const l = sortiert(sichtbar.filter((s) => fav.has(s.id)));
		return l.length ? UI.abschnitt({ id: "reihe-favoriten", titel, inhalt: UI.reihe(l.map(kachel)) }) : null;
	}
	if (id === "neu") {
		const l = sichtbar.filter((s) => s.geaendert && Date.now() - Date.parse(s.geaendert) < 60 * 864e5)
			.sort((a, b) => b.geaendert.localeCompare(a.geaendert)).slice(0, 12);
		return l.length ? UI.abschnitt({ id: "reihe-neu", titel, untertitel: "Neue Spiele und Updates der letzten zwei Monate", inhalt: UI.reihe(l.map(kachel)) }) : null;
	}
	if (id === "spiel-der-woche") return sdwDaten ? sdwKarte(sdwDaten) : null;
	if (id === "alle") {
		return UI.abschnitt({ id: "reihe-alle", titel, untertitel: sichtbar.length === 1 ? "1 Spiel" : `${sichtbar.length} Spiele`,
			inhalt: UI.raster(sortiert(sichtbar).map(kachel), { id: "kacheln" }) });
	}
	return null;
}

// ---------- Spiel der Woche (Zentrale 1.2.0) ----------
async function sdwLaden() {
	try { sdwDaten = await Bridge.json("GET", "/api/spiel-der-woche"); } catch { sdwDaten = null; }
	if (!el("uebersicht").hidden) inhaltZeigen();
}
function sdwKarte(d) {
	const tage = Math.max(0, Math.ceil((Date.parse(d.ende) - Date.now()) / 864e5));
	const top = d.bestenliste.slice(0, 3).map((e, i) => ({ platz: i + 1, name: anzeige(e.player), werte: [formatieren(e.score, d.format)] }));
	return UI.karte({ id: "sdw", titel: "Spiel der Woche: " + d.title, untertitel: `Noch ${tage} ${tage === 1 ? "Tag" : "Tage"} · eigene Bestenliste nur für diese Woche`,
		aktionen: [UI.knopf({ art: "primaer", text: "Jetzt spielen", ikon: "spielen", href: "#/spiel/" + d.id })],
		inhalt: top.length ? UI.rangliste({ eintraege: top, label: "Bestenliste dieser Woche" }) : UI.text("Noch keine Einträge diese Woche.", { art: "leise" }) });
}

// ---------- Spielansicht ----------
function spielansichtBauen() {
	const zurueck = UI.h("a", { class: "b-seite__zurueck", id: "spiel-zurueck", href: "#/" }, UI.ikon("winkel-links"), UI.h("span", { id: "spiel-zurueck-text", text: "Übersicht" }));
	const version = UI.marke({ text: "v", onclick: () => {} });
	version.id = "version-knopf"; version.hidden = true; version.title = "Versionsverlauf anzeigen";
	const vollbild = UI.knopf({ art: "standard", text: "Vollbild", ikon: "vollbild", id: "vollbild", onclick: () => {
		el("buehne").vollbild(true);   // iPhone: Ersatz-Vollbild (1.6.4)
	} });
	const season = UI.auswahl({ id: "bl-season", label: "Season", optionen: [], onchange: (w) => {
		const spiel = spiele.find((s) => s.id === aktuellesSpiel);
		if (spiel) bestenlisteZeigen(spiel, w === "woche" ? "woche" : +w);
	} });
	season.id = "bl-season-wahl"; season.hidden = true;
	const bestenliste = UI.karte({ id: "bestenliste", titel: "Bestenliste", inhalt: [season, UI.h("div", { id: "bl-liste" }), UI.text("", { id: "bl-hinweis", art: "leise" })] });
	bestenliste.querySelector(".b-karte__titel").id = "bl-titel";
	const erfolge = UI.karte({ id: "erfolge", titel: "Erfolge", inhalt: UI.h("div", { id: "erfolge-liste" }) });
	erfolge.querySelector(".b-karte__titel").id = "erfolge-titel";
	erfolge.hidden = true;
	// Multiplayer (1.6.0): Raum-Karte über der Bestenliste, nur im Raum sichtbar
	const raum = UI.karte({ id: "mp-karte", titel: "Raum", inhalt: UI.h("div", { id: "mp-inhalt" }) });
	raum.querySelector(".b-karte__titel").id = "mp-titel";
	raum.hidden = true;
	const buehne = UI.buehne({ id: "buehne", rahmenId: "rahmen", seiteLabel: "Raum, Bestenliste und Erfolge", seite: [raum, bestenliste, erfolge] });
	el("spielansicht").append(
		UI.h("div", { class: "b-seite__kopf" }, zurueck,
			UI.h("div", { class: "b-seite__titelzeile" },
				UI.h("div", { class: "b-leiste" }, UI.h("h1", { class: "b-seite__titel", id: "spieltitel" }), version),
				UI.h("div", { class: "b-seite__aktionen", id: "spiel-aktionen" }, UI.h("span", { id: "daumen-ort" }), vollbild))),
		UI.h("div", { id: "entwurf-hinweis", hidden: true }),
		UI.h("div", { id: "neu-hinweis", hidden: true }),
		UI.h("div", { id: "versionen-panel", hidden: true }),
		buehne);
}

async function bestenlisteZeigen(spiel, season) {
	if (season === undefined && spiel.spielDerWoche) season = "woche";   // Spiel der Woche: Wochen-Bestenliste zuerst
	const liste = el("bl-liste");
	const hinweis = el("bl-hinweis");
	el("bl-titel").textContent = "Bestenliste";
	el("bl-season-wahl").hidden = true;
	if (!spiel.leaderboard || !spiel.leaderboard.enabled) {
		liste.replaceChildren();
		hinweis.textContent = "Dieses Spiel hat keine Bestenliste.";
		return;
	}
	let d;
	try {
		d = await Bridge.bestenliste(spiel.id, season);
	} catch (e) {
		if (!(e instanceof Bridge.SitzungAbgelaufen)) hinweis.textContent = "Bestenliste nicht verfügbar.";
		return;
	}
	if (aktuellesSpiel !== spiel.id) return; // inzwischen anderes Spiel offen

	el("bl-titel").textContent = (d.woche ? "Diese Woche" : "Bestenliste") + (d.rangiertNach === "score" ? " · " + d.label : "");
	if (d.seasons.length > 1 || d.spielDerWoche || d.woche) {
		const optionen = d.seasons.slice().reverse().map((s) => [String(s), s === d.currentSeason ? s + " (aktuell)" : String(s)]);
		if (d.spielDerWoche || d.woche) optionen.unshift(["woche", "Diese Woche"]);
		const wahl = el("bl-season");
		wahl.replaceChildren(...optionen.map(([w, t]) => UI.h("option", { value: w, text: t })));
		wahl.value = d.woche ? "woche" : String(d.season);
		el("bl-season-wahl").hidden = false;
	}
	// Spalten: eigener Rangwert/Zusatzwerte aus der game.json, sonst nur der Score
	const spalten = d.rangiertNach === "score"
		? [{ key: "score", label: d.label, format: d.format }, ...d.spalten]
		: d.spalten;
	const rangKey = d.rangiertNach === "score" ? "score" : d.rangiertNach;
	liste.replaceChildren(UI.rangliste({
		label: "Bestenliste", spalten: spalten.map((s) => ({ titel: s.label })), rang: Math.max(0, spalten.findIndex((s) => s.key === rangKey)),
		eintraege: d.entries.map((e) => ({
			platz: e.rank, name: anzeige(e.player), ich: e.player === ichSelbst,
			href: e.player.includes("~") ? null : "#/profil/" + encodeURIComponent(e.player), titel: "Profil von " + anzeigeMitHandle(e.player),
			werte: spalten.map((s) => formatieren(s.key === "score" ? e.score : e.werte?.[s.key], s.format)),
		})),
	}));
	hinweis.textContent = d.entries.length ? "" : d.woche ? "Diese Woche noch keine Einträge – sei die oder der Erste!"
		: (d.season === d.currentSeason ? "Noch keine Einträge – sei die oder der Erste!" : "In dieser Season gab es keine Einträge.");
}

// Versionsnummer neben dem Titel, Klick zeigt den Versionsverlauf (E35)
const ART_TEXT = { major: "Großes Update", minor: "Kleines Update", patch: "Patch / Hotfix", rollback: "Zurückgesetzt" };
function versionZeigen(spiel, entwurf) {
	const k = el("version-knopf"), panel = el("versionen-panel");
	panel.hidden = true;
	k.hidden = !!entwurf || !spiel.version;
	if (k.hidden) return;
	k.querySelector("span").textContent = "v" + spiel.version;
	k.onclick = async () => {
		if (!panel.hidden) { panel.hidden = true; k.setAttribute("aria-pressed", "false"); return; }
		panel.replaceChildren(UI.laden({ klein: true }));
		panel.hidden = false; k.setAttribute("aria-pressed", "true");
		try {
			const d = await Bridge.json("GET", "/api/versionen/" + idPfad(spiel.id));
			panel.replaceChildren(UI.karte({ titel: "Versionsverlauf", flach: true, inhalt: d.releases.length
				? UI.liste(d.releases.map((r) => ({ titel: `${r.version} · ${ART_TEXT[r.art] || ""}`, text: r.aenderungen.join(" · "),
					rechts: new Date(r.zeit).toLocaleDateString("de-DE") })), { ohneRahmen: true })
				: UI.text("Noch kein Verlauf.", { art: "leise" }) }));
		} catch (e) {
			if (!(e instanceof Bridge.SitzungAbgelaufen)) panel.replaceChildren(UI.hinweis({ art: "warnung", text: "Versionsverlauf nicht verfügbar." }));
		}
	};
}

function daumenZeigen(spiel, entwurf) {
	const ort = el("daumen-ort");
	if (entwurf) { ort.replaceChildren(); return; }
	const k = daumenKnopf(spiel, { beiWechsel: () => daumenZeigen(spiel, false) });
	k.id = "daumen";
	ort.replaceChildren(k);
}

// ---------- Spielzeit (Zentrale 1.2.0): nur solange der Tab sichtbar ist ----------
let zeit = null;   // { id, summe (ms), seit (ms oder null), neu }
function zeitStart(id) { zeitStop(); zeit = { id, summe: 0, seit: document.visibilityState === "visible" ? Date.now() : null, neu: true }; }
function zeitSenden(mindestens) {
	if (!zeit) return;
	const ms = zeit.summe + (zeit.seit ? Date.now() - zeit.seit : 0);
	if (ms < mindestens) return;
	const daten = { sekunden: Math.max(1, Math.min(120, Math.round(ms / 1000))), neu: zeit.neu };
	const id = zeit.id;
	zeit.summe = 0; zeit.neu = false; if (zeit.seit) zeit.seit = Date.now();
	Bridge.json("POST", "/api/spielzeit/" + idPfad(id), daten).catch(() => {});
}
function zeitStop() { zeitSenden(5000); zeit = null; }
document.addEventListener("visibilitychange", () => {
	if (!zeit) return;
	if (document.visibilityState === "hidden") { zeit.summe += zeit.seit ? Date.now() - zeit.seit : 0; zeit.seit = null; }
	else zeit.seit = Date.now();
});
setInterval(() => zeitSenden(30000), 60000);

// ---------- Erfolge im Spiel (Zentrale 1.2.0) ----------
async function erfolgeZeigen(spiel) {
	const box = el("erfolge");
	if (!spiel.erfolgeAnzahl) { box.hidden = true; return; }
	try {
		const liste = await Bridge.json("GET", "/api/erfolge/" + idPfad(spiel.id));
		if (aktuellesSpiel !== spiel.id) return;
		const frei = liste.filter((e) => e.freigeschaltet).length;
		el("erfolge-titel").textContent = `Erfolge ${frei}/${liste.length}`;
		el("erfolge-liste").replaceChildren(UI.liste(liste.map((e) => ({ ikon: e.freigeschaltet ? "pokal" : "schloss", titel: e.titel, text: e.beschreibung || "",
			klasse: e.freigeschaltet ? "" : "b-zeile--aus" })), { ohneRahmen: true, label: "Erfolge" }));
		box.hidden = false;
	} catch { box.hidden = true; }
}

// Spiel verlassen. Das Spiel einer Gruppe läuft dabei im Hintergrund weiter und bleibt mit dem Raum verbunden (1.6.4): Wer ins
// Menü geht, trennt sonst die anderen – beim Host sogar das ganze Spiel, weil sein Browser die Regeln rechnet. Endgültig endet es
// erst mit „Raum verlassen“, „Gruppe verlassen“, dem nächsten Spiel der Gruppe oder wenn der Host das Spiel beendet.
function spielBeenden(endgueltig = false) {
	if (aktuellesSpiel === null) {
		if (endgueltig && geparkt !== null) { geparkt = null; Bridge.beenden(); el("rahmen").replaceChildren(); }
		return;
	}
	zeitStop();
	mpLobbyStoppen();
	el("mp-karte").hidden = true;
	const r = Bridge.mp.raum, g = Bridge.gruppe.raum;
	if (!endgueltig && r && r.gruppe && g && g.code === r.gruppe) {
		geparkt = aktuellesSpiel;
		aktuellesSpiel = null;
		return;
	}
	aktuellesSpiel = null;
	geparkt = null;
	Bridge.beenden();
	el("rahmen").replaceChildren(); // laufendes Spiel beenden
}

function zeigeUebersicht() {
	spielBeenden();
	el("spielansicht").hidden = true;
	el("seite").hidden = true;
	el("uebersicht").hidden = false;
	document.title = titelVorsilbe() + "Spielebibliothek";
	uebersichtZeigen();
}

const titelVorsilbe = () => ich.design ? "🎨 " : ich.probe ? "🧪 " : "";

async function zeigeSeite(name) {
	spielBeenden();
	el("uebersicht").hidden = true;
	el("spielansicht").hidden = true;
	const seite = el("seite");
	seite.hidden = false;
	seite.replaceChildren();
	seite.classList.remove("b-seite--schmal");   // auch eine Anfrage nutzt die volle Breite (Besitzer, 13.11.2026)
	window.scrollTo(0, 0);
	// Konto-Seiten mit Seitenleiste – fremde Profile nicht (die gehören nicht zum eigenen Konto)
	const eigenesProfil = profilName === ich.player || profilName === `${ich.player}~${ich.ansicht}`;
	const konto = KONTO_SEITEN.some((s) => s.name === name) && (name !== "profil" || eigenesProfil);
	let ziel = seite;
	if (konto) {
		const leiste = UI.seitenleiste({ label: "Konto", aktiv: name, gruppen: [
			{ titel: "Konto", eintraege: KONTO_SEITEN.filter(darfSeite).map((s) => ({ id: s.name, text: s.text, ikon: s.ikon, href: "#/" + s.name })) },
			{ titel: "Weitere", eintraege: [...weitereZiele().map((z, i) => ({ id: "w" + i, text: z.text, ikon: z.ikon, href: z.href })),
				{ id: "abmelden", text: "Abmelden", ikon: "abmelden", href: "/cdn-cgi/access/logout" }] },
		] });
		leiste.id = "konto-leiste";
		ziel = UI.h("div", { class: "b-bereich__inhalt", id: "konto-inhalt" });
		seite.append(UI.h("div", { class: "b-bereich" }, leiste, ziel));
	}
	try { await seiten[name](ziel); }
	catch (e) { if (!(e instanceof Bridge.SitzungAbgelaufen)) meldung(e.message, "fehler"); }
	// „Zurück“ über die Überschrift der Unterseite – außer im Konto-Bereich (dort gibt es die Seitenleiste)
	const titel = ziel.querySelector("h1");
	if (titel && !titel.classList.contains("b-seite__titel")) titel.classList.add("b-seite__titel");
	if (!konto || name === "antrag") {
		const zurueck = UI.h("a", { class: "b-seite__zurueck", id: "seite-zurueck", href: name === "antrag" ? antragZurueck : letzteRoute },
			UI.ikon("winkel-links"), UI.h("span", { text: name === "antrag" ? "Zurück" : letzteRoute.startsWith("#/spiel/") ? "Zurück zum Spiel" : "Übersicht" }));
		if (titel) titel.before(zurueck); else ziel.prepend(zurueck);
	}
	document.title = titelVorsilbe() + (titel ? titel.textContent + " – " : "") + "Spielebibliothek";
}

// Upload-Seite (für „Zurück zum Hochladen“ im Entwurf, 1.3.1) – Adresse aus dem Link in der Kopfleiste
const uploadAdresse = () => (el("upload-link").getAttribute("href") || "").replace(/\/+$/, "");

async function zeigeSpiel(id, entwurfSpiel, eigenerOrdner = null, raumCode = null, gruppenCode = null) {
	const spiel = entwurfSpiel || spiele.find((s) => s.id === id && s.complete);
	if (!spiel) {
		location.hash = "#/";
		return;
	}
	// Spiel einer Gruppe (1.6.4): Adresse und Anzeige tragen nur den Code der Gruppe, der Raum des Spiels kommt aus der Gruppe
	let weiter = false;   // geparktes Spiel derselben Runde: nur wieder zeigen, nicht neu starten
	if (gruppenCode && spiel.multiplayer && !entwurfSpiel) {
		const mr = Bridge.mp.raum, gr0 = Bridge.gruppe.raum;
		weiter = geparkt === spiel.id && !!mr && !!gr0 && gr0.code === gruppenCode && !!gr0.aktuell && gr0.aktuell.code === mr.code;
		if (!weiter) {
			spielBeenden(true);
			let g = Bridge.gruppe.raum;
			if (!g || g.code !== gruppenCode) {
				if (g) Bridge.gruppe.senden({ t: "verlassen" });   // andere Gruppe per Link geöffnet: die alte richtig verlassen
				const adresse = location.hash;
				try { g = await gruppeVerbinden({ code: gruppenCode }); } catch (e) {
					meldung(e.message, "fehler");
					if (location.hash === adresse) location.replace("#/zusammen");
					return;
				}
				if (location.hash !== adresse) return;   // inzwischen woanders hin (z. B. die Gruppe hat schon ins Spiel geschickt)
				g = Bridge.gruppe.raum || g;
			}
			if (!g.aktuell || g.aktuell.spiel !== spiel.id) { location.replace(`#/gruppe/${g.code}`); return; }   // Runde vorbei oder anderes Spiel
			gruppeSpielGesehen = g.aktuell.code;
			raumCode = g.aktuell.code;
		}
	}
	// Eine Maske (1.6.4): Multiplayer-Spiele gehen über „Zusammen spielen“ (Selbst hosten oder Beitreten), das Spiel ist vorgewählt.
	// Wer schon in einer Gruppe ist, kommt in die Gruppe; als Host wird das Spiel dort gleich vorgewählt. Entwürfe behalten die Lobby.
	if (spiel.multiplayer && !entwurfSpiel && !raumCode && !weiter) {
		const g = Bridge.gruppe.raum;
		if (g) {
			if (g.host === g.ich && !g.aktuell) Bridge.gruppe.senden({ t: "waehlen", spiel: spiel.id });
			location.replace(`#/gruppe/${g.code}`);
		} else location.replace(`#/zusammen?spiel=${encodeURIComponent(spiel.id)}`);
		return;
	}
	if (!weiter) spielBeenden(true);   // anderes Spiel: das bisherige (auch eines im Hintergrund) endet
	const eh = el("entwurf-hinweis");
	eh.hidden = !entwurfSpiel && !spiel.offline;
	if (!entwurfSpiel && spiel.offline) {
		eh.replaceChildren(UI.hinweis({ art: "warnung", titel: "Offline", text: "Andere Spieler sehen dieses Spiel gerade nicht." + (spiel.offlineGrund ? " Grund: " + spiel.offlineGrund : "") +
			" Wieder online stellen: Konto → Meine Spiele." }));
	}
	if (entwurfSpiel) {
		const text = (spiel.spielstaendeKopiert ? "Dein Spielstand wurde als Kopie übernommen. " : "Dein Spielstand im Entwurf ist getrennt vom echten. ") +
			"Bestenlisten-Einträge werden erst nach dem Veröffentlichen gespeichert.";
		eh.replaceChildren(UI.hinweis({ art: "warnung", titel: "Entwurf – nur du siehst ihn", text,
			aktion: eigenerOrdner ? UI.knopf({ art: "primaer", groesse: "s", text: "Zurück zum Hochladen und veröffentlichen", href: `${uploadAdresse()}/#spiel-${encodeURIComponent(eigenerOrdner)}` })
				: UI.text("Veröffentlichen auf der Upload-Seite.", { art: "klein" }) }));
	}
	// Zurück: im eigenen Entwurf zurück zur Upload-Seite (dort wird veröffentlicht), sonst zur Übersicht
	el("spiel-zurueck").href = eigenerOrdner ? `${uploadAdresse()}/#spiel-${encodeURIComponent(eigenerOrdner)}` : entwurfSpiel ? "#/meine-spiele" : "#/";
	el("spiel-zurueck-text").textContent = eigenerOrdner ? "Zurück zum Hochladen" : entwurfSpiel ? "Meine Spiele" : "Übersicht";
	const zeigeNeu = !entwurfSpiel && aktualisiert(spiel) && spiel.neu;
	const nh = el("neu-hinweis");
	nh.hidden = !zeigeNeu;
	if (zeigeNeu) nh.replaceChildren(UI.hinweis({ art: "akzent", schliessbar: true, onschliessen: () => { nh.hidden = true; },
		titel: spiel.version ? `Neu in Version ${spiel.version}` : "Neu in dieser Version", text: spiel.neu.text }));
	if (!entwurfSpiel) alsGesehenMerken(spiel);
	daumenZeigen(spiel, entwurfSpiel);
	versionZeigen(spiel, entwurfSpiel);
	el("erfolge").hidden = true;
	aktuellesSpiel = spiel.id;
	bestenlisteZeigen(spiel);
	el("spieltitel").textContent = spiel.title + (entwurfSpiel ? " (Entwurf)" : "");
	el("uebersicht").hidden = true;
	el("seite").hidden = true;
	el("spielansicht").hidden = false;
	el("buehne").gross(einstellungen.grossansicht);
	el("buehne").ohneSeite(einstellungen.bestenliste === false);
	document.title = titelVorsilbe() + spiel.title + (entwurfSpiel ? " (Entwurf)" : "") + " – Spielebibliothek";
	erfolgeZeigen(spiel);
	if (!entwurfSpiel) zeitStart(spiel.id);
	el("mp-karte").hidden = true;
	el("buehne").inhalt(false);
	if (weiter) {   // aus dem Menü zurück ins laufende Spiel der Gruppe: Verbindung und Spiel sind noch da (1.6.4)
		geparkt = null;
		mpAnbinden(spiel);
		const f = el("rahmen").querySelector("iframe");
		if (f) f.focus();
		return;
	}
	if (spiel.multiplayer) { mpLobby(spiel, raumCode); return; }   // erst Lobby, dann Spiel (1.6.0)
	try {
		const iframe = await Bridge.starten(spiel, el("rahmen"));
		iframe.focus();
	} catch (e) {
		if (!(e instanceof Bridge.SitzungAbgelaufen)) {
			el("rahmen").replaceChildren();
			meldung("Das Spiel konnte nicht gestartet werden: " + e.message, "fehler");
			location.hash = "#/";
		}
	}
}

// Entwurf testen (nur Entwickler selbst und Admin – der Server prüft)
async function zeigeEntwurf(user, ordner) {
	try {
		const d = await Bridge.json("POST", `/api/entwickler/entwurf/${encodeURIComponent(user)}/${encodeURIComponent(ordner)}`);
		await zeigeSpiel(d.id, d, user === ich.player ? ordner : null);
	} catch (e) {
		if (!(e instanceof Bridge.SitzungAbgelaufen)) { meldung("Entwurf nicht verfügbar: " + e.message, "fehler"); location.hash = "#/"; }
	}
}

function route() {
	if (el("buehne")) el("buehne").vollbild(false);   // Vollbild endet beim Verlassen des Spiels
	const vorher = bisherigeRoute;
	bisherigeRoute = location.hash;
	const ent = location.hash.match(/^#\/entwurf\/([a-z0-9][a-z0-9_-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/);
	if (ent) { letzteRoute = location.hash; return zeigeEntwurf(ent[1], ent[2]); }
	// ?gruppe=CODE (1.6.4): Spiel einer Gruppe – nur ein Code nach außen; ?raum=CODE: Raum ohne Gruppe (und alte Links)
	const m = location.hash.match(/^#\/spiel\/([^?]+)(?:\?(raum|gruppe)=([A-Za-z]{4}))?$/);
	if (m && ID_MUSTER.test(m[1])) {
		letzteRoute = location.hash;
		const code = m[3] ? m[3].toUpperCase() : null;
		return zeigeSpiel(m[1], null, null, m[2] === "raum" ? code : null, m[2] === "gruppe" ? code : null);
	}
	const gr = location.hash.match(/^#\/gruppe\/(neu|[A-Za-z]{4})(?:\?spiel=([^&]+))?$/);
	if (gr) { gruppeCode = gr[1] === "neu" ? null : gr[1].toUpperCase(); gruppeNeuSpiel = gr[2] ? decodeURIComponent(gr[2]) : null; return zeigeSeite("gruppe"); }
	const zu = location.hash.match(/^#\/zusammen(?:\?spiel=([^&]+))?$/);
	if (zu) { zusammenSpiel = zu[1] ? decodeURIComponent(zu[1]) : null; return zeigeSeite("zusammen"); }
	if (location.hash === "#/anmeldungen") { location.replace("#/sicherheit"); return; }   // alte Links (vor 1.4.0)
	const pr = location.hash.match(/^#\/profil(?:\/([a-z0-9][a-z0-9_~-]*))?$/);
	if (pr) { profilName = pr[1] ? decodeURIComponent(pr[1]) : (ich.ansicht ? `${ich.player}~${ich.ansicht}` : ich.player); return zeigeSeite("profil"); }
	const an = location.hash.match(/^#\/antrag\/(\d{1,9})$/);
	if (an) {
		antragNr = +an[1];
		if (!vorher.startsWith("#/antrag/")) antragZurueck = vorher || "#/";   // nach „Erledigt“ usw. bleibt das Ziel gleich
		return zeigeSeite("antrag");
	}
	const s = location.hash.match(/^#\/([a-z-]+)(?:\?.*)?$/);
	if (s && seiten[s[1]]) return zeigeSeite(s[1]);
	letzteRoute = "#/";
	zeigeUebersicht();
}

// ---------- Multiplayer (Zentrale 1.6.0, E88) ----------
// Spiele mit "multiplayer" in der game.json: Erst die Lobby (Raum erstellen, mit Code beitreten, offene Räume), dann das
// Spiel. Rechts neben dem Spiel steht die Raum-Karte (Code, Einladen, Spieler, Rauswerfen, Verlassen).
let mpLobbyTimer = null;
const mpSpielerText = (m) => m.min === m.max ? `${m.max} Spieler` : `${m.min}–${m.max} Spieler`;
const mpIstEntwurf = (spiel) => spiel.id.includes("~");

function mpLobbyStoppen() {
	clearInterval(mpLobbyTimer);
	mpLobbyTimer = null;
}

async function mpRaeumeLaden(spiel, ziel) {
	let d;
	try { d = await Bridge.json("GET", `/api/mp/${idPfad(spiel.id)}/raeume`); } catch { return; }
	if (aktuellesSpiel !== spiel.id || !ziel.isConnected) return;
	ziel.replaceChildren(d.raeume.length
		? UI.liste(d.raeume.map((r) => ({ ikon: "personen", titel: `Raum ${r.code}`,
			text: `${r.host ? anzeige(r.host) : "?"} · ${r.spieler} von ${r.max} Spielern`, rechts: r.voll ? "voll – zuschauen" : undefined,
			onclick: () => mpBeitreten(spiel, { code: r.code, zuschauer: r.voll }) })), { label: "Offene Räume" })
		: UI.leer({ klein: true, ikon: "personen", titel: "Gerade keine offenen Räume", text: "Erstelle einen Raum und lade Mitspieler ein." }));
}

function mpLobby(spiel, code = null) {
	mpLobbyStoppen();
	Bridge.mp.trennen();
	el("mp-karte").hidden = true;
	el("buehne").inhalt(true);   // Lobby statt Spiel: kein leerer Spielrahmen darunter (1.6.2)
	if (code) { mpBeitreten(spiel, { code }); return; }
	if (!mpIstEntwurf(spiel) && /\?(raum|gruppe)=/.test(location.hash)) history.replaceState(null, "", `#/spiel/${spiel.id}`);
	const feld = UI.feld({ label: "Raumcode", platzhalter: "z. B. KXRT", max: 4 });
	const beitreten = () => {
		const c = (feld.wert || "").trim().toUpperCase();
		if (!/^[A-Z]{4}$/.test(c)) { feld.fehlerSetzen("Der Raumcode hat vier Buchstaben."); return; }
		mpBeitreten(spiel, { code: c });
	};
	feld.eingabe.addEventListener("keydown", (ev) => { if (ev.key === "Enter") beitreten(); });
	const liste = UI.h("div", { id: "mp-raeume" }, UI.laden({ art: "skelett", zeilen: 2 }));
	const mitBots = (spiel.multiplayer.bots || []).length > 0;
	el("rahmen").replaceChildren(UI.karte({ id: "mp-lobby", titel: "Mehrspieler", untertitel: mpSpielerText(spiel.multiplayer) + (mitBots ? " · auch mit Bots" : " · noch keine Bots") + (mpIstEntwurf(spiel)
		? (mitBots ? " · Entwurf: Erstelle einen Raum und setze Bots dazu – oder öffne den Entwurf in einem zweiten Tab." : " · Entwurf: Öffne den Entwurf in einem zweiten Tab, um gegen dich selbst zu spielen.") : ""),
	inhalt: UI.stapel([
		UI.knopf({ art: "primaer", text: "Neuen Raum erstellen", ikon: "plus", id: "mp-neu", onclick: () => mpBeitreten(spiel, { neu: true }) }),
		UI.leiste([feld, UI.knopf({ art: "standard", text: "Beitreten", id: "mp-beitreten", onclick: beitreten })]),
		UI.abschnitt({ titel: "Offene Räume", aktionen: [UI.knopf({ art: "leise", groesse: "s", nurIkon: true, ikon: "aktualisieren", label: "Aktualisieren",
			onclick: () => mpRaeumeLaden(spiel, liste) })], inhalt: liste }),
	], { abstand: "l" }) }));
	mpRaeumeLaden(spiel, liste);
	mpLobbyTimer = setInterval(() => { if (document.visibilityState === "visible") mpRaeumeLaden(spiel, liste); }, 5000);
}

async function mpBeitreten(spiel, wie) {
	mpLobbyStoppen();
	el("buehne").inhalt(true);
	el("rahmen").replaceChildren(UI.laden({ label: wie.neu ? "Raum wird erstellt …" : "Raum wird betreten …" }));
	const gruppe = Bridge.gruppe.raum;   // Raum aus einer Gruppe: bei Fehlern zurück in die Gruppe statt in die Lobby (1.6.4)
	const zurueck = () => {
		if (gruppe && Bridge.gruppe.raum && Bridge.gruppe.raum.code === gruppe.code && !mpIstEntwurf(spiel)) location.replace(`#/gruppe/${gruppe.code}`);
		else mpLobby(spiel);
	};
	try {
		await Bridge.mp.verbinden(spiel.id, wie);
	} catch (e) {
		if (aktuellesSpiel !== spiel.id) return;
		meldung(e.message, "fehler");
		zurueck();
		return;
	}
	if (aktuellesSpiel !== spiel.id) { Bridge.mp.trennen(); return; }
	mpAnbinden(spiel);
	el("buehne").inhalt(false);
	try {
		const iframe = await Bridge.starten(spiel, el("rahmen"));
		iframe.focus();
	} catch (e) {
		if (!(e instanceof Bridge.SitzungAbgelaufen)) {
			meldung("Das Spiel konnte nicht gestartet werden: " + e.message, "fehler");
			if (Bridge.mp.raum && Bridge.mp.raum.gruppe) { spielBeenden(true); location.replace(`#/gruppe/${Bridge.gruppe.raum ? Bridge.gruppe.raum.code : ""}`); }
			else mpLobby(spiel);
		}
	}
}

// Verbundenen Raum an die Spielansicht hängen: Raum-Karte, Meldungen, Adresse. Auch beim Zurückkommen ins geparkte Spiel (1.6.4).
function mpAnbinden(spiel) {
	Bridge.mp.beiRaum = (r) => { if (aktuellesSpiel === spiel.id) mpKarteZeigen(spiel, r); };
	Bridge.mp.beiVerbindung = (ok) => { const h = el("mp-verbindung"); if (h) h.hidden = ok; };
	Bridge.mp.beiFehler = (text) => meldung(text, "fehler");
	Bridge.mp.beiEnde = (code, text) => {
		if (geparkt === spiel.id) { spielBeenden(true); if (code !== 1000 && text) meldung(text, "fehler"); return; }   // im Menü rausgeworfen o. Ä.
		if (aktuellesSpiel !== spiel.id) return;
		if (code !== 1000 && text) meldung(text, code === 4000 ? "" : "fehler");
		const g = Bridge.gruppe.raum;
		if (g && !mpIstEntwurf(spiel)) { spielBeenden(true); location.replace(`#/gruppe/${g.code}`); return; }   // Raum verlassen: man bleibt in der Gruppe
		mpLobby(spiel);
	};
	const r = Bridge.mp.raum;
	mpKarteZeigen(spiel, r);
	// Neu laden führt zurück in denselben Raum – im Spiel einer Gruppe über den Code der Gruppe (1.6.4)
	if (!mpIstEntwurf(spiel)) history.replaceState(null, "", `#/spiel/${spiel.id}` + (r.gruppe ? `?gruppe=${r.gruppe}` : `?raum=${r.code}`));
}

async function mpEinladen(spiel, r, url = `/api/mp/${idPfad(spiel.id)}/einladen`, wohin = "in diesen Raum") {
	let leute = [];
	try { leute = await Bridge.json("GET", "/api/mp/mitspieler"); } catch (e) { meldung(e.message, "fehler"); return; }
	const imRaum = new Set(r.spieler.map((s) => s.id));
	leute = leute.filter((p) => !imRaum.has(p.id));
	if (!leute.length) { UI.hinweisDialog({ titel: "Mitspieler einladen", text: "Alle sind schon im Raum." }); return; }
	const gewaehlt = new Set();
	let api;
	const senden = UI.knopf({ art: "primaer", text: "Einladen", deaktiviert: true, onclick: async () => {
		senden.laden(true);
		try {
			const d = await Bridge.json("POST", url, { code: r.code, an: [...gewaehlt] });
			meldung(d.eingeladen === 1 ? "Einladung verschickt." : `${d.eingeladen} Einladungen verschickt.`, "erfolg");
			api.schliessen(true);
		} catch (e) { senden.laden(false); meldung(e.message, "fehler"); }
	} });
	api = UI.dialog({ id: "mp-einladen", titel: "Mitspieler einladen", text: `Sie bekommen eine Meldung in der Glocke mit einem Link ${wohin}.`,
		inhalt: UI.stapel(leute.slice(0, 50).map((p) => UI.haken({ label: p.name, onwechsel: (an) => {
			if (an) gewaehlt.add(p.id); else gewaehlt.delete(p.id);
			senden.aus(!gewaehlt.size || gewaehlt.size > 10);
		} }))),
		aktionen: [UI.knopf({ art: "standard", text: "Abbrechen", onclick: () => api.schliessen(null) }), senden] });
	api.oeffnen();
}

function mpKarteZeigen(spiel, r) {
	if (!r) return;
	// Spiel einer Gruppe (1.6.4): nach außen nur der Code der Gruppe – Link, Einladung und Anzeige führen in die Gruppe
	const g = r.gruppe && Bridge.gruppe.raum && Bridge.gruppe.raum.code === r.gruppe ? Bridge.gruppe.raum : null;
	const link = r.gruppe ? `${location.origin}/#/gruppe/${r.gruppe}` : `${location.origin}/#/spiel/${spiel.id}?raum=${r.code}`;
	el("mp-inhalt").replaceChildren(mpRaumInhalt(r, {
		senden: (n) => Bridge.mp.senden(n), link, code: r.gruppe || r.code,
		einladen: r.entwurf ? null : g ? () => mpEinladen(null, Bridge.gruppe.raum, "/api/mp/gruppe/einladen", "in diese Gruppe") : () => mpEinladen(spiel, r),
		gruppe: r.gruppe ? UI.knopf({ art: "standard", groesse: "s", ikon: "personen", text: "Zurück zur Gruppe", id: "mp-gruppe-zurueck", href: `#/gruppe/${r.gruppe}` }) : null,
		// „Nochmal“ (1.6.4): frischer Raum für dasselbe Spiel, alle aus der Gruppe wechseln mit
		nochmal: r.gruppe && r.host === r.ich && Bridge.gruppe.raum && Bridge.gruppe.raum.code === r.gruppe && Bridge.gruppe.raum.host === Bridge.gruppe.raum.ich
			? UI.knopf({ art: "standard", groesse: "s", ikon: "aktualisieren", text: "Neue Runde", id: "mp-nochmal", onclick: async () => {
				if (await UI.bestaetigen({ titel: "Neue Runde starten?", text: "Die laufende Partie endet für alle, dann geht es mit denselben Leuten von vorn los.", ja: "Neue Runde" })) {
					Bridge.gruppe.senden({ t: "spiel", spiel: spiel.id });
				}
			} }) : null,
		offenSchalter: !r.gruppe,
		verlassenText: r.gruppe ? "Spiel verlassen" : "Raum verlassen", verlassenId: "mp-verlassen",
	}));
	el("mp-titel").textContent = `${r.gruppe ? "Gruppe " + r.gruppe : "Raum " + r.code} · ${r.spieler.filter((s) => s.verbunden && !s.zuschauer).length}/${r.max}`;
	el("mp-karte").hidden = false;
}

// Inhalt der Raum-Karte und der Gruppe (1.6.2): Code, Link, Einladen, Spieler mit Bots, Host-Aktionen, Verlassen
function mpRaumInhalt(r, o) {
	const istHost = r.host === r.ich;
	const kopieren = async (text, erfolg) => {
		try { await navigator.clipboard.writeText(text); meldung(erfolg, "erfolg"); } catch { UI.hinweisDialog({ titel: "Bitte selbst kopieren", text }); }
	};
	const spielerZeilen = r.spieler.map((s) => {
		if (s.bot) {
			return { ikon: "bot", titel: s.name, text: "Bot", aktionen: istHost ? [UI.knopf({ art: "gefahr-leise", groesse: "s", nurIkon: true, ikon: "schliessen",
				label: `${s.name} entfernen`, onclick: () => o.senden({ t: "rauswerfen", wer: s.id }) })] : undefined };
		}
		const aktionen = istHost && s.id !== r.ich ? [
			s.verbunden && !s.zuschauer ? UI.knopf({ art: "leise", groesse: "s", nurIkon: true, ikon: "stern", label: `${s.name} zum Host machen`,
				onclick: () => o.senden({ t: "host", wer: s.id }) }) : null,
			UI.knopf({ art: "gefahr-leise", groesse: "s", nurIkon: true, ikon: "schliessen", label: `${s.name} rauswerfen`, onclick: async () => {
				if (await UI.bestaetigen({ titel: `${s.name} rauswerfen?`, text: "Wer rausgeworfen wurde, kann nicht wieder beitreten.", ja: "Rauswerfen", gefahr: true })) {
					o.senden({ t: "rauswerfen", wer: s.id });
				}
			} }),
		].filter(Boolean) : undefined;
		const bereit = r.art === "gruppe" && r.gewaehlt && !r.aktuell && !s.host && s.verbunden && !s.zuschauer ? (s.bereit ? "bereit" : "noch nicht bereit") : null;
		const status = [s.host && "Host", s.zuschauer && "schaut zu", !s.verbunden && "Verbindung weg", bereit].filter(Boolean).join(" · ") || (r.art === "gruppe" ? "dabei" : "spielt mit");
		return { avatar: { name: s.name, groesse: "s" }, titel: s.name + (s.id === r.ich ? " (du)" : ""), text: status, aktionen };
	});
	const verbindung = UI.hinweis({ art: "warnung", text: "Verbindung verloren – verbinde neu …" });
	verbindung.id = r.art === "gruppe" ? "gruppe-verbindung" : "mp-verbindung";
	verbindung.hidden = true;
	const stufen = r.bots || [];
	const plaetze = r.spieler.filter((s) => !s.zuschauer).length;
	const botMenue = istHost && stufen.length && plaetze < r.max ? UI.menue({
		ausloeser: UI.knopf({ art: "standard", groesse: "s", ikon: "bot", text: "Bot hinzufügen", id: r.art === "gruppe" ? "gruppe-bot" : "mp-bot" }),
		eintraege: [{ titel: "Schwierigkeit" }, ...stufen.map((st) => ({ text: st[0].toUpperCase() + st.slice(1), onclick: () => o.senden({ t: "bot", stufe: st }) }))] }) : null;
	return UI.stapel([
		verbindung,
		UI.leiste([UI.code(o.code || r.code, { gross: true, id: r.art === "gruppe" ? "gruppe-code" : "mp-code" }),
			UI.knopf({ art: "standard", groesse: "s", ikon: "kopieren", text: "Code", label: "Code kopieren", onclick: () => kopieren(o.code || r.code, "Code kopiert.") })]),
		UI.leiste([
			UI.knopf({ art: "standard", groesse: "s", ikon: "extern", text: "Link kopieren", id: r.art === "gruppe" ? "gruppe-link" : null,
				onclick: () => kopieren(o.link, "Einladungslink kopiert.") }),
			o.einladen ? UI.knopf({ art: "standard", groesse: "s", ikon: "glocke", text: "Einladen", id: r.art === "gruppe" ? "gruppe-einladen" : "mp-einladen-knopf", onclick: o.einladen }) : null,
			o.qr ? UI.knopf({ art: "standard", groesse: "s", ikon: "raster", text: "QR-Code", id: "gruppe-qr", onclick: o.qr }) : null,
			botMenue,
		].filter(Boolean)),
		UI.liste(spielerZeilen, { ohneRahmen: true, label: r.art === "gruppe" ? "Mitglieder der Gruppe" : "Spieler im Raum" }),
		// Spiel ohne eigene Bots (1.6.2): sagen, warum es keinen Knopf „Bot hinzufügen“ gibt
		!stufen.length ? UI.text("Für dieses Spiel gibt es noch keine Bots.", { art: "leise", id: "mp-keine-bots" }) : null,
		istHost && o.offenSchalter ? UI.schalter({ label: o.offenLabel || "Bei „Offene Räume“ zeigen", hinweis: "Sonst kommt nur rein, wer den Code oder Link hat.", an: r.offen,
			onwechsel: (an) => o.senden({ t: "offen", an }) }) : null,
		UI.leiste([o.nochmal || null, o.gruppe || null,
			UI.knopf({ art: "standard", groesse: "s", ikon: "abmelden", text: o.verlassenText, id: o.verlassenId, onclick: () => o.senden({ t: "verlassen" }) })].filter(Boolean)),
	].filter(Boolean));
}

// ---------- Zusammen spielen: eine Maske (1.6.4) ----------
// Kachel eines Multiplayer-Spiels und „Zusammen spielen“ führen hierher: Selbst hosten (Gruppe gründen, Spiel vorgewählt)
// oder Beitreten (Code oder offene Gruppe). Die Liste der offenen Gruppen frischt sich alle 3 s selbst auf.
let zusammenSpiel = null;   // Spiel-ID aus #/zusammen?spiel=…
let zusammenTimer = null;

function zusammenStoppen() { clearInterval(zusammenTimer); zusammenTimer = null; }

const spielBild = (sp) => sp.vorschau || (sp.thumbnail ? spielPfad(sp.id) + sp.thumbnail.split("/").map(encodeURIComponent).join("/") : null);

async function offeneGruppenLaden(ziel, sp) {
	let d;
	try { d = await Bridge.json("GET", "/api/mp/gruppen"); } catch { return; }
	if (!ziel.isConnected) { zusammenStoppen(); return; }
	const passt = (g) => !!(sp && g.gewaehlt && g.gewaehlt.spiel === sp.id);
	const liste = d.gruppen.slice().sort((x, y) => passt(y) - passt(x));
	ziel.replaceChildren(liste.length
		? UI.liste(liste.map((g) => ({ ikon: "personen", titel: `Gruppe ${g.code}` + (g.host ? ` von ${g.host}` : ""),
			text: [`${g.mitglieder} dabei`, g.laeuft ? `spielt gerade „${g.laeuft}“` : g.gewaehlt ? `„${g.gewaehlt.titel}“ gewählt` : "noch kein Spiel gewählt"].join(" · "),
			rechts: g.voll ? "voll" : passt(g) ? "dieses Spiel" : undefined,
			onclick: g.voll ? null : () => { location.hash = `#/gruppe/${g.code}`; } })), { label: "Offene Gruppen", id: "zusammen-liste" })
		: UI.leer({ klein: true, ikon: "personen", titel: "Gerade keine offenen Gruppen", text: "Sobald jemand eine gründet, steht sie hier – die Liste frischt sich selbst auf." }));
}

seiten.zusammen = async (ziel) => {
	zusammenStoppen();
	const sp = zusammenSpiel ? spiele.find((x) => x.id === zusammenSpiel && x.complete && x.multiplayer) : null;
	const da = Bridge.gruppe.raum;
	const feld = UI.feld({ label: "Code der Gruppe", platzhalter: "z. B. KXRT", max: 4 });
	const beitreten = () => {
		const c = (feld.wert || "").trim().toUpperCase();
		if (!/^[A-Z]{4}$/.test(c)) { feld.fehlerSetzen("Der Code hat vier Buchstaben."); return; }
		location.hash = `#/gruppe/${c}`;
	};
	feld.eingabe.addEventListener("keydown", (ev) => { if (ev.key === "Enter") beitreten(); });
	const liste = UI.h("div", { id: "zusammen-gruppen" }, UI.laden({ art: "skelett", zeilen: 2 }));
	const hosten = UI.karte({ id: "zusammen-hosten", titel: "Selbst hosten",
		untertitel: sp ? `Du gründest eine Gruppe mit „${sp.title}“. Ein anderes Spiel kannst du danach noch wählen.` : "Du gründest eine Gruppe und suchst das Spiel aus.",
		inhalt: UI.stapel([
			UI.text("Du bekommst einen Code, einen Link und einen QR-Code für die anderen. Bots kannst du auch dazusetzen."),
			UI.knopf({ art: "primaer", ikon: "plus", text: "Gruppe gründen", id: "zusammen-gruenden",
				href: "#/gruppe/neu" + (sp ? "?spiel=" + encodeURIComponent(sp.id) : "") }),
		]) });
	const beitretenKarte = UI.karte({ id: "zusammen-beitreten", titel: "Beitreten", untertitel: "Mit dem Code oder bei einer offenen Gruppe.",
		inhalt: UI.stapel([
			UI.leiste([feld, UI.knopf({ art: "standard", text: "Beitreten", id: "zusammen-code-beitreten", onclick: beitreten })]),
			UI.abschnitt({ titel: "Offene Gruppen", aktionen: [UI.knopf({ art: "leise", groesse: "s", nurIkon: true, ikon: "aktualisieren", label: "Aktualisieren",
				onclick: () => offeneGruppenLaden(liste, sp) })], inhalt: liste }),
		], { abstand: "l" }) });
	const hinweis = da ? UI.hinweis({ art: "akzent", titel: `Du bist in Gruppe ${da.code}`, text: "Eine neue Gruppe gründest oder einer anderen beitrittst du, wenn du diese verlassen hast.",
		aktion: UI.knopf({ art: "primaer", groesse: "s", ikon: "personen", text: "Zur Gruppe", href: `#/gruppe/${da.code}` }) }) : null;
	ziel.append(UI.seite({ id: "zusammen-seite", titel: "Zusammen spielen", zurueck: { text: "Übersicht", href: "#/" },
		untertitel: sp ? `${sp.title} · ${mpSpielerText(sp.multiplayer)}${(sp.multiplayer.bots || []).length ? " · auch mit Bots" : " · noch keine Bots"}` : "Selbst hosten oder bei anderen mitspielen.",
		inhalt: UI.stapel([hinweis, UI.raster([hosten, beitretenKarte], { art: "karten" })].filter(Boolean), { abstand: "l" }) }));
	offeneGruppenLaden(liste, sp);
	zusammenTimer = setInterval(() => { if (document.visibilityState === "visible") offeneGruppenLaden(liste, sp); }, 3000);
};

// ---------- Gruppen (1.6.2, seit 1.6.4 die eine Maske) ----------
// Eine Gruppe ist ein Raum ohne Spiel: Link #/gruppe/CODE. Der Host wählt ein Spiel vor, alle sagen „Bereit“, der Host startet –
// dann landen alle (und die Bots der Gruppe) automatisch in einem Raum dafür. Die Gruppe bleibt verbunden, solange man in der Bibliothek ist.
let gruppeCode = null;          // Code aus der Adresse (null = neue Gruppe gründen)
let gruppeNeuSpiel = null;      // #/gruppe/neu?spiel=…: Spiel gleich vorwählen (1.6.4)
let gruppeSpielGesehen = null;  // Code des zuletzt gesehenen Spiel-Raums der Gruppe – neuer Code → alle wechseln hinein
let gruppeLeute = null;         // id → Name der Mitglieder beim letzten Stand (für „… ist beigetreten“)

function gruppeMeldungen(r) {
	// Wer kurz die Verbindung verliert, bleibt in der Liste („Verbindung weg“) – das ist kein Verlassen und beim Zurückkommen kein Beitritt
	const jetzt = new Map(r.spieler.filter((s) => s.id !== r.ich).map((s) => [s.id, s.name]));
	if (gruppeLeute) {
		for (const [id, name] of jetzt) if (!gruppeLeute.has(id)) meldung(`${name} ist ${id.startsWith("bot~") ? "dabei" : "beigetreten"}.`);
		for (const [id, name] of gruppeLeute) if (!jetzt.has(id)) meldung(`${name} hat die Gruppe verlassen.`);
	}
	gruppeLeute = jetzt;
}

function gruppeVerbinden(wie) {
	gruppeLeute = null;
	Bridge.gruppe.beiRaum = (r) => {
		gruppeMeldungen(r);
		// Läuft gerade ein Spiel dieser Gruppe bei mir (sichtbar oder im Hintergrund)?
		const unserSpiel = () => !!Bridge.mp.raum && Bridge.mp.raum.gruppe === r.code;
		if (r.aktuell && r.aktuell.code !== gruppeSpielGesehen) {
			// Adresse trägt nur den Code der Gruppe (1.6.4) – auch „Neue Runde“ hat dieselbe Adresse, darum route() statt hashchange
			const ziel = `#/spiel/${r.aktuell.spiel}?gruppe=${r.code}`;
			// Wer nach Neu laden schon auf dem Spiel steht, bleibt – zeigeSpiel holt sich den Raum selbst
			const erstes = gruppeSpielGesehen === null && !wie.neu && location.hash.startsWith(`#/spiel/${r.aktuell.spiel}`);
			gruppeSpielGesehen = r.aktuell.code;
			if (!erstes) {
				// Jedes Mitglied wechselt mit, auch wer gerade im Menü ist – egal ob es den Host noch sieht
				meldung(`Weiter geht's mit „${r.aktuell.titel}“.`, "erfolg");
				if (unserSpiel() || geparkt !== null) spielBeenden(true);   // alte Runde endet
				if (location.hash !== ziel) location.hash = ziel; else route();
				return;
			}
		}
		if (!r.aktuell && gruppeSpielGesehen) {
			// Host hat das Spiel beendet: wer es noch offen hat (sichtbar oder im Hintergrund), kommt zurück in die Gruppe (1.6.4)
			gruppeSpielGesehen = null;
			if (unserSpiel() || geparkt !== null) {
				const sichtbar = aktuellesSpiel !== null;
				spielBeenden(true);
				meldung("Der Host hat das Spiel beendet.");
				if (sichtbar) { location.hash = `#/gruppe/${r.code}`; return; }
			}
		}
		if (location.hash.startsWith("#/gruppe/") && el("gruppe-seite")) gruppeZeigen(r);
	};
	Bridge.gruppe.beiVerbindung = (ok) => { const h = el("gruppe-verbindung"); if (h) h.hidden = ok; };
	Bridge.gruppe.beiFehler = (text) => meldung(text, "fehler");
	Bridge.gruppe.beiEnde = (code, text) => {
		gruppeSpielGesehen = null;
		gruppeLeute = null;
		if (geparkt !== null) spielBeenden(true);   // Gruppe verlassen: das Spiel im Hintergrund endet mit
		if (code !== 1000 && text) meldung(text, "fehler");
		if (location.hash.startsWith("#/gruppe/")) location.hash = code === 1000 ? "#/" : "#/zusammen";   // selbst verlassen → Übersicht
	};
	return Bridge.gruppe.verbinden(wie);
}

seiten.gruppe = async (ziel) => {
	ziel.append(UI.seite({ id: "gruppe-seite", titel: "Gruppe", untertitel: "Zusammen spielen: Link schicken, Spiel aussuchen, alle sagen „Bereit“, los geht's.",
		zurueck: { text: "Übersicht", href: "#/" },
		inhalt: UI.h("div", { id: "gruppe-inhalt" }, UI.laden({ label: "Gruppe wird geöffnet …" })) }));
	const da = Bridge.gruppe.raum;
	const vorwahl = gruppeNeuSpiel;
	gruppeNeuSpiel = null;
	if (da && (gruppeCode === null || da.code === gruppeCode)) {
		// Schon in der Gruppe (auch bei „Gruppe gründen“): dorthin, als Host das Spiel aus der Kachel vorwählen
		if (vorwahl && da.host === da.ich && !da.aktuell) Bridge.gruppe.senden({ t: "waehlen", spiel: vorwahl });
		if (gruppeCode === null) { history.replaceState(null, "", `#/gruppe/${da.code}`); gruppeCode = da.code; }
		gruppeZeigen(da);
		return;
	}
	if (da) Bridge.gruppe.senden({ t: "verlassen" });   // andere Gruppe per Link geöffnet: die alte richtig verlassen
	try {
		const r = await gruppeVerbinden(gruppeCode === null ? { neu: true, spiel: vorwahl } : { code: gruppeCode });
		gruppeCode = r.code;
		history.replaceState(null, "", `#/gruppe/${r.code}`);
		gruppeZeigen(Bridge.gruppe.raum || r);
	} catch (e) {
		el("gruppe-inhalt").replaceChildren(UI.leer({ ikon: "personen", titel: "Gruppe nicht gefunden", text: e.message,
			aktion: UI.knopf({ art: "primaer", text: "Zusammen spielen", href: "#/zusammen" }) }));
	}
};

function gruppeQr(code) {
	let api;
	api = UI.dialog({ id: "gruppe-qr-dialog", titel: `Gruppe ${code}`, text: "Mit der Kamera des Handys scannen – der Link führt direkt in die Gruppe.",
		inhalt: UI.bilder([{ src: `/api/mp/gruppe/${code}/qr.svg`, alt: `QR-Code zum Beitreten in Gruppe ${code}` }], { sofort: true, id: "gruppe-qr-bild" }),
		aktionen: [UI.knopf({ art: "primaer", text: "Schließen", onclick: () => api.schliessen(null) })] });
	api.oeffnen();
}

// Was dem Start des gewählten Spiels im Weg steht (Text) oder null
function gruppeHindernis(g, anzahl, botsDa) {
	const mitBots = (g.bots || []).length > 0;
	if (anzahl < g.min) {
		const fehlen = g.min - anzahl;
		return `Noch ${fehlen} ${fehlen === 1 ? "Spieler fehlt" : "Spieler fehlen"} – lade jemanden ein${mitBots ? " oder setz einen Bot dazu" : ""}.`;
	}
	if (anzahl > g.max) return `„${g.titel}“ ist für ${mpSpielerText(g)}, ihr seid ${anzahl}.`;
	if (botsDa && !mitBots) return `„${g.titel}“ hat noch keine Bots – nimm die Bots aus der Gruppe.`;
	return null;
}

function gruppeZeigen(r) {
	const ziel = el("gruppe-inhalt");
	if (!ziel) return;
	const istHost = r.host === r.ich;
	const titel = el("gruppe-seite").querySelector("h1");
	if (titel) titel.textContent = `Gruppe ${r.code}`;
	const leute = r.spieler.filter((s) => s.verbunden && !s.zuschauer);
	const anzahl = leute.length, botsDa = leute.some((s) => s.bot);
	const ichSelbst_ = r.spieler.find((s) => s.id === r.ich);
	const nichtBereit = leute.filter((s) => !s.bot && !s.host && !s.bereit);
	const teile = [];
	if (r.aktuell) {
		teile.push(UI.hinweis({ art: "akzent", titel: `Ihr spielt „${r.aktuell.titel}“`, text: istHost ? "Such unten ein anderes Spiel aus, um zu wechseln." : "Der Host kann jederzeit ein anderes Spiel aussuchen.",
			aktion: UI.leiste([UI.knopf({ art: "primaer", groesse: "s", ikon: "spielen", text: "Zum Spiel", id: "gruppe-zum-spiel", href: `#/spiel/${r.aktuell.spiel}?gruppe=${r.code}` }),
				istHost ? UI.knopf({ art: "standard", groesse: "s", text: "Spiel beenden", id: "gruppe-beenden", onclick: () => Bridge.gruppe.senden({ t: "zurueck" }) }) : null].filter(Boolean)) }));
	}
	// Gewähltes Spiel mit Start (Host) bzw. „Bereit“ (alle anderen)
	const g = r.gewaehlt;
	if (g && !(r.aktuell && r.aktuell.spiel === g.spiel)) {
		const hindernis = gruppeHindernis(g, anzahl, botsDa);
		const status = hindernis || (nichtBereit.length ? `Noch nicht bereit: ${nichtBereit.map((s) => s.name).join(", ")}.` : "Alle sind bereit.");
		const aktion = istHost
			? UI.knopf({ art: "primaer", ikon: "spielen", text: r.aktuell ? "Jetzt wechseln" : "Spielen", id: "gruppe-spielen", deaktiviert: !!hindernis, onclick: async () => {
				if (nichtBereit.length && !(await UI.bestaetigen({ titel: "Trotzdem starten?", text: `Noch nicht bereit: ${nichtBereit.map((s) => s.name).join(", ")}.`, ja: "Starten" }))) return;
				Bridge.gruppe.senden({ t: "spiel" });
			} })
			: ichSelbst_ && !ichSelbst_.zuschauer ? UI.knopf({ art: ichSelbst_.bereit ? "standard" : "primaer", ikon: "haken", text: ichSelbst_.bereit ? "Doch nicht bereit" : "Bereit",
				id: "gruppe-bereit", onclick: () => Bridge.gruppe.senden({ t: "bereit", an: !ichSelbst_.bereit }) }) : null;
		teile.push(UI.karte({ id: "gruppe-auswahl", titel: `Ausgewählt: ${g.titel}`, untertitel: mpSpielerText(g) + ((g.bots || []).length ? " · auch mit Bots" : " · noch keine Bots"),
			inhalt: UI.stapel([UI.text(status, { id: "gruppe-status", art: hindernis ? "leise" : undefined }), aktion ? UI.leiste([aktion]) : null].filter(Boolean)) }));
	} else if (!g) {
		teile.push(UI.leer({ klein: true, ikon: "spiel", titel: "Noch kein Spiel ausgewählt", text: istHost ? "Such unten ein Spiel aus." : "Der Host sucht gleich ein Spiel aus." }));
	}
	const mitglieder = UI.karte({ id: "gruppe-mitglieder", titel: `Mitglieder · ${anzahl}`, inhalt: mpRaumInhalt(r, {
		senden: (n) => Bridge.gruppe.senden(n), link: `${location.origin}/#/gruppe/${r.code}`,
		einladen: () => mpEinladen(null, r, "/api/mp/gruppe/einladen", "in diese Gruppe"), qr: () => gruppeQr(r.code),
		offenSchalter: true, offenLabel: "Bei „Offene Gruppen“ zeigen", verlassenText: "Gruppe verlassen", verlassenId: "gruppe-verlassen",
	}) });
	// Alle Spiele, Multiplayer zuerst. Nur Einzelspieler-Spiele sind ausgegraut – Spielerzahl und Bots ändern sich ja noch,
	// sie stehen als Marke dran und halten erst den Start auf (1.6.4).
	const liste = spiele.filter((sp) => sp.complete && !sp.testspiel).map((sp) => ({ sp, nein: sp.multiplayer ? null : "Nur allein spielbar" }))
		.sort((a, b) => (!!a.nein - !!b.nein) || a.sp.title.localeCompare(b.sp.title, "de"));
	const kacheln = liste.map(({ sp, nein }) => {
		const m = sp.multiplayer;
		const marken = [];
		if (g && g.spiel === sp.id) marken.push({ text: "Ausgewählt", art: "akzent", ikon: "haken" });
		if (m) marken.push({ text: mpSpielerText(m), art: (anzahl < m.min || anzahl > m.max) ? "neutral" : "info" });
		if (m && (m.bots || []).length) marken.push({ text: "mit Bots", art: "neutral" });
		else if (m && botsDa) marken.push({ text: "Noch keine Bots", art: "neutral" });
		if (nein) marken.push({ text: nein, art: "neutral" });
		const k = UI.spielkachel({ titel: sp.title, untertitel: "von " + anzeige(sp.author), beschreibung: sp.description, bild: spielBild(sp), marken, spielId: sp.id,
			deaktiviert: nein || false,
			onclick: nein ? null : istHost ? () => Bridge.gruppe.senden({ t: "waehlen", spiel: sp.id }) : () => meldung("Das Spiel sucht der Host der Gruppe aus.") });
		const img = k.querySelector(".b-kachel__bild img");
		if (img) img.addEventListener("error", () => { img.replaceWith(UI.ikon("spiel", { groesse: "xl" })); });
		return k;
	});
	ziel.replaceChildren(UI.stapel([...teile, mitglieder,
		UI.abschnitt({ id: "gruppe-spiele", titel: istHost ? (g ? "Anderes Spiel wählen" : "Spiel aussuchen") : "Spiele", untertitel: istHost ? "Klick auf ein Spiel wählt es aus – gestartet wird oben mit „Spielen“."
			: "Der Host sucht das Spiel aus.", inhalt: kacheln.length ? UI.raster(kacheln, { id: "gruppe-kacheln" }) : UI.leer({ klein: true, ikon: "spiel", titel: "Noch keine Spiele" }) }),
	], { abstand: "l" }));
}

// ---------- Glocke (Zentrale 1.2.0) ----------
let glockeDaten = { ungelesen: 0, liste: [] };
let glockeArchiv = false;
async function glockeLaden() {
	try { glockeDaten = await Bridge.json("GET", "/api/meldungen"); } catch { return; }
	el("glocke").hidden = false;
	el("glocke-zahl").textContent = String(glockeDaten.ungelesen);
	el("glocke-zahl").hidden = !glockeDaten.ungelesen;
	// Wichtig (Fehler in deinen Spielen, Anfragen): rote, wackelnde Glocke + einmalige Einblendung
	el("glocke-knopf").toggleAttribute("data-alarm", !!glockeDaten.wichtigUngelesen);
	const wichtige = glockeDaten.liste.filter((m) => m.neu && m.wichtig);
	let gezeigt = 0;
	try { gezeigt = +sessionStorage.getItem("glocke-alarm-bis") || 0; } catch { /* egal */ }
	if (wichtige.length && wichtige[0].id > gezeigt) {
		try { sessionStorage.setItem("glocke-alarm-bis", String(wichtige[0].id)); } catch { /* egal */ }
		alarmZeigen(wichtige);
	}
}
function alarmZeigen(wichtige) {
	let api;
	api = UI.dialog({ id: "alarm", titel: wichtige.length === 1 ? "Wichtige Meldung" : `${wichtige.length} wichtige Meldungen`,
		inhalt: UI.liste(wichtige.slice(0, 5).map((m) => ({ ikon: "warnung", titel: m.text, href: m.link || "#/", onclick: () => api.schliessen(null) })), { ohneRahmen: true }),
		aktionen: [UI.knopf({ art: "standard", text: "Später", onclick: () => api.schliessen(null) })] });
	api.element.querySelectorAll("a.b-zeile").forEach((a) => a.addEventListener("click", () => api.schliessen(null)));
	api.oeffnen();
}
async function glockeGeoeffnet() {
	glockeArchiv = false;
	await glockeListeZeigen();
	if (glockeDaten.ungelesen) {
		el("glocke-zahl").hidden = true;
		el("glocke-knopf").removeAttribute("data-alarm");
		try { await Bridge.json("POST", "/api/meldungen/gelesen"); glockeDaten.ungelesen = 0; glockeDaten.wichtigUngelesen = 0; } catch { /* egal */ }
	}
}
async function glockeListeZeigen() {
	const ziel = el("glocke-inhalt");
	let daten = glockeDaten;
	if (glockeArchiv) { try { daten = await Bridge.json("GET", "/api/meldungen?archiv=true"); } catch { return; } }
	const aktion = (ikonName, label, fn) => UI.knopf({ art: "leise", groesse: "s", nurIkon: true, ikon: ikonName, label,
		onclick: async (e) => { e.stopPropagation(); try { await fn(); } catch { /* egal */ } await glockeLaden(); glockeListeZeigen(); } });
	const zeilen = daten.liste.map((m) => UI.zeile({
		titel: m.text, text: new Date(m.zeit).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }), href: m.link || "#/", pfeil: false,
		ungelesen: m.neu, ikon: m.wichtig ? "warnung" : undefined, gefahr: m.wichtig,
		aktionen: [glockeArchiv
			? aktion("pfeil-links", "Zurück in den Eingang", () => Bridge.json("POST", `/api/meldungen/${m.id}/zurueck`))
			: aktion("archiv", "Archivieren", () => Bridge.json("POST", `/api/meldungen/${m.id}/archivieren`)),
			aktion("loeschen", "Löschen", () => Bridge.json("DELETE", `/api/meldungen/${m.id}`))],
	}));
	const fuss = UI.leiste([
		UI.knopf({ art: "leise", groesse: "s", text: glockeArchiv ? "Zurück zum Eingang" : "Archiv ansehen", ikon: glockeArchiv ? "pfeil-links" : "archiv",
			onclick: (e) => { e.stopPropagation(); glockeArchiv = !glockeArchiv; glockeListeZeigen(); } }),
		!glockeArchiv && daten.liste.length ? UI.knopf({ art: "leise", groesse: "s", text: "Alle archivieren",
			onclick: async (e) => { e.stopPropagation(); await Bridge.json("POST", "/api/meldungen/alle-archivieren").catch(() => {}); await glockeLaden(); glockeListeZeigen(); } }) : null,
	], { verteilt: true });
	ziel.replaceChildren(
		UI.h("p", { class: "b-menue__titel", text: glockeArchiv ? "Archiv" : "Meldungen" }),
		zeilen.length ? UI.liste(zeilen, { ohneRahmen: true, label: "Meldungen" }) : UI.leer({ klein: true, ikon: "glocke", titel: glockeArchiv ? "Archiv ist leer." : "Keine Meldungen." }),
		UI.h("div", { class: "b-menue__trenner", role: "separator" }), fuss);
	// Klick auf eine Meldung schließt das Menü
	ziel.querySelectorAll("a.b-zeile").forEach((a) => a.addEventListener("click", () => el("glocke").menue.schliessen(false)));
}
function glockeEinrichten() {
	setInterval(glockeLaden, 120000);
	glockeLaden();
}

// Version der Zentrale in der Fußzeile (E39) – schreibt scripts/deploy.sh nach site/zentrale.json
function zentraleVersion() {
	fetch("/zentrale.json", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((z) => {
		if (z && z.version) el("zentrale-version").textContent = "Spielebibliothek " + z.version;
	}).catch(() => {});
}

async function start() {
	geruestBauen();
	zentraleVersion();
	el("uebersicht").replaceChildren(UI.laden({ art: "skelett", form: "kacheln", zeilen: 8 }));
	Bridge.beiAblauf = () => { el("abgelaufen").hidden = false; };
	Bridge.beiWieder = () => { el("abgelaufen").hidden = true; };
	Bridge.beiErfolg = (id, erfolg) => {
		UI.meldung("Erfolg freigeschaltet: " + erfolg.titel, { art: "erfolg" });
		const spiel = spiele.find((s) => s.id === id);
		if (spiel && aktuellesSpiel === id) erfolgeZeigen(spiel);
		glockeLaden();
	};
	Bridge.beiScore = (id) => {
		const spiel = spiele.find((s) => s.id === id);
		if (spiel && aktuellesSpiel === id) bestenlisteZeigen(spiel);
	};

	// Für Spieldateien und Vorschaubilder muss der Browser auch bei play.cuby0401.uk angemeldet sein
	if (!(await Bridge.sicherstellenPlay())) {
		el("uebersicht").replaceChildren(UI.leer({ ikon: "fehler", titel: "Anmeldung für die Spiele fehlgeschlagen", text: "Die Anmeldung bei play.cuby0401.uk hat nicht geklappt. Bitte Seite neu laden.",
			aktion: { text: "Neu laden", onclick: () => location.reload() } }));
		return;
	}

	try {
		const [wer, liste, einst] = await Promise.all([
			Bridge.json("GET", "/api/me"), Bridge.json("GET", "/api/games"), Bridge.json("GET", "/api/einstellungen")]);
		ich = wer;
		einstellungen = einst;
		if (einst.aussehen) UI.aussehenAnwenden(einst.aussehen);   // Thema, Farbe, Abstände, Kachelgröße des Spielers
		Bridge.spieler = ich.player;
		Bridge.konto = ich.konto;           // 1.5.0: Zwischenspeicher je Konto, bleibt bei Handle-Änderungen
		Bridge.sitzungBis = ich.sitzungBis;
		ichSelbst = ich.player;
		el("upload-link").hidden = !ich.uploader;
		if (ich.probe || ich.design) {
			el("probe-band-text").textContent = ich.design ? "Design-Spielwiese – eine Kopie nur über Tailscale. Nichts hier ist live."
				: "Probe-Zentrale – eine Kopie zum Testen. Nichts hier ist live, alle Änderungen bleiben hier.";
			el("probe-band").hidden = false;
		}
		kontoMenueEinrichten();
		glockeEinrichten();
		spiele = liste.filter((s) => typeof s.id === "string" && ID_MUSTER.test(s.id));
		sdwLaden();
	} catch (e) {
		if (!(e instanceof Bridge.SitzungAbgelaufen)) {
			el("uebersicht").replaceChildren(UI.leer({ ikon: "fehler", titel: e.status === 403 ? "Noch kein Konto" : "Spielliste nicht geladen",
				text: e.status === 403 ? "Für deine E-Mail-Adresse gibt es noch kein Konto in der Spielebibliothek. Bitte beim Admin melden."
					: "Die Spielliste konnte nicht geladen werden (" + e.message + ")." }));
		}
		return;
	}

	window.addEventListener("hashchange", route);
	route();

	// Was bei abgelaufener Anmeldung zwischengespeichert wurde, jetzt übertragen
	Bridge.nachreichen().then((n) => {
		if (n) meldung(n === 1 ? "1 zwischengespeicherte Änderung aus deiner letzten Sitzung wurde übertragen."
			: n + " zwischengespeicherte Änderungen aus deiner letzten Sitzung wurden übertragen.", "erfolg");
	});
}

start();
