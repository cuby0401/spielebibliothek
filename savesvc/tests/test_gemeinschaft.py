"""Zentrale 1.2.0: Spielzeit, Glocke, Erfolge, Profil, Spiel der Woche, Tags, Speicher."""
import json

import sqlite3

import pytest

from .test_verwaltung import iclient, upload  # noqa: F401 (Fixtures)

ADMIN, SPIELER1 = "admin1@example.com", "spieler1@example.com"


@pytest.fixture
def ohne_takt(monkeypatch):
    import savesvc.app as appmod
    monkeypatch.setattr(appmod, "SCORE_ABSTAND", 0.0)


def spielzeit(client, h, sek, spiel="admin1/zaehler", neu=False):
    return client.post(f"/api/spielzeit/{spiel}", json={"sekunden": sek, "neu": neu}, headers=h)


def test_spielzeit(client):
    p = client.als(SPIELER1)
    assert spielzeit(client, p, 60, neu=True).status_code == 204
    assert spielzeit(client, p, 45).status_code == 204
    assert spielzeit(client, p, 121).status_code == 422
    spielzeit(client, p, 30)
    assert spielzeit(client, p, 30).status_code == 429          # höchstens 3 Meldungen je Minute
    s = {x["id"]: x for x in client.get("/api/games", headers=p).json()}["admin1/zaehler"]
    assert s["spielzeit"] == 135 and s["meineSpielzeit"] == 135
    # Simulation zählt nicht in der Gesamtzeit
    spielzeit(client, {**client.als(), "X-Ansicht": "spieler"}, 100)
    assert {x["id"]: x for x in client.get("/api/games", headers=p).json()}["admin1/zaehler"]["spielzeit"] == 135
    assert client.put("/api/einstellungen", json={"sortierung": "meistgespielt"}, headers=p).status_code == 200


def test_glocke_ueberholt_und_antrag(client, ohne_takt):
    s, p = client.als(), client.als(SPIELER1)
    client.post("/api/score/admin1/zaehler", json={"score": 10}, headers=p)
    client.post("/api/score/admin1/zaehler", json={"score": 20}, headers=s)          # admin1 überholt spieler1
    m = client.get("/api/meldungen", headers=p).json()
    assert m["ungelesen"] == 1 and "admin1 hat dich" in m["liste"][0]["text"]
    assert client.post("/api/meldungen/gelesen", headers=p).status_code == 204
    assert client.get("/api/meldungen", headers=p).json()["ungelesen"] == 0
    client.post("/api/score/admin1/zaehler", json={"score": 15}, headers=p)          # verbessert, aber nicht vorbei
    assert client.get("/api/meldungen", headers=s).json()["ungelesen"] == 0
    # Anfrage beantwortet → Meldung an den Absender
    aid = client.post("/api/antraege", json={"art": "fehler", "text": "Geht nicht"}, headers=p).json()["id"]
    client.patch(f"/api/admin/antraege/{aid}", json={"status": "erledigt", "antwort": "Behoben"}, headers=s)
    assert "Behoben" in client.get("/api/meldungen", headers=p).json()["liste"][0]["text"]


def test_erfolge_und_profil(client, umgebung):
    spiel = umgebung.spiele / "admin1" / "zaehler"
    meta = json.loads((spiel / "game.json").read_text())
    meta["erfolge"] = [{"id": "erster", "titel": "Erster Klick", "beschreibung": "Einmal geklickt"},
                       {"id": "geheim", "titel": "Versteckt", "geheim": True}, {"id": "UNGÜLTIG"}]
    meta["tags"] = ["Klicker", "klicker", "Test"]
    (spiel / "game.json").write_text(json.dumps(meta))
    p = client.als(SPIELER1)
    assert client.post("/api/erfolg/admin1/zaehler", json={"id": "erster"}, headers=p).json()["neu"] is True
    assert client.post("/api/erfolg/admin1/zaehler", json={"id": "erster"}, headers=p).json()["neu"] is False
    assert client.post("/api/erfolg/admin1/zaehler", json={"id": "gibtsnicht"}, headers=p).status_code == 422
    liste = client.get("/api/erfolge/admin1/zaehler", headers=p).json()
    assert [e["id"] for e in liste] == ["erster", "geheim"] and liste[0]["freigeschaltet"] and liste[1]["titel"] == "???"
    assert "Erster Klick" in client.get("/api/meldungen", headers=p).json()["liste"][0]["text"]
    g = {x["id"]: x for x in client.get("/api/games", headers=p).json()}["admin1/zaehler"]
    assert g["tags"] == ["Klicker", "Test"] and g["erfolgeAnzahl"] == 2
    spielzeit(client, p, 60)
    pr = client.get("/api/profil/spieler1", headers=client.als()).json()
    assert pr["erfolge"] == 1 and pr["sekunden"] == 60 and pr["spiele"][0]["erfolgeGesamt"] == 2 and pr["ich"] is False
    # 1.4.1: gespielte Spiele mit Entwickler – spieler1 hat admin1/zaehler gespielt, gehört ihm aber nicht
    eigene = sum(1 for g in client.get("/api/games", headers=p).json() if g["author"] == "spieler1")
    assert pr["spiele"][0]["author"] == "admin1" and pr["eigene"] == eigene
    assert client.get("/api/profil/admin1", headers=client.als()).json()["eigene"] >= 1
    assert client.get("/api/profil/niemand", headers=p).status_code == 404


