#!/bin/sh
# Dev install on macOS: links this folder into the user's CEP extensions folder and turns on
# PlayerDebugMode (needed for an unsigned extension). Restart Illustrator afterwards, then
# Window > Extensions > Outline All Text.
#
#   sh tools/install-dev.sh            # install
#   sh tools/install-dev.sh --remove   # uninstall
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions"
LINK="$DEST/outline-all-text"

if [ "$1" = "--remove" ]; then
    rm -f "$LINK"
    echo "Removed $LINK"
    exit 0
fi

mkdir -p "$DEST"
if [ -e "$LINK" ] && [ ! -L "$LINK" ]; then
    echo "$LINK exists and is not a link; leaving it alone." >&2
    exit 1
fi
ln -sfn "$HERE" "$LINK"
for v in 9 10 11 12 13; do
    defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1
done
echo "Linked $LINK -> $HERE"
echo "Restart Illustrator, then open Window > Extensions > Outline All Text."
