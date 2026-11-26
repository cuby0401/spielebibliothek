"""Multiplayer (Zentrale 1.6.0, E88): Räume, Nachrichten, Host-Wechsel mit Spielstand, Rauswerfen, Einladen."""

import json

import pytest
from starlette.websockets import WebSocketDisconnect

HERKUNFT = "http://testserver"


@pytest.fixture
def mp(umgebung, request):
    for ordner, meta in [("vier", {"title": "Vier", "multiplayer": {"min": 2, "max": 2}}),
                         ("solo", {"title": "Solo"}),
                         ("karten", {"title": "Karten", "multiplayer": {"min": 2, "max": 4, "bots": ["Leicht", "schwer", "x" * 30, 7]}})]:
        o = umgebung.spiele / "admin1" / ordner
        o.mkdir(parents=True)
        (o / "index.html").write_text("<!doctype html>")
        (o / "game.json").write_text(json.dumps(meta))
    entwurf = umgebung.spiele / "admin1" / "vier~entwurf"
    entwurf.mkdir()
    (entwurf / "index.html").write_text("<!doctype html>")
    (entwurf / "game.json").write_text(json.dumps({"multiplayer": True}))
    umgebung.users.write_text(umgebung.users.read_text() + "spieler3@example.com: spieler3\nmax@example.com: max\n")
    c = request.getfixturevalue("client")

    def verbinden(email="admin1@example.com", pfad="admin1/vier", herkunft=HERKUNFT, **q):
        kopf = {"Cf-Access-Jwt-Assertion": c.als(email)["Cf-Access-Jwt-Assertion"]}
        if herkunft:
            kopf["origin"] = herkunft
        abfrage = "&".join(f"{k}={v}" for k, v in q.items())
        return c.websocket_connect(f"/api/mp/{pfad}" + (f"?{abfrage}" if abfrage else ""), headers=kopf)
    c.verbinden = verbinden
    return c


def naechste(ws, art):
    for _ in range(20):
        n = ws.receive_json()
        if n.get("t") == art:
            return n
    raise AssertionError(f"keine Nachricht {art}")


def geschlossen(ws) -> int:
    with pytest.raises(WebSocketDisconnect) as f:
        for _ in range(20):
            ws.receive_json()
    return f.value.code


def test_raum_erstellen_beitreten_und_nachrichten(mp):
    with mp.verbinden(neu=1) as a:
        st = naechste(a, "stand")
        assert st["daten"] is None                        # neuer Raum, noch kein Spielstand
        raum = naechste(a, "raum")["raum"]
        assert len(raum["code"]) == 4 and raum["host"] == raum["ich"] == "admin1" and raum["max"] == 2
        with mp.verbinden("spieler1@example.com", raum=raum["code"].lower()) as b:
            rb = naechste(b, "raum")["raum"]
            assert rb["ich"] == "spieler1" and rb["host"] == "admin1" and [s["id"] for s in rb["spieler"]] == ["admin1", "spieler1"]
            assert naechste(a, "raum")["raum"]["spieler"][1]["name"] == "spieler1"
            b.send_text(json.dumps({"t": "an", "an": "host", "daten": {"zug": 3}}))
            assert naechste(a, "nachricht") == {"t": "nachricht", "von": "spieler1", "daten": {"zug": 3}}
            a.send_text(json.dumps({"t": "an", "an": "spieler1", "daten": {"hand": [1, 2]}}))
            assert naechste(b, "nachricht")["daten"] == {"hand": [1, 2]}
            a.send_text(json.dumps({"t": "an", "an": "alle", "daten": "hallo"}))
            assert naechste(b, "nachricht")["daten"] == "hallo"
            b.send_text("ping")
            assert b.receive_text() == "pong"


def test_host_geht_neuer_host_bekommt_den_stand(mp):
    with mp.verbinden(neu=1) as a:
        code = naechste(a, "raum")["raum"]["code"]
        with mp.verbinden("spieler1@example.com", raum=code) as b:
            naechste(b, "raum")
            b.send_text(json.dumps({"t": "stand", "daten": {"x": 1}}))
            assert naechste(b, "fehler")["text"].startswith("Nur der Host")
            a.send_text(json.dumps({"t": "stand", "daten": {"runde": 7}}))
            a.send_text(json.dumps({"t": "verlassen"}))
            assert naechste(b, "stand")["daten"] == {"runde": 7}
            assert naechste(b, "raum")["raum"]["host"] == "spieler1"