def test_spiel_der_woche(client, ohne_takt, umgebung):
    s, p = client.als(), client.als(SPIELER1)
    client.post("/api/score/admin1/zaehler", json={"score": 99}, headers=p)          # vor der Woche
    with sqlite3.connect(umgebung.db) as v:
        v.execute("UPDATE scores SET created_at='2026-01-01T00:00:00+00:00'")
    assert client.put("/api/admin/spiel-der-woche/spieler1/snake", headers=s).status_code == 409   # ohne Bestenliste
    assert client.put("/api/admin/spiel-der-woche/admin1/zaehler", headers=p).status_code == 403
    d = client.put("/api/admin/spiel-der-woche/admin1/zaehler", headers=s).json()
    assert d["id"] == "admin1/zaehler" and d["bestenliste"] == []
    client.post("/api/score/admin1/zaehler", json={"score": 5}, headers=p)
    w = client.get("/api/leaderboard/admin1/zaehler?woche=true", headers=p).json()
    assert [e["score"] for e in w["entries"]] == [5]                              # nur Einträge dieser Woche
    assert {x["id"]: x for x in client.get("/api/games", headers=p).json()}["admin1/zaehler"]["spielDerWoche"] is True
    assert "Spiel der Woche" in client.get("/api/meldungen", headers=p).json()["liste"][-1]["text"]
    assert client.delete("/api/admin/spiel-der-woche", headers=s).status_code == 204
    assert client.get("/api/spiel-der-woche", headers=p).json() is None


def test_simulation_leert_auch_neue_tabellen(client):
    sim = {**client.als(), "X-Ansicht": "spieler"}
    spielzeit(client, sim, 50)
    client.post("/api/admin/ansicht/spieler/zuruecksetzen", headers=client.als())
    assert {x["id"]: x for x in client.get("/api/games", headers=sim).json()}["admin1/zaehler"]["meineSpielzeit"] == 0


def test_admin_platte(client, upload):
    d = client.get("/api/admin/uebersicht", headers=client.als()).json()
    assert d["platte"]["gesamt"] > 0 and d["kontingent"] == 1024 * 1024 * 1024


# ---------- Glocke: Favoriten, Fehler, Anfragen (wichtig) ----------

def test_updates_nur_an_favoriten(iclient):
    c = iclient
    c.put("/api/einstellungen", json={"favoriten": ["admin1/zaehler"]}, headers=c.als(SPIELER1))
    T = {"X-Intern-Token": "geheim"}
    assert c.post("/intern/meldung", json={"an": "favoriten:admin1/zaehler", "text": "Zähler 1.1.0"}, headers=T).status_code == 204
    assert c.get("/api/meldungen", headers=c.als(SPIELER1)).json()["liste"][0]["text"] == "Zähler 1.1.0"
    assert c.get("/api/meldungen", headers=c.als()).json()["liste"] == []          # admin1 hat es nicht als Favorit


