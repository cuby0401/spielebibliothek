// Seiten aus dem Benutzermenü (Phase 10): Einstellungen, Meine Spielstände, Meine Spiele, Anträge.
// Nutzt aus app.js: seiten, einstellungen, einstellungenSpeichern, spiele, ich, meldung, Bridge.
// Sicherheit: Inhalte nur per textContent (Titel, Antragstexte usw. sind fremde Eingaben).
"use strict";

// Auf der Admin-Seite gibt es kein app.js – dann werden die Seiten einfach nicht registriert
const SEITEN_REG = typeof seiten !== "undefined" ? seiten : {};

// kleiner Baukasten für DOM-Elemente
function h(tag, eigenschaften, ...kinder) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(eigenschaften || {})) {
		if (k === "text") e.textContent = v;
		else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
		else if (v === true) e.setAttribute(k, "");
		else if (v !== false && v !== undefined && v !== null) e.setAttribute(k, v);
	}
	for (const kind of kinder.flat()) if (kind !== null && kind !== undefined && kind !== false) e.append(kind);
	return e;
}
// Spielzeit lesbar: 45 s → „< 1 min“, 3900 → „1 h 5 min“
function dauer(sek) {
	if (!sek || sek < 60) return "< 1 min";
	const h = Math.floor(sek / 3600), m = Math.floor(sek / 60) % 60;
	return h ? `${h} h ${m} min` : `${m} min`;
}
const datumZeit = (iso) => iso ? new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "–";
const groesse = (b) => b > 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.ceil(b / 1024)) + " KB";
const titelVon = (id) => (spiele.find((s) => s.id === id) || {}).title || id;

// ---------- Einstellungen ----------
SEITEN_REG["einstellungen"] = async (c) => {
	const umschalter = (key, text, hinweis) => h("label", { class: "haken" },
		h("input", { type: "checkbox", checked: !!einstellungen[key], onchange: (e) => einstellungenSpeichern({ [key]: e.target.checked }) }),
		h("span", {}, text, hinweis ? h("span", { class: "leise", text: " – " + hinweis }) : null));
	const sort = h("select", { onchange: (e) => einstellungenSpeichern({ sortierung: e.target.value }) },
		...[["alphabetisch", "alphabetisch"], ["zuletzt", "zuletzt gespielt"], ["neu", "neueste zuerst"]]
			.map(([w, t]) => h("option", { value: w, selected: einstellungen.sortierung === w, text: t })));
	c.append(
		h("h1", { text: "Einstellungen" }),
		h("div", { class: "karte" },
			h("label", {}, "Spiele in der Übersicht sortieren", sort),
			h("p", { class: "leise", text: "Favoriten (★ auf der Kachel) stehen immer oben, danach vom Admin empfohlene Spiele." }),
			umschalter("grossansicht", "Großansicht", "Spiele füllen das ganze Fenster (echtes Vollbild weiter über den Knopf „Vollbild“)"),
			umschalter("bestenliste", "Bestenliste neben dem Spiel anzeigen")),
		h("p", { class: "leise", text: "Die Einstellungen gelten auf allen deinen Geräten." }),
		h("h2", { text: "Konto" }),
		h("div", { class: "karte" },
			h("div", {}, "Angemeldet als ", h("strong", { text: ich.player }),
				ich.admin ? " (Admin)" : ich.uploader ? " (Entwickler)" : ""),
			h("div", {}, h("a", { class: "knopf leise", href: "/cdn-cgi/access/logout", text: "Abmelden" }),
				h("span", { class: "leise", text: "  – z. B. an einem fremden Rechner. Beim nächsten Besuch ist ein neuer E-Mail-Code nötig." }))));
};

