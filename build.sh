#!/bin/sh
# Copia la pagina dell'arena (versione multigiocatore) e la collega al server Netlify.
set -e
SRC=${1:-/home/user/pugilato-multi/index.html}
SND=$(dirname "$SRC")/../pugilato/sounds
python3 - "$SRC" <<'PY'
import sys
s=open(sys.argv[1]).read()
assert s.count('\n<script>\n')==1
s=s.replace('\n<script>\n','\n<script src="shim.js"></script>\n<script>\n',1)
s=s.replace("Per entrare nell\\'arena serve aver effettuato l\\'accesso a claude.ai. Se la pagina resta qui, ricaricala.","Arena non raggiungibile: ricarica la pagina.")
open('public/index.html','w').write(s)
PY
mkdir -p public/sounds && cp /home/user/pugilato/sounds/*.mp3 public/sounds/
grep -q 'src="shim.js"' public/index.html