def test_kein_multiplayer_fremde_herkunft_unbekannter_raum(mp):
    with mp.verbinden(pfad="admin1/solo", neu=1) as w:
        assert geschlossen(w) == 4004
    with mp.verbinden(herkunft="https://boese.example", neu=1) as w:
        assert geschlossen(w) == 4003
    with mp.verbinden(herkunft=None, neu=1) as w:
        assert geschlossen(w) == 4003
    with mp.verbinden(raum="ABCD") as w:
        assert geschlossen(w) == 4404
    with mp.verbinden("fremd@example.com", neu=1) as w:
        assert geschlossen(w) == 4403
    # Entwurf eines anderen: gibt es für spieler1 nicht
    with mp.verbinden("spieler1@example.com", pfad="admin1/vier~entwurf", neu=1) as w:
        assert geschlossen(w) == 4404


def test_rauswerfen_und_voller_raum(mp):
    with mp.verbinden(neu=1) as a:
        code = naechste(a, "raum")["raum"]["code"]
        with mp.verbinden("spieler1@example.com", raum=code) as b:
            naechste(b, "raum")                            # erst spieler1 ganz drin, dann spieler3 (sonst zufällige Reihenfolge)
            c = mp.verbinden("spieler3@example.com", raum=code).__enter__()
            rc = naechste(c, "raum")["raum"]
            assert rc["zuschauer"] is True                 # max 2 Spieler → spieler3 schaut zu
            b.send_text(json.dumps({"t": "rauswerfen", "wer": "spieler3"}))
            assert naechste(b, "fehler")["text"].startswith("Rauswerfen darf nur der Host")
            a.send_text(json.dumps({"t": "rauswerfen", "wer": "spieler3"}))
            assert geschlossen(c) == 4001
        with mp.verbinden("spieler3@example.com", raum=code) as c2:
            assert geschlossen(c2) == 4001


def test_zweiter_tab_uebernimmt_den_platz(mp):
    with mp.verbinden(neu=1) as a:
        code = naechste(a, "raum")["raum"]["code"]
        with mp.verbinden("spieler1@example.com", raum=code) as b1:
            naechste(b1, "raum")
            with mp.verbinden("spieler1@example.com", raum=code) as b2:
                assert len(naechste(b2, "raum")["raum"]["spieler"]) == 2
                assert geschlossen(b1) == 4000


def test_entwurf_zwei_tabs_derselben_person(mp):
    with mp.verbinden(pfad="admin1/vier~entwurf", neu=1, tab="tab-eins") as a:
        code = naechste(a, "raum")["raum"]["code"]
        with mp.verbinden(pfad="admin1/vier~entwurf", raum=code, tab="tab-zwei") as b:
            raum = naechste(b, "raum")["raum"]
            assert [s["id"] for s in raum["spieler"]] == ["admin1", "admin1-2"] and raum["entwurf"] is True


def test_zu_grosse_nachricht(mp):
    with mp.verbinden(neu=1) as a:
        naechste(a, "raum")
        a.send_text(json.dumps({"t": "an", "daten": "x" * (70 * 1024)}))
        assert geschlossen(a) == 4009


def test_offene_raeume_und_einladen(mp, pid):
    with mp.verbinden(neu=1) as a:
        code = naechste(a, "raum")["raum"]["code"]
        r = mp.get("/api/mp/admin1/vier/raeume", headers=mp.als("spieler1@example.com"))
        assert r.status_code == 200
        assert r.json()["raeume"][0]["code"] == code and r.json()["max"] == 2
        a.send_text(json.dumps({"t": "offen", "an": False}))
        naechste(a, "raum")
        assert mp.get("/api/mp/admin1/vier/raeume", headers=mp.als("spieler1@example.com")).json()["raeume"] == []
        # Einladen über die Glocke – nur wer im Raum ist
        r = mp.post("/api/mp/admin1/vier/einladen", headers=mp.als("spieler1@example.com"), json={"code": code, "an": ["spieler3"]})
        assert r.status_code == 404
        r = mp.post("/api/mp/admin1/vier/einladen", headers=mp.als(), json={"code": code, "an": ["spieler1", "spieler3"]})
        assert r.status_code == 200 and r.json() == {"eingeladen": 2}
        glocke = mp.get("/api/meldungen", headers=mp.als("spieler1@example.com")).json()["liste"]
        assert glocke[0]["link"] == f"#/spiel/admin1/vier?raum={code}" and "lädt dich zu „Vier“ ein" in glocke[0]["text"]
        r = mp.post("/api/mp/admin1/vier/einladen", headers=mp.als(), json={"code": code, "an": ["niemand-da"]})
        assert r.status_code == 404
    assert mp.get("/api/mp/admin1/solo/raeume", headers=mp.als()).status_code == 404