// ---------- Meine Spielstände ----------
SEITEN_REG["spielstaende"] = async (c) => {
	c.append(h("h1", { text: "Meine Spielstände" }),
		h("p", { class: "leise", text: "Spielstände liegen auf dem Server und gelten auf allen deinen Geräten. „Neu anfangen“ löscht deine Spielstände für ein Spiel – die letzten 5 Stände bleiben im Verlauf, der Admin kann sie wiederherstellen. Deine Bestenlisten-Einträge bleiben." }));
	const liste = await Bridge.json("GET", "/api/meine/spielstaende");
	if (!liste.length) return c.append(h("p", { text: "Du hast noch keine Spielstände." }));
	const zeilen = liste.map((s) => h("tr", {},
		h("td", {}, h("strong", { text: s.title }), h("div", { class: "leise", text: s.spiel })),
		h("td", { text: s.keys.length + (s.keys.length === 1 ? " Eintrag" : " Einträge") + " · " + groesse(s.keys.reduce((n, k) => n + k.bytes, 0)) }),
		h("td", { text: datumZeit(s.zuletzt) }),
		h("td", { text: dauer((spiele.find((x) => x.id === s.spiel) || {}).meineSpielzeit) }),
		h("td", {}, h("button", { type: "button", class: "knopf klein gefahr", text: "Neu anfangen",
			onclick: async () => {
				if (!confirm(`Deine Spielstände für „${s.title}“ löschen und neu anfangen?`)) return;
				await Bridge.json("DELETE", "/api/meine/spielstaende/" + s.spiel.split("/").map(encodeURIComponent).join("/"));
				meldung(`Spielstände für „${s.title}“ gelöscht.`);
				c.replaceChildren(); SEITEN_REG["spielstaende"](c);
			} }))));
	c.append(h("div", { class: "tabelle-rahmen" }, h("table", { class: "tabelle" },
		h("thead", {}, h("tr", {}, ...["Spiel", "Umfang", "Zuletzt", "Deine Spielzeit", ""].map((t) => h("th", { text: t })))), h("tbody", {}, zeilen))));
};

// ---------- Meine Spiele (Entwickler) ----------
SEITEN_REG["meine-spiele"] = async (c) => {
	c.append(h("h1", { text: "Meine Spiele" }),
		h("p", {}, "Hochladen, Entwürfe veröffentlichen, alte Versionen zurückholen: ",
			h("a", { href: "https://upload.cuby0401.uk", target: "_blank", rel: "noopener", text: "upload.cuby0401.uk" }),
			" · Anleitung: ", h("a", { href: "/handbuch/", text: "Entwickler-Handbuch" })));
	const [liste, fehler] = await Promise.all([Bridge.json("GET", "/api/entwickler/spiele"), Bridge.json("GET", "/api/entwickler/fehler")]);
	if (!liste.length) return c.append(h("p", { text: "Du hast noch keine Spiele hochgeladen." }));
	const fehlerText = (f) => !f || !f.arten ? "–" : `${f.arten24h ? f.arten24h + " neu (24 h) · " : ""}${f.anzahl}× gesamt`;
	c.append(h("div", { class: "tabelle-rahmen" }, h("table", { class: "tabelle" },
		h("thead", {}, h("tr", {}, ...["Spiel", "Spieler", "👍", "Spielzeit", "Zuletzt gespielt", "Bestenliste", "Fehler", ""].map((t) => h("th", { text: t })))),
		h("tbody", {}, liste.map((s) => {
			const [user, ordner] = s.id.split("/");
			return h("tr", {},
				h("td", {}, h("strong", { text: s.title }),
					h("div", { class: "leise", text: "Ordner " + ordner + (s.live ? "" : " · noch nicht veröffentlicht") + (s.versteckt ? " · vom Admin ausgeblendet" : "") }),
					s.offline ? h("div", {}, h("span", { class: "status abgelehnt", text: "offline" }), s.offlineGrund ? " " + s.offlineGrund : "") : null,
					s.entwurf ? h("div", {}, h("span", { class: "status offen", text: "Entwurf" }), " vom " + datumZeit(s.entwurf.geaendert) + " · ",
						h("a", { href: `#/entwurf/${user}/${ordner}`, text: "Entwurf testen" })) : null,
					s.warning ? h("div", { class: "warnung", text: "⚠ " + s.warning }) : null),
				h("td", { text: String(s.spieler) }),
				h("td", { text: String(s.daumen || 0), title: "Daumen hoch von Spielern" }),
				h("td", { text: dauer(s.spielzeit), title: `${s.sitzungen || 0} Sitzungen – Spielzeit aller Spieler zusammen` }),
				h("td", { text: datumZeit(s.zuletzt) }),
				h("td", { text: s.leaderboard.enabled ? `Season ${s.leaderboardSeason} · ${s.scores} Einträge` : "aus" }),
				h("td", {}, fehlerText(s.fehler), s.fehlerEntwurf && s.fehlerEntwurf.arten ? h("div", { class: "leise", text: "Entwurf: " + fehlerText(s.fehlerEntwurf) }) : null),
				h("td", {}, s.live ? h("button", { type: "button", class: "knopf klein " + (s.offline ? "" : "leise"),
					text: s.offline ? "Wieder online stellen" : "Offline nehmen",
					title: s.offline ? "Spiel wieder für alle sichtbar machen" : "Spiel vorübergehend für alle anderen ausblenden – z. B. bei vielen Fehlern",
					onclick: async () => {
						let grund = null;
						if (!s.offline) {
							grund = prompt(`„${s.title}“ offline nehmen? Andere sehen es dann nicht mehr in der Übersicht, bis du es wieder online stellst.\nSpielstände und Bestenliste bleiben.\n\nGrund (optional, nur für dich und den Admin):`, "");
							if (grund === null) return;
						}
						await Bridge.json("PUT", "/api/entwickler/offline/" + s.id.split("/").map(encodeURIComponent).join("/"), { offline: !s.offline, grund });
						meldung(s.offline ? `„${s.title}“ ist wieder online.` : `„${s.title}“ ist offline – nur du und der Admin sehen es.`);
						c.replaceChildren(); SEITEN_REG["meine-spiele"](c);
					} }) : null,
					s.live && s.leaderboard.enabled ? h("button", { type: "button", class: "knopf klein leise", text: "Neue Season",
					title: "Neue, leere Bestenliste beginnen – die alte bleibt abrufbar",
					onclick: async () => {
						if (!confirm(`Neue Season für „${s.title}“ beginnen? Die Bestenliste startet leer, die alte bleibt über die Season-Auswahl abrufbar.`)) return;
						const r = await Bridge.json("POST", "/api/entwickler/season/" + s.id.split("/").map(encodeURIComponent).join("/"));
						meldung(`„${s.title}“: Season ${r.season} hat begonnen.`);
						c.replaceChildren(); SEITEN_REG["meine-spiele"](c);
					} }) : null));
		})))));

	c.append(h("h2", { text: "Fehlerberichte" }),
		h("p", { class: "leise", text: "JavaScript-Fehler, die beim Spielen in deinen Spielen auftreten – automatisch gemeldet, gleiche Fehler zusammengefasst, ohne Spielernamen. „Erledigt“ entfernt einen Eintrag; tritt der Fehler wieder auf, erscheint er neu." }));
	if (!fehler.length) return c.append(h("p", { class: "leise", text: "Keine Fehler gemeldet. 🎉" }));
	c.append(...fehler.map((f) => h("div", { class: "karte fehler-zeile" },
		h("div", {}, h("strong", { text: f.title }), f.entwurf ? h("span", { class: "status offen", text: " Entwurf " }) : null,
			h("span", { class: "leise", text: ` · ${f.anzahl}× · zuletzt ${datumZeit(f.letztes)} · ${f.browser || ""}` })),
		h("div", {}, h("code", { text: f.meldung })),
		f.quelle || f.zeile ? h("div", { class: "leise" }, "in ", h("code", { text: (f.quelle || "(Inline-Script)") + (f.zeile ? `:${f.zeile}` + (f.spalte ? `:${f.spalte}` : "") : "") })) : null,
		f.stack ? h("details", {}, h("summary", { text: "Stacktrace" }), h("pre", { text: f.stack })) : null,
		h("div", {}, h("button", { type: "button", class: "knopf klein leise", text: "Erledigt", onclick: async () => {
			await Bridge.json("DELETE", "/api/entwickler/fehler/" + f.id);
			c.replaceChildren(); SEITEN_REG["meine-spiele"](c);
		} })))));
};

