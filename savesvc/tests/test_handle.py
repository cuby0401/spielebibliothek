"""Zentrale 1.5.0 (E82): Handle ändern – alle 30 Tage, frühere bleiben reserviert, nichts anderes ändert sich."""
from datetime import datetime, timedelta, timezone

import os

import pytest

from savesvc.db import Datenbank

from .test_verwaltung import upload  # noqa: F401 (Fixture)

pytestmark = pytest.mark.skipif(os.environ.get("TEST_IDENTITAET_UUID") == "0", reason="setzt UUIDs voraus (1.5.0)")

SPIELER1 = "spieler1@example.com"


def _alt_machen(umgebung, pid, tage):
    with Datenbank(umgebung.db).verbindung() as v:
        v.execute("UPDATE personen SET handle_seit=? WHERE name=?", ((datetime.now(timezone.utc) - timedelta(days=tage)).isoformat(), pid))


def test_handle_aendern_und_frist(client, umgebung, pid):
    p = client.als(SPIELER1)
    client.put("/api/save/admin1/zaehler/stand", json={"data": {"level": 9}}, headers=p)
    client.post("/api/score/admin1/zaehler", json={"score": 77}, headers=p)
    k = client.get("/api/mein/konto", headers=p).json()
    assert k["handle"] == "spieler1" and k["handleAb"] is None                    # noch nie geändert → sofort
    # Regeln
    for falsch, code in (("ph", 422), ("Nick ipp", 422), ("-nick", 422), ("x" * 21, 422), ("admin", 409), ("admin1", 409), ("spieler1", 409)):
        assert client.put("/api/mein/handle", json={"handle": falsch}, headers=p).status_code == code, falsch
    r = client.put("/api/mein/handle", json={"handle": "@Nick_Dev"}, headers=p)
    assert r.status_code == 200 and r.json()["handle"] == "nick_dev" and r.json()["handleAb"]
    # Überall das neue Handle, Spielstände und Bestenliste unverändert, Spieleordner bleibt
    assert client.get("/api/me", headers=p).json()["player"] == "nick_dev"
    assert client.get("/api/me", headers=p).json()["konto"] == "spieler1"
    assert client.get("/api/save/admin1/zaehler/stand", headers=p).json()["data"] == {"level": 9}
    assert [e["player"] for e in client.get("/api/leaderboard/admin1/zaehler", headers=p).json()["entries"]] == ["nick_dev"]
    assert {s["author"] for s in client.get("/api/games", headers=p).json() if s["id"].startswith("spieler1/")} == {"nick_dev"}
    assert "spieler1/snake" in {s["id"] for s in client.get("/api/entwickler/spiele", headers=p).json()}
    # Alte Profil-Adresse leitet weiter
    assert client.get("/api/profil/spieler1", headers=client.als()).json()["name"] == "nick_dev"
    # Frist: erst nach 30 Tagen wieder
    r = client.put("/api/mein/handle", json={"handle": "nick2"}, headers=p)
    assert r.status_code == 409 and "30 Tage" in r.json()["detail"]
    _alt_machen(umgebung, pid("nick_dev"), 31)
    assert client.put("/api/mein/handle", json={"handle": "nick2"}, headers=p).json()["handle"] == "nick2"
    # Frühere Handles sind reserviert – für andere; die Person selbst darf zurück
    assert client.post("/api/admin/personen/admin1/handle", json={"handle": "nick_dev"}, headers=client.als()).status_code == 409
    _alt_machen(umgebung, pid("nick2"), 31)
    assert client.put("/api/mein/handle", json={"handle": "spieler1"}, headers=p).json()["handle"] == "spieler1"
    # Zeitleiste und Protokoll
    person = client.get("/api/admin/personen/spieler1", headers=client.als()).json()
    assert any("@nick_dev → @nick2" in z["text"] for z in person["zeitleiste"])


def test_admin_ohne_frist_und_adminrechte_bleiben(client, umgebung):
    s = client.als()
    assert client.post("/api/admin/personen/admin1/handle", json={"handle": "admin1_neu"}, headers=s).json()["handle"] == "admin1_neu"
    assert client.post("/api/admin/personen/admin1_neu/handle", json={"handle": "chef"}, headers=s).json()["handle"] == "chef"
    me = client.get("/api/me", headers=s).json()
    assert me["player"] == "chef" and me["admin"] is True                      # ADMINS=admin1 gilt weiter (über die UUID)
    assert client.get("/api/admin/personen/admin1", headers=s).json()["handle"] == "chef"   # Ordnername findet die Person