def test_spieleliste_zeigt_multiplayer(mp):
    spiele = {s["id"]: s for s in mp.get("/api/games", headers=mp.als()).json()}
    assert spiele["admin1/vier"]["multiplayer"] == {"min": 2, "max": 2, "bots": []}
    assert spiele["admin1/solo"]["multiplayer"] is None


def test_host_verliert_verbindung_nach_gnadenfrist_neuer_host(mp, monkeypatch):
    from savesvc import multiplayer
    monkeypatch.setattr(multiplayer, "HOST_GNADE", 0.05)
    with mp.verbinden("spieler1@example.com", neu=1) as a:
        code = naechste(a, "raum")["raum"]["code"]
        a.send_text(json.dumps({"t": "stand", "daten": [1, 2, 3]}))
        with mp.verbinden(raum=code) as b:
            naechste(b, "raum")
            a.close()
            raum = naechste(b, "raum")["raum"]        # spieler1 getrennt, noch Host (Gnadenfrist)
            assert raum["host"] == "spieler1" and raum["spieler"][0]["verbunden"] is False
            assert naechste(b, "stand")["daten"] == [1, 2, 3]
            assert naechste(b, "raum")["raum"]["host"] == "admin1"
            # spieler1 kommt zurück: wieder dabei, aber nicht mehr Host
            with mp.verbinden("spieler1@example.com", raum=code) as a2:
                raum = naechste(a2, "raum")["raum"]
                assert raum["host"] == "admin1" and raum["ich"] == "spieler1"


def test_mitspieler_zum_einladen(mp):
    mp.get("/api/me", headers=mp.als("spieler1@example.com"))     # eingeladen → aktiv bei der ersten Anmeldung
    liste = mp.get("/api/mp/mitspieler", headers=mp.als()).json()
    assert [x["id"] for x in liste] == ["spieler3", "max", "spieler1"]      # ohne einen selbst


# ---------- Bots und Gruppen (1.6.2) ----------

def test_bots_setzen_und_entfernen(mp):
    with mp.verbinden(neu=1, pfad="admin1/karten") as a:
        raum = naechste(a, "raum")["raum"]
        assert raum["bots"] == ["leicht", "schwer"]                      # aus game.json, bereinigt
        a.send_text(json.dumps({"t": "bot", "stufe": "mittel"}))
        assert naechste(a, "fehler")["text"].startswith("Dieses Spiel hat keine Bots")
        a.send_text(json.dumps({"t": "bot", "stufe": "schwer"}))
        raum = naechste(a, "raum")["raum"]
        bot = raum["spieler"][1]
        assert bot == {"id": "bot~1", "name": "Bot 1 (Schwer)", "verbunden": True, "zuschauer": False, "host": False, "bot": "schwer", "bereit": False}
        with mp.verbinden("spieler1@example.com", raum=raum["code"], pfad="admin1/karten") as b:
            naechste(b, "raum")
            b.send_text(json.dumps({"t": "bot", "stufe": "leicht"}))
            assert naechste(b, "fehler")["text"] == "Bots setzt nur der Host."
            b.send_text(json.dumps({"t": "an", "an": "bot~1", "daten": 1}))   # an einen Bot geht nichts (kein Fehler)
        for _ in range(2):
            a.send_text(json.dumps({"t": "bot", "stufe": "leicht"}))
        raum = naechste(a, "raum")["raum"]
        while len(raum["spieler"]) < 4:
            raum = naechste(a, "raum")["raum"]
        a.send_text(json.dumps({"t": "bot", "stufe": "leicht"}))
        assert naechste(a, "fehler")["text"] == "Kein Platz mehr frei."
        a.send_text(json.dumps({"t": "rauswerfen", "wer": "bot~1"}))
        raum = naechste(a, "raum")["raum"]
        assert "bot~1" not in [s["id"] for s in raum["spieler"]]
        a.send_text(json.dumps({"t": "host", "wer": "bot~2"}))
        assert naechste(a, "fehler")["text"].startswith("Den Host weitergeben")


