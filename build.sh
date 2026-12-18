#!/bin/sh
# Copia la pagina dell'arena (versione multigiocatore) e la collega al server Netlify.
set -e
SRC=${1:-/home/user/pugilato-multi/index.html}
sed -e '145s|^<script>$|<script src="shim.js"></script>\n<script>|' \
    -e "s|Per entrare nell\\\\'arena serve aver effettuato l\\\\'accesso a claude.ai. Se la pagina resta qui, ricaricala.|Arena non raggiungibile: ricarica la pagina.|" \
    "$SRC" > public/index.html
grep -q 'src="shim.js"' public/index.html