def test_spieler_kann_fremdes_handle_nicht_aendern(client, upload):  # noqa: F811
    p = client.als(SPIELER1)
    assert client.post("/api/admin/personen/admin1/handle", json={"handle": "boese"}, headers=p).status_code == 403
    assert client.put("/api/mein/handle", json={"handle": "neu_name", "player": "admin1"}, headers=p).json()["handle"] == "neu_name"
    assert client.get("/api/me", headers=client.als()).json()["player"] == "admin1"


def test_simulation_aendert_nichts(client):
    r = client.put("/api/mein/handle", json={"handle": "simuliert"}, headers={**client.als(), "X-Ansicht": "spieler"})
    assert r.status_code == 409


def test_personennummer_und_geloeschte_person(client, upload, pid):  # noqa: F811
    s = client.als()
    nr = client.get("/api/admin/personen/spieler1", headers=s).json()["nr"]
    assert client.get(f"/api/admin/personen/P-{nr:04d}", headers=s).json()["handle"] == "spieler1"
    assert client.get("/api/admin/personen/P-9999", headers=s).status_code == 404
    client.post("/api/score/admin1/zaehler", json={"score": 5}, headers=client.als(SPIELER1))
    client.post("/api/admin/personen/spieler1/archivieren", headers=s)
    assert client.post("/api/admin/personen/spieler1/loeschen", json={"bestaetigung": "spieler1"}, headers=s).status_code == 200
    # überall „gelöschte Person“, die Karte bleibt über die Nummer erreichbar
    assert [e["player"] for e in client.get("/api/leaderboard/admin1/zaehler", headers=s).json()["entries"]] == ["gelöschte Person"]
    assert client.get(f"/api/admin/personen/P-{nr:04d}", headers=s).json()["status"] == "geloescht"
    assert client.get("/api/profil/spieler1", headers=s).status_code == 404


def test_geloeschte_person_auch_fuer_admin_anonym(client, upload, pid):  # noqa: F811
    """Besitzer, 10.11.2026: Nach dem Löschen steht auch im Admin-Bereich nirgends mehr ein Handle, ein früheres Handle oder
    der Ordnername – Liste, Karte, Prüfprotokoll und Auskunft zeigen „gelöschte Person“, erreichbar nur über die Nummer."""
    s = client.als()
    client.get("/api/me", headers=client.als(SPIELER1))
    assert client.post("/api/admin/personen/spieler1/handle", json={"handle": "nick_neu"}, headers=s).status_code == 200
    nr = client.get("/api/admin/personen/nick_neu", headers=s).json()["nr"]
    client.post("/api/admin/personen/nick_neu/archivieren", headers=s)
    assert client.post("/api/admin/personen/nick_neu/loeschen", json={"bestaetigung": "nick_neu"}, headers=s).status_code == 200
    karte = client.get(f"/api/admin/personen/P-{nr:04d}", headers=s)
    liste = client.get("/api/admin/personen", headers=s)
    protokoll = client.get("/api/admin/protokoll", headers=s)
    auskunft = client.get(f"/api/admin/personen/P-{nr:04d}/export", headers=s)
    for r in (karte, liste, protokoll, auskunft):
        assert r.status_code == 200
        assert "spieler1" not in r.text.lower() and "nick_neu" not in r.text.lower(), r.text[:400]
    k = karte.json()
    assert k["handle"] == "gelöschte Person" and k["alteHandles"] == [] and k["alt_name"] is None and k["status"] == "geloescht"
    assert any(p["handle"] == "gelöschte Person" and p["nr"] == nr for p in liste.json()["personen"])
    # Andere Personen bleiben unberührt, das Handle bleibt für niemanden frei
    assert any(p["handle"] == "admin1" for p in liste.json()["personen"])
    assert client.put("/api/mein/handle", json={"handle": "nick_neu"}, headers=s).status_code == 409
