# Spielebibliothek

Bibliothek für kleine Browser-Spiele der Kollegen auf der NAS des Admins.
Spielen unter `games.cuby0401.uk`, Spieldateien unter `play.cuby0401.uk` (eigener Origin), Hochladen unter `upload.cuby0401.uk`.

Die **Spezifikation** steht im Obsidian-Vault `admin-brain` unter `Projekte/Spielebibliothek.md`
(Ziel, Entscheidungen, Architektur, Sicherheit, Betrieb, Umsetzungsplan). Dieses Repo enthält nur den Code.

## Aufbau

```
compose.yaml  Caddyfile  .env.example
site/          Bibliotheksseite (statisch, ohne Build-Schritt)
lib/           gamesave.js (für Spiele), später bridge.js
savesvc/       Speicher-Dienst (FastAPI + SQLite), ab Phase 4
examples/      Testspiele: zaehler (ab Phase 1), legacy-localstorage, boese (später)
scripts/       nas-setup.sh (Ordner + ACLs), deploy.sh (rsync vom Mac)
docs/          Betriebsnotizen
```

## Stand

| Phase | Inhalt | Status |
|---|---|---|
| 0 | Ordner, Repo, Cloudflare prüfen | ✓ abgenommen 03.11.2026 |
| 1 | Statische Bibliothek im LAN | ✓ abgenommen 03.11.2026 |
| 2 | Tunnel und Access | ✓ abgenommen 05.11.2026 |
| 3 | Sandbox-Spike → Spiele auf `play.cuby0401.uk`, localStorage-Ersatz | ✓ abgenommen 05.11.2026 (Mac/Safari; iPad/Windows offen) |
| 4–9 | savesvc, Bestenliste, Upload, Härtung, Backup, Anleitung | offen |

## Deploy

```sh
scripts/deploy.sh             # Stack übertragen (git-verfolgte Dateien) und starten
scripts/deploy.sh --examples  # zusätzlich Testspiele nach spiele/admin1/
```

Erreichbar nur über `https://games.cuby0401.uk` (Cloudflare Tunnel + Access).
Für LAN-Tests den Port in `compose.yaml` vorübergehend einkommentieren.
