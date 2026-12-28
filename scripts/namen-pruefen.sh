#!/bin/sh
# Wächter: keine echten Namen im öffentlichen Repo (CLAUDE.md, Abschnitt 0). Läuft in scripts/deploy.sh mit, auch einzeln:
#   sh scripts/namen-pruefen.sh
# Die Namen stehen in namen.lokal im Repo-Wurzelordner (gitignored, ein Name je Zeile, Groß-/Kleinschreibung egal, nur ganze Wörter).
# Fehlt die Datei, wird die Prüfung übersprungen. Technisch nötige Zeilen tragen den Vermerk NAME-OK.
cd "$(dirname "$0")/.." || exit 1
if [ ! -s namen.lokal ]; then echo "  Namensprüfung übersprungen: namen.lokal fehlt (ein Name je Zeile)."; exit 0; fi
MUSTER=$(tr -d '\r' < namen.lokal | grep -v '^ *$')
[ -n "$MUSTER" ] || { echo "  Namensprüfung übersprungen: namen.lokal ist leer."; exit 0; }
TREFFER=$(printf '%s\n' "$MUSTER" | git grep --untracked -nIiwF -f - -- . | grep -v 'NAME-OK' | cut -c1-200)
if [ -n "$TREFFER" ]; then
	printf '%s\n' "$TREFFER" >&2
	echo "✗ Echte Namen im Repo – durch Platzhalter ersetzen (CLAUDE.md, Abschnitt 0)." >&2; exit 1
fi
echo "  Keine echten Namen im Repo."