def test_host_geht_bot_wird_nie_host(mp):
    with mp.verbinden(neu=1, pfad="admin1/karten") as a:
        code = naechste(a, "raum")["raum"]["code"]
        a.send_text(json.dumps({"t": "bot", "stufe": "leicht"}))
        naechste(a, "raum")
        with mp.verbinden("spieler1@example.com", raum=code, pfad="admin1/karten") as b:
            naechste(b, "raum")
            a.send_text(json.dumps({"t": "verlassen"}))
            raum = naechste(b, "raum")["raum"]
            while raum["host"] != "spieler1":
                raum = naechste(b, "raum")["raum"]
            assert [s["id"] for s in raum["spieler"]] == ["bot~1", "spieler1"]


def test_gruppe_waehlt_spiel_mit_bots(mp):
    with mp.verbinden(neu=1, pfad="gruppe") as a:
        g = naechste(a, "raum")["raum"]
        assert g["art"] == "gruppe" and g["bots"] == ["leicht", "mittel", "schwer"] and g["aktuell"] is None
        with mp.verbinden("spieler1@example.com", raum=g["code"], pfad="gruppe") as b:
            naechste(b, "raum")
            b.send_text(json.dumps({"t": "spiel", "spiel": "admin1/karten"}))
            assert naechste(b, "fehler")["text"] == "Das Spiel sucht der Host der Gruppe aus."
            a.send_text(json.dumps({"t": "spiel", "spiel": "admin1/solo"}))
            assert "kein Multiplayer-Spiel" in naechste(a, "fehler")["text"]
            a.send_text(json.dumps({"t": "spiel", "spiel": "admin1/vier~entwurf"}))
            assert naechste(a, "fehler")["text"].startswith("Entwürfe")
            a.send_text(json.dumps({"t": "bot", "stufe": "mittel"}))
            naechste(a, "raum")
            a.send_text(json.dumps({"t": "spiel", "spiel": "admin1/vier"}))      # 3 Spieler, Vier ist nur zu zweit
            assert naechste(a, "fehler")["text"] == "Dieses Spiel hat keine Bots – nimm die Bots aus der Gruppe oder such ein anderes Spiel aus."
            a.send_text(json.dumps({"t": "spiel", "spiel": "admin1/karten"}))
            g = naechste(b, "raum")["raum"]
            while not g["aktuell"]:
                g = naechste(b, "raum")["raum"]
            assert g["aktuell"]["spiel"] == "admin1/karten" and g["aktuell"]["titel"] == "Karten"
            code = g["aktuell"]["code"]
            # Erst der Mitspieler, dann der Host der Gruppe: Host im Spiel wird trotzdem der Host der Gruppe
            with mp.verbinden("spieler1@example.com", raum=code, pfad="admin1/karten") as bs:
                r = naechste(bs, "raum")["raum"]
                assert r["gruppe"] == g["code"] and r["offen"] is False
                bot = [s for s in r["spieler"] if s["bot"]][0]
                assert bot["id"] == "bot~1" and bot["bot"] == "schwer"          # „mittel“ → nächste Stufe des Spiels
                with mp.verbinden(raum=code, pfad="admin1/karten") as as_:
                    assert naechste(as_, "raum")["raum"]["host"] == "admin1"
            a.send_text(json.dumps({"t": "zurueck"}))
            g = naechste(b, "raum")["raum"]
            while g["aktuell"]:
                g = naechste(b, "raum")["raum"]


def test_gruppe_zu_viele_fuer_das_spiel_und_einladen(mp):
    with mp.verbinden(neu=1, pfad="gruppe") as a:
        code = naechste(a, "raum")["raum"]["code"]
        with mp.verbinden("spieler1@example.com", raum=code, pfad="gruppe") as b, \
             mp.verbinden("spieler3@example.com", raum=code, pfad="gruppe") as c:
            naechste(b, "raum"); naechste(c, "raum")
            a.send_text(json.dumps({"t": "spiel", "spiel": "admin1/vier"}))
            assert naechste(a, "fehler")["text"] == "Dieses Spiel ist für 2 Spieler, ihr seid 3."
        r = mp.post("/api/mp/gruppe/einladen", json={"code": code, "an": ["max"]}, headers=mp.als())
        assert r.status_code == 200 and r.json() == {"eingeladen": 1}
        r = mp.post("/api/mp/gruppe/einladen", json={"code": code, "an": ["max"]}, headers=mp.als("max@example.com"))
        assert r.status_code == 404                                       # nur wer selbst in der Gruppe ist
    # Gruppen-Code gilt nicht als Raum eines Spiels
    with mp.verbinden(neu=1, pfad="gruppe") as a:
        code = naechste(a, "raum")["raum"]["code"]
        with mp.verbinden("spieler1@example.com", raum=code, pfad="admin1/vier") as x:
            assert geschlossen(x) == 4404


