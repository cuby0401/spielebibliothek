"""Zentrale 1.5.0: Zugriffstests mit fremden IDs (E81, Plan „Identität und CRM“ → Sicherheit).

Ein normaler Spieler (spieler1) versucht auf jedem Weg, an Daten anderer zu kommen oder Admin-Rechte zu nutzen – mit
Handles UND mit UUIDs. Jeder Versuch muss scheitern. Wer jemand ist, kommt nur aus der Anmeldung; eine UUID oder ein
Handle in Adresse, Formular oder Parameter berechtigt nie zu etwas.
"""
import re

import os

import pytest

from savesvc import identitaet

from .test_verwaltung import upload  # noqa: F401 (Fixture)

pytestmark = pytest.mark.skipif(os.environ.get("TEST_IDENTITAET_UUID") == "0", reason="setzt UUIDs voraus (1.5.0)")

SPIELER1 = "spieler1@example.com"


@pytest.fixture
def lage(client, upload, umgebung):  # noqa: F811
    admin1, spieler1 = client.als(), client.als(SPIELER1)
    client.get("/api/me", headers=admin1); client.get("/api/me", headers=spieler1)
    client.put("/api/save/admin1/zaehler/stand", json={"data": {"geheim": "ADMIN-STAND"}}, headers=admin1)
    a = client.post("/api/antraege", json={"art": "sonstiges", "text": "ADMIN-PRIVAT bitte nur für den Admin"}, headers=admin1).json()
    reg = identitaet.Register(umgebung.db)
    assert reg.aktiv(), "Zugriffstests laufen mit UUIDs im Hintergrund"
    return {"admin1": admin1, "spieler1": spieler1, "antrag": a["id"], "admin1_id": reg.id_von("admin1"), "spieler1_id": reg.id_von("spieler1")}


def test_admin_endpunkte_fuer_spieler_gesperrt(client, lage):
    """Jeder Endpunkt unter /api/admin/ – jede Methode, Person per Handle und per UUID – antwortet 403 (oder 401)."""
    werte_handle = {"name": "admin1", "user": "admin1", "game": "zaehler", "email": "admin1@example.com", "rolle": "spieler"}
    werte_uuid = {**werte_handle, "name": lage["admin1_id"]}
    geprueft = 0
    for route in client.app.routes:
        pfad = getattr(route, "path", "")
        if not pfad.startswith("/api/admin/"):
            continue
        for methode in sorted(getattr(route, "methods", set()) - {"HEAD", "OPTIONS"}):
            for werte in (werte_handle, werte_uuid):
                url = re.sub(r"{(\w+)}", lambda m: str(werte.get(m.group(1), "1")), pfad)
                r = client.request(methode, url, headers=lage["spieler1"], json={})
                geprueft += 1
                assert r.status_code in (401, 403), f"{methode} {url} → {r.status_code}: {r.text[:200]}"
                assert "ADMIN-" not in r.text
    assert geprueft > 80


def test_fremde_anfrage_nicht_lesbar(client, lage):
    r = client.get(f"/api/antraege/{lage['antrag']}", headers=lage["spieler1"])
    assert r.status_code in (403, 404) and "ADMIN-PRIVAT" not in r.text
    assert "ADMIN-PRIVAT" not in client.get("/api/antraege", headers=lage["spieler1"]).text
    assert client.patch(f"/api/antraege/{lage['antrag']}", json={"status": "erledigt"}, headers=lage["spieler1"]).status_code in (403, 404)


def test_fremder_spielstand_nicht_lesbar(client, lage):
    """Spielstände hängen am angemeldeten Spieler – der Spielordner „admin1“ in der Adresse ist das Spiel, nicht die Person."""
    r = client.get("/api/save/admin1/zaehler/stand", headers=lage["spieler1"])
    assert "ADMIN-STAND" not in r.text
    assert "ADMIN-STAND" not in client.get("/api/meine/spielstaende", headers=lage["spieler1"]).text


def test_player_in_parameter_und_formular_wirkt_nicht(client, lage):
    for wer in ("admin1", lage["admin1_id"]):
        assert "ADMIN-STAND" not in client.get(f"/api/meine/spielstaende?player={wer}", headers=lage["spieler1"]).text
        assert "ADMIN-STAND" not in client.get(f"/api/save/admin1/zaehler/stand?player={wer}", headers=lage["spieler1"]).text
        # Speichern mit fremdem Namen im Formular landet trotzdem beim angemeldeten Spieler
        client.put(f"/api/save/admin1/zaehler/stand?player={wer}", json={"data": "VON-SPIELER1", "player": wer}, headers=lage["spieler1"])
    assert "VON-SPIELER1" not in client.get("/api/save/admin1/zaehler/stand", headers=lage["admin1"]).text
    assert "ADMIN-STAND" in client.get("/api/save/admin1/zaehler/stand", headers=lage["admin1"]).text


def test_ansicht_als_nur_fuer_admins(client, lage):
    me = client.get("/api/me", headers={**lage["spieler1"], "X-Ansicht": "entwickler"}).json()
    assert me["admin"] is False and me["ansicht"] is None


def test_uuid_in_der_adresse_gibt_nicht_mehr_preis(client, lage):
    """Eine UUID statt des Handles öffnet nichts Zusätzliches – das öffentliche Profil ist dasselbe, ohne UUID."""
    mit_handle = client.get("/api/profil/admin1", headers=lage["spieler1"])
    mit_uuid = client.get(f"/api/profil/{lage['admin1_id']}", headers=lage["spieler1"])
    assert mit_handle.status_code == 200 and mit_uuid.json() == mit_handle.json()
    assert not identitaet.UUID_IN_TEXT.search(mit_uuid.text)
    assert client.get("/api/profil/gibtesnicht", headers=lage["spieler1"]).status_code == 404


def test_intern_nur_mit_token(client, lage):
    for methode, url in (("GET", "/intern/entwurf/admin1/zaehler?seit=2000-01-01"), ("POST", "/intern/meldung")):
        r = client.request(methode, url, headers=lage["spieler1"], json={"an": "*", "text": "x"})
        assert r.status_code in (401, 403, 404), f"{methode} {url} → {r.status_code}"


def test_sicherheitsprotokoll_je_person(client, lage):
    """Abgelehnte Zugriffe (403) landen im Sicherheitsprotokoll der Person – je Adresse höchstens einmal pro Minute;
    der Anmeldeversuch einer gesperrten Person ebenso; Admin-Maßnahmen stehen dort auch."""
    for _ in range(5):
        client.get("/api/admin/personen", headers=lage["spieler1"])
    client.post("/api/admin/personen/spieler1/sperren", json={"grund": "Test"}, headers=lage["admin1"])
    assert client.get("/api/me", headers=lage["spieler1"]).status_code == 403
    s = client.get("/api/admin/personen/spieler1", headers=lage["admin1"]).json()["sicherheit"]
    abgelehnt = [x for x in s if x["art"] == "abgelehnt"]
    assert len([x for x in abgelehnt if "/api/admin/personen" in x["text"] and "GET" in x["text"]]) == 1   # gedrosselt
    assert any(x["art"] == "abgelehnt" and "/api/me" in x["text"] for x in s)                            # gesperrt
    assert any(x["art"] == "admin-aktion" and "sperren" in x["text"] and "admin1" in x["text"] for x in s)
    assert not identitaet.UUID_IN_TEXT.search(str(s))
