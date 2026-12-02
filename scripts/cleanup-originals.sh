#!/bin/bash
set -uo pipefail

TARGET_DIR="$1"
DRY_RUN="${2:-}"

echo "Scanne: $TARGET_DIR"
echo "----------------------------------------"

deleted=0
kept=0

# 🔥 KEIN PIPE mehr – wir nutzen process substitution sauber
while IFS= read -r file; do

    dir="$(dirname "$file")"
    name="$(basename "$file")"
    base="${name%.*}"

    echo "Prüfe: $file"

    # WebP check im selben Ordner
    if compgen -G "$dir/$base*.webp" > /dev/null; then

        if [ "$DRY_RUN" = "--dry-run" ]; then
            echo "[WÜRDE LÖSCHEN] $file"
        else
            rm -f "$file"
            echo "[GELÖSCHT] $file"
        fi

        ((deleted++))
    else
        echo "[BEHALTEN] $file"
        ((kept++))
    fi

done < <(find "$TARGET_DIR" -type f \( \
    -iname "*.png" -o \
    -iname "*.jpg" -o \
    -iname "*.jpeg" -o \
    -iname "*.gif" -o \
    -iname "*.bmp" \
\))

echo "----------------------------------------"
echo "Gelöscht: $deleted"
echo "Behalten: $kept"