def test_neuer_fehler_meldet_sich_beim_entwickler(client):
    p = client.als(SPIELER1)
    melde = lambda m: client.post("/api/fehler/spieler1/snake", json={"meldung": m, "quelle": "a.js", "zeile": 3}, headers=client.als())
    melde("TypeError: x"); melde("TypeError: x"); melde("ReferenceError: y")
    m = client.get("/api/meldungen", headers=p).json()
    assert m["wichtigUngelesen"] == 1 and "TypeError" in m["liste"][0]["text"]     # nur eine je Spiel und Stunde
    assert m["liste"][0]["wichtig"] is True


def test_spiel_antrag_geht_nur_an_entwickler(client):
    """1.3.0: Anfrage zu einem Spiel → nur dessen Entwickler. Der Admin bekommt keine Glocke und keine Zahl."""
    r = client.post("/api/antraege", json={"art": "fehler", "spiel": "spieler1/snake", "text": "Stürzt ab"}, headers=client.als())
    assert r.json()["an"] == "spieler1"
    assert client.get("/api/meldungen", headers=client.als()).json()["liste"] == []                   # admin1 (Admin): nichts
    pm = client.get("/api/meldungen", headers=client.als(SPIELER1)).json()
    assert pm["wichtigUngelesen"] == 1 and "Anfrage zu" in pm["liste"][0]["text"]
    assert client.get("/api/admin/uebersicht", headers=client.als()).json()["offeneAntraege"] == 0
    # Spieler 1 sieht und beantwortet ihn – admin1 bekommt die Antwort in die Glocke
    liste = client.get("/api/entwickler/antraege", headers=client.als(SPIELER1)).json()
    assert len(liste) == 1 and liste[0]["zustaendig"] == "spieler1"
    assert client.patch(f"/api/entwickler/antraege/{liste[0]['id']}", json={"status": "erledigt", "antwort": "Behoben"},
                        headers=client.als(SPIELER1)).status_code == 200
    mein = client.get("/api/antraege", headers=client.als()).json()[0]
    assert mein["status"] == "erledigt" and mein["beantwortet_von"] == "spieler1"
    assert "(spieler1): Behoben" in client.get("/api/meldungen", headers=client.als()).json()["liste"][0]["text"]
    # Admin sieht ihn trotzdem (nur zur Info)
    assert client.get("/api/admin/antraege", headers=client.als()).json()[0]["zustaendig"] == "spieler1"


def test_admin_antraege_und_fremde_spiel_antraege(client):
    # ohne Spiel bzw. Spielstand → Admin (mit Glocke und Zahl)
    assert client.post("/api/antraege", json={"art": "spielstand", "spiel": "spieler1/snake", "text": "Stand weg"},
                       headers=client.als(SPIELER1)).json()["an"] == "admin"
    assert client.post("/api/antraege", json={"art": "wunsch", "text": "Dunkles Design"}, headers=client.als(SPIELER1)).json()["an"] == "admin"
    assert client.get("/api/admin/uebersicht", headers=client.als()).json()["offeneAntraege"] == 2
    assert client.get("/api/meldungen", headers=client.als()).json()["wichtigUngelesen"] == 2
    # Spiel-Anfrage zu admin1/zaehler: admin1 ist hier Entwickler → bekommt ihn als Entwickler, aber er zählt nicht im Admin-Panel
    aid = client.post("/api/antraege", json={"art": "wunsch", "spiel": "admin1/zaehler", "text": "Mehr Zahlen"}, headers=client.als(SPIELER1)).json()["id"]
    assert client.get("/api/admin/uebersicht", headers=client.als()).json()["offeneAntraege"] == 2
    # spieler1 darf fremde Spiel-Anfragen nicht beantworten
    assert client.patch(f"/api/entwickler/antraege/{aid}", json={"status": "erledigt"}, headers=client.als(SPIELER1)).status_code == 404
    assert client.patch(f"/api/entwickler/antraege/{aid}", json={"status": "erledigt"}, headers=client.als()).status_code == 200


def test_waechter_meldet_probleme(monkeypatch, umgebung):
    from types import SimpleNamespace
    from savesvc import waechter
    gesendet = []
    monkeypatch.setattr(waechter.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(OSError("weg")))
    monkeypatch.setattr(waechter.urllib.request, "build_opener", lambda *a: SimpleNamespace(open=lambda *a, **k: SimpleNamespace(status=302)))
    e = SimpleNamespace(spiele_dir=umgebung.spiele, backup_ziel=None, ha_webhook="")
    db = SimpleNamespace(zaehlen=lambda: {}, schreibtest=lambda: None)
    def upload(*a):
        raise RuntimeError("Upload weg")
    probleme = waechter.pruefen(e, db, upload)
    assert any("Upload-Dienst" in p for p in probleme) and any("Caddy" in p for p in probleme)
    assert not any("beschreibbar" in p for p in probleme)
    assert not any("außen" in p for p in probleme)                                 # 302 von Cloudflare Access = erreichbar
    waechter.ha_senden(e, "test")                                                     # ohne URL: tut nichts, kein Fehler