def bis_raum(ws, bed):
    for _ in range(20):
        g = naechste(ws, "raum")["raum"]
        if bed(g):
            return g
    raise AssertionError("Zustand kam nicht")


def test_gruppe_mit_vorgewaehltem_spiel_bereit_und_start(mp):
    """1.6.4: Kachel → „Selbst hosten“: Spiel vorgewählt, Bereit-Status, Start ohne Spiel-Angabe, Wechsel setzt bereit zurück."""
    with mp.verbinden(neu=1, pfad="gruppe", spiel="admin1/vier") as a:
        g = bis_raum(a, lambda g: g["gewaehlt"])
        assert g["gewaehlt"] == {"spiel": "admin1/vier", "titel": "Vier", "min": 2, "max": 2, "bots": []} and g["aktuell"] is None
        with mp.verbinden("spieler1@example.com", raum=g["code"], pfad="gruppe") as b:
            naechste(b, "raum")
            b.send_text(json.dumps({"t": "waehlen", "spiel": "admin1/karten"}))
            assert naechste(b, "fehler")["text"] == "Das Spiel sucht der Host der Gruppe aus."
            b.send_text(json.dumps({"t": "bereit", "an": True}))
            g = bis_raum(a, lambda g: any(s["bereit"] for s in g["spieler"]))
            assert [s["id"] for s in g["spieler"] if s["bereit"]] == ["spieler1"]
            a.send_text(json.dumps({"t": "waehlen", "spiel": "admin1/karten"}))          # anderes Spiel → bereit zurück
            g = bis_raum(b, lambda g: g["gewaehlt"]["spiel"] == "admin1/karten")
            assert not any(s["bereit"] for s in g["spieler"])
            a.send_text(json.dumps({"t": "waehlen", "spiel": "admin1/solo"}))
            assert "kein Multiplayer-Spiel" in naechste(a, "fehler")["text"]
            b.send_text(json.dumps({"t": "bereit", "an": True}))
            bis_raum(a, lambda g: any(s["bereit"] for s in g["spieler"]))
            a.send_text(json.dumps({"t": "spiel"}))                                     # startet das vorgewählte Spiel
            g = bis_raum(b, lambda g: g["aktuell"])
            assert g["aktuell"]["spiel"] == "admin1/karten" and not any(s["bereit"] for s in g["spieler"])
            erste = g["aktuell"]["code"]
            a.send_text(json.dumps({"t": "spiel", "spiel": "admin1/karten"}))            # „Neue Runde“: frischer Raum, alle wechseln
            g = bis_raum(b, lambda g: g["aktuell"] and g["aktuell"]["code"] != erste)
            assert g["aktuell"]["spiel"] == "admin1/karten"
    # Ungültiges Spiel beim Gründen: Gruppe entsteht trotzdem, mit Fehlermeldung
    with mp.verbinden(neu=1, pfad="gruppe", spiel="admin1/solo") as a:
        assert "kein Multiplayer-Spiel" in naechste(a, "fehler")["text"]


def test_offene_gruppen_und_qr(mp, pid):
    with mp.verbinden(neu=1, pfad="gruppe", spiel="admin1/karten") as a:
        g = bis_raum(a, lambda g: g["gewaehlt"])
        assert g["offen"] is True
        liste = mp.get("/api/mp/gruppen", headers=mp.als("spieler1@example.com")).json()["gruppen"]
        assert [(x["code"], x["mitglieder"], x["gewaehlt"]["titel"], x["laeuft"]) for x in liste] == [(g["code"], 1, "Karten", None)]
        r = mp.get(f"/api/mp/gruppe/{g['code']}/qr.svg", headers=mp.als())
        assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml") and b"<svg" in r.content
        assert mp.get(f"/api/mp/gruppe/{g['code']}/qr.svg", headers=mp.als("spieler1@example.com")).status_code == 404   # nur Mitglieder
        a.send_text(json.dumps({"t": "offen", "an": False}))
        bis_raum(a, lambda g: g["offen"] is False)
        assert mp.get("/api/mp/gruppen", headers=mp.als("spieler1@example.com")).json()["gruppen"] == []
