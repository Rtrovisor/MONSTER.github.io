#!/usr/bin/env bash
# Copia de seguridad de PSST: base de datos (con la API de backup de SQLite, segura en caliente)
# y fotos. Guarda las copias de los últimos 14 días en backups/AAAA-MM-DD_HHMM/.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DATA=./data
DEST=${PSST_BACKUPS:-./backups}
KEEP_DAYS=${PSST_KEEP_DAYS:-14}
stamp=$(date +%Y-%m-%d_%H%M)
out="$DEST/$stamp"
mkdir -p "$out"

# 1) Base de datos: .backup copia una instantánea coherente aunque la app esté escribiendo
sqlite3 "$DATA/voltio.db" ".backup '$out/voltio.db'"
sqlite3 "$out/voltio.db" "PRAGMA integrity_check;" | grep -qx ok || { echo "ERROR: la copia no pasa integrity_check" >&2; exit 1; }

# 2) Fotos: enlaces duros a las de data/ (las fotos nunca se reescriben, solo se crean o se borran;
#    así la copia no ocupa casi nada y una foto borrada en la app sigue viva en la copia)
mkdir -p "$out/photos"
cp -al "$DATA/photos/." "$out/photos/"

# 3) Borrar copias de más de KEEP_DAYS días
find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$KEEP_DAYS" -exec rm -rf {} +

echo "Copia hecha: $out ($(du -sh "$out" | cut -f1); $(ls -1d "$DEST"/20*/ | wc -l) copias guardadas)"