def test_waechter_merkt_schreibschutz(monkeypatch, umgebung, tmp_path):
    """06.11.2026: saves.db war schreibgeschützt, Lesen ging weiter – der Wächter muss das merken (1.3.0)."""
    import sqlite3
    from types import SimpleNamespace
    from savesvc import waechter
    from savesvc.db import Datenbank
    monkeypatch.setattr(waechter.urllib.request, "urlopen", lambda *a, **k: SimpleNamespace(status=200))
    monkeypatch.setattr(waechter.urllib.request, "build_opener", lambda *a: SimpleNamespace(open=lambda *a, **k: SimpleNamespace(status=302)))
    e = SimpleNamespace(spiele_dir=umgebung.spiele, backup_ziel=None, ha_webhook="")
    db = Datenbank(tmp_path / "w.db")
    db.schreibtest(); db.schreibtest()                                               # zweimal: Upsert klappt
    assert waechter.pruefen(e, db, lambda *a: {"ok": True}) == []
    def schreibgeschuetzt():
        raise sqlite3.OperationalError("attempt to write a readonly database")
    monkeypatch.setattr(db, "schreibtest", schreibgeschuetzt)
    probleme = waechter.pruefen(e, db, lambda *a: {"ok": True})
    assert len(probleme) == 1 and "nicht beschreibbar" in probleme[0] and "saves.db-wal" in probleme[0]


# ---------- Anmeldungen (E55) und Probe-Zentrale (E56) ----------

def test_anmeldungen(client):
    h = {**client.als(SPIELER1), "User-Agent": "Mozilla/5.0 (iPad; CPU OS 18) Safari/605.1", "Cf-Connecting-Ip": "203.0.113.7",
         "Cf-Ipcountry": "DE", "Cf-Ipcity": "Berlin"}
    client.get("/api/me", headers=h)
    client.get("/api/me", headers=h)                                   # gleiche Sitzung, gleiches Gerät → ein Eintrag
    client.get("/api/me", headers={**client.als(SPIELER1), "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130"})
    liste = client.get("/api/meine/anmeldungen", headers=h).json()
    assert len(liste) == 2
    ipad = next(a for a in liste if a["geraet"] == "Safari (iPad)")
    assert ipad["ip"] == "203.0.113.7" and ipad["ort"] == "Berlin, DE" and ipad["aktuell"] is True
    assert {a["player"] for a in client.get("/api/admin/anmeldungen", headers=client.als()).json()} >= {"spieler1"}
    assert client.get("/api/admin/anmeldungen", headers=client.als(SPIELER1)).status_code == 403


def test_probe_freigabe(umgebung, rsa_schluessel, token):
    from fastapi.testclient import TestClient
    from savesvc.app import erstellen
    from savesvc.config import Einstellungen
    from .conftest import AUD, TEAM, Schluessel
    def app(probe):
        e = Einstellungen(team_domain=TEAM, audience=AUD, users_file=umgebung.users, spiele_dir=umgebung.spiele,
                          db_path=umgebung.db, dev_user=None, probe=probe, zentrale_commit="abc1234", zentrale_version="1.2.0")
        return TestClient(erstellen(e, schluessel_quelle=Schluessel(rsa_schluessel.public_key())))
    h = {"Cf-Access-Jwt-Assertion": token(), "X-Bibliothek": "1"}
    live = app(False)
    assert live.post("/api/admin/probe/freigeben", headers=h).status_code == 409   # nur in der Probe
    probe = app(True)
    assert probe.get("/api/me", headers=h).json()["probe"] is True
    d = probe.post("/api/admin/probe/freigeben", json={"notiz": "alles getestet"}, headers=h).json()
    assert d["commit"] == "abc1234" and d["notiz"] == "alles getestet"
    assert json.loads((umgebung.db.parent / "freigabe.json").read_text())["commit"] == "abc1234"
    assert probe.get("/api/admin/probe", headers=h).json()["freigabe"]["version"] == "1.2.0"
    assert probe.delete("/api/admin/probe/freigeben", headers=h).status_code == 204
    assert not (umgebung.db.parent / "freigabe.json").exists()