// ---------- Anträge (Entwickler) ----------
SEITEN_REG["antraege"] = async (c) => {
	const [arten, meine] = await Promise.all([Bridge.json("GET", "/api/antraege/arten"), Bridge.json("GET", "/api/antraege")]);
	const eigene = spiele.slice().sort((x, y) => x.title.localeCompare(y.title, "de"));   // alle sichtbaren Spiele
	const art = h("select", { required: true }, ...Object.entries(arten).map(([k, t]) => h("option", { value: k, text: t })));
	const spiel = h("select", {}, h("option", { value: "", text: "– kein bestimmtes Spiel –" }),
		...eigene.map((s) => h("option", { value: s.id, text: s.title })));
	const text = h("textarea", { rows: "5", required: true, maxlength: "4000", placeholder: "Was soll passieren? Je genauer, desto schneller." });
	const formular = h("form", { class: "karte", onsubmit: async (e) => {
		e.preventDefault();
		try {
			await Bridge.json("POST", "/api/antraege", { art: art.value, spiel: spiel.value || null, text: text.value });
			meldung("Antrag verschickt – Admin sieht ihn im Admin-Panel. Antwort und Status erscheinen hier.");
			c.replaceChildren(); SEITEN_REG["antraege"](c);
		} catch (f) { if (!(f instanceof Bridge.SitzungAbgelaufen)) meldung(f.message); }
	} },
		h("label", {}, "Art", art), h("label", {}, "Spiel", spiel), h("label", {}, "Beschreibung", text),
		h("div", {}, h("button", { type: "submit", class: "knopf", text: "Antrag senden" })));
	c.append(h("h1", { text: "Anträge" }),
		h("p", { class: "leise", text: ich.uploader || ich.admin
			? "Fehler, Wünsche oder Dinge, die nur Admin erledigen kann (z. B. Bestenliste zurücksetzen, Spielstand wiederherstellen, Spiel umbenennen)."
			: "Dir ist ein Fehler aufgefallen, du hast eine Idee oder dein Spielstand ist weg? Schreib es hier – Admin bekommt es direkt." }),
		formular, h("h2", { text: "Meine Anträge" }));
	if (!meine.length) return c.append(h("p", { class: "leise", text: "Noch keine Anträge." }));
	c.append(...meine.map((a) => h("div", { class: "karte" },
		h("div", {}, h("span", { class: "status " + a.status, text: a.status }), " ",
			h("strong", { text: arten[a.art] || a.art }), a.spiel ? h("span", { class: "leise", text: " · " + titelVon(a.spiel) }) : null,
			h("span", { class: "leise", text: " · " + datumZeit(a.erstellt) })),
		h("div", { text: a.text }),
		a.antwort ? h("div", { class: "antwort" }, h("strong", { text: "Antwort vom Admin: " }), a.antwort) : null)));
};

