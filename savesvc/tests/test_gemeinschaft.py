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
    # Antrag beantwortet → Meldung an den Antragsteller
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


# ---------- Glocke: Favoriten, Fehler, Anträge (wichtig) ----------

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


def test_antrag_meldet_sich_bei_admin_und_entwickler(client):
    client.post("/api/antraege", json={"art": "fehler", "spiel": "spieler1/snake", "text": "Stürzt ab"}, headers=client.als("admin1@example.com"))
    # admin1 ist Admin → Meldung an admin1; spieler1 ist Besitzer → Meldung an spieler1
    assert "Neuer Antrag" in client.get("/api/meldungen", headers=client.als()).json()["liste"][0]["text"]
    pm = client.get("/api/meldungen", headers=client.als(SPIELER1)).json()
    assert pm["wichtigUngelesen"] == 1 and "meldet einen Fehler" in pm["liste"][0]["text"]


def test_waechter_meldet_probleme(monkeypatch, umgebung):
    from types import SimpleNamespace
    from savesvc import waechter
    gesendet = []
    monkeypatch.setattr(waechter.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(OSError("weg")))
    monkeypatch.setattr(waechter.urllib.request, "build_opener", lambda *a: SimpleNamespace(open=lambda *a, **k: SimpleNamespace(status=302)))
    e = SimpleNamespace(spiele_dir=umgebung.spiele, backup_ziel=None, ha_webhook="")
    db = SimpleNamespace(zaehlen=lambda: {})
    def upload(*a):
        raise RuntimeError("Upload weg")
    probleme = waechter.pruefen(e, db, upload)
    assert any("Upload-Dienst" in p for p in probleme) and any("Caddy" in p for p in probleme)
    assert not any("außen" in p for p in probleme)                                 # 302 von Cloudflare Access = erreichbar
    waechter.ha_senden(e, "test")                                                     # ohne URL: tut nichts, kein Fehler