# ---------- Zentrale 1.2.1: Meldungen ablegen, Verbindungen trennen, Profil ohne Testspiele ----------

def test_meldungen_archivieren_und_loeschen(iclient):
    c, T = iclient, {"X-Intern-Token": "geheim"}
    for t in ("eins", "zwei", "drei"):
        c.post("/intern/meldung", json={"an": "*", "text": "🎮 " + t}, headers=T)
    p = c.als(SPIELER1)
    liste = c.get("/api/meldungen", headers=p).json()["liste"]
    assert [m["text"] for m in liste] == ["drei", "zwei", "eins"]                  # Emoji am Anfang entfernt
    assert c.post(f"/api/meldungen/{liste[0]['id']}/archivieren", headers=p).status_code == 204
    assert c.delete(f"/api/meldungen/{liste[1]['id']}", headers=p).status_code == 204
    assert [m["text"] for m in c.get("/api/meldungen", headers=p).json()["liste"]] == ["eins"]
    assert [m["text"] for m in c.get("/api/meldungen?archiv=true", headers=p).json()["liste"]] == ["drei"]
    assert len(c.get("/api/meldungen", headers=c.als()).json()["liste"]) == 3      # andere Spieler unberührt
    c.post(f"/api/meldungen/{liste[0]['id']}/zurueck", headers=p)
    assert c.post("/api/meldungen/alle-archivieren", headers=p).json()["archiviert"] >= 2
    m = c.get("/api/meldungen", headers=p).json()
    assert m["liste"] == [] and m["ungelesen"] == 0
    assert c.delete("/api/meldungen/99999", headers=p).status_code == 404


def test_verbindung_trennen(client, token):
    import time as t
    alt = {"Cf-Access-Jwt-Assertion": token(email=SPIELER1), "X-Bibliothek": "1", "User-Agent": "Mozilla/5.0 (iPad) Safari/605"}
    client.get("/api/me", headers=alt)
    t.sleep(1.1)                                                                   # neue Anmeldung = anderes iat
    neu = {"Cf-Access-Jwt-Assertion": token(email=SPIELER1), "X-Bibliothek": "1", "User-Agent": "Mozilla/5.0 (Macintosh) Chrome/130"}
    client.get("/api/me", headers=neu)                                           # die Seite ruft /api/me immer zuerst auf
    liste = client.get("/api/meine/anmeldungen", headers=neu).json()
    ipad = next(a for a in liste if "iPad" in a["geraet"])
    jetzt = next(a for a in liste if a["aktuell"])
    assert client.post("/api/meine/anmeldungen/trennen", json={"sitzung": jetzt["sitzung"]}, headers=neu).status_code == 409
    assert client.post("/api/meine/anmeldungen/trennen", json={"sitzung": ipad["sitzung"]}, headers=neu).status_code == 204
    r = client.get("/api/me", headers=alt)
    assert r.status_code == 401 and r.json()["detail"] == "Sitzung getrennt"
    assert client.get("/api/me", headers=neu).status_code == 200
    assert next(a for a in client.get("/api/meine/anmeldungen", headers=neu).json() if "iPad" in a["geraet"])["getrennt"] is True
    # Admin kann trennen, andere nicht
    assert client.post("/api/admin/anmeldungen/trennen", json={"player": "spieler1", "sitzung": jetzt["sitzung"]}, headers=neu).status_code == 403
    assert client.post("/api/admin/anmeldungen/trennen", json={"player": "spieler1", "sitzung": jetzt["sitzung"]}, headers=client.als()).status_code == 204
    assert client.get("/api/me", headers=neu).status_code == 401


def test_profil_ohne_testspiele(client):
    p = client.als(SPIELER1)
    client.post("/api/spielzeit/admin1/zaehler", json={"sekunden": 60}, headers=p)
    client.patch("/api/admin/spiele/admin1/zaehler", json={"testspiel": True}, headers=client.als())
    assert client.get("/api/profil/spieler1", headers=client.als()).json()["spiele"] == []   # auch für Admins nicht