// ---------- Profil (Zentrale 1.2.0): Spielzeit, Erfolge, Bestplätze ----------
SEITEN_REG["profil"] = async (c) => {
	const d = await Bridge.json("GET", "/api/profil/" + encodeURIComponent(profilName));
	c.append(h("h1", { text: d.ich ? "Mein Profil" : "Profil von " + d.name }),
		h("div", { class: "profil-zahlen" },
			h("div", {}, h("b", { text: dauer(d.sekunden) }), "Spielzeit"),
			h("div", {}, h("b", { text: String(d.spiele.length) }), "Spiele"),
			h("div", {}, h("b", { text: String(d.erfolge) }), "Erfolge")));
	if (!d.spiele.length) return c.append(h("p", { class: "leise", text: "Noch nichts gespielt." }));
	c.append(h("div", { class: "tabelle-rahmen" }, h("table", { class: "tabelle" },
		h("thead", {}, h("tr", {}, ...["Spiel", "Spielzeit", "Platz (aktuelle Season)", "Erfolge"].map((t) => h("th", { text: t })))),
		h("tbody", {}, d.spiele.map((s) => h("tr", {},
			h("td", {}, h("a", { href: "#/spiel/" + s.id, text: s.title })),
			h("td", { text: dauer(s.sekunden) }),
			h("td", { text: s.platz ? s.platz + "." : "–" }),
			h("td", {}, s.erfolgeGesamt ? `${s.erfolge.length}/${s.erfolgeGesamt}` : "–",
				s.erfolge.length ? h("div", { class: "leise", text: s.erfolge.map((e) => "🏆 " + e.titel).join(" · ") }) : null)))))));
};

// ---------- Meine Anmeldungen (E55): wo, mit welchem Gerät, wann ----------
SEITEN_REG["anmeldungen"] = async (c) => {
	c.append(h("h1", { text: "Meine Anmeldungen" }),
		h("p", { class: "leise", text: "Jede Anmeldung per E-Mail-Code gilt eine Woche auf einem Gerät. Hier siehst du, wo und mit welchem Gerät du angemeldet warst. Ein Eintrag, den du nicht kennst? Abmelden und dem Admin Bescheid geben – er kann alle Sitzungen in Cloudflare widerrufen." }));
	const liste = await Bridge.json("GET", "/api/meine/anmeldungen");
	if (!liste.length) return c.append(h("p", { text: "Noch keine Anmeldungen aufgezeichnet." }));
	c.append(anmeldeTabelle(liste, false));
};

function anmeldeTabelle(liste, mitSpieler) {
	return h("div", { class: "tabelle-rahmen" }, h("table", { class: "tabelle" },
		h("thead", {}, h("tr", {}, ...[...(mitSpieler ? ["Spieler"] : []), "Gerät", "Ort", "IP", "Angemeldet", "Zuletzt aktiv"].map((t) => h("th", { text: t })))),
		h("tbody", {}, liste.map((a) => h("tr", {},
			mitSpieler ? h("td", { text: a.player }) : null,
			h("td", {}, a.geraet, a.aktuell ? h("span", { class: "status erledigt", text: " dieses Gerät " }) : null),
			h("td", { text: a.ort || "–" }),
			h("td", { text: a.ip || "–" }),
			h("td", { text: a.sitzung ? datumZeit(new Date(a.sitzung * 1000).toISOString()) : "–" }),
			h("td", { text: datumZeit(a.letzte) }))))));
}

