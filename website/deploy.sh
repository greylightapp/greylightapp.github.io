#!/usr/bin/env bash
# Publishes the G-Rescue websites from Google Cloud Shell (signed in as the
# Greylight account). Run:  curl -sL <raw url of this file> | bash
set -euo pipefail
REPO=https://github.com/greylightapp/greylightapp.github.io
cd ~
rm -rf grescue grescue-dl
git clone -q -b g-rescue --depth 1 "$REPO" grescue
cd grescue/website
mkdir -p download/files
if git ls-remote --exit-code "$REPO" g-rescue-downloads >/dev/null 2>&1; then
  git clone -q -b g-rescue-downloads --depth 1 "$REPO" ~/grescue-dl
  cp ~/grescue-dl/*.dmg ~/grescue-dl/*-setup.exe ~/grescue-dl/SHA256SUMS.txt download/files/
  echo "Installers:"; ls -la download/files
else
  echo "No installers published yet; the download buttons will wait for them."
fi
# Point each download button at the file that was actually built.
python3 - <<'PY'
import json, glob, os, re
files = [os.path.basename(f) for f in glob.glob('download/files/*')]
def pick(pat):
    m = [f for f in files if re.search(pat, f)]
    return '/files/' + m[0] if m else '/#download'
cfg = json.load(open('firebase.json'))
site = next(h for h in cfg['hosting'] if h['target'] == 'download')
site['redirects'] = [
  {'source': '/download/mac-apple', 'destination': pick(r'aarch64\.dmg$'), 'type': 302},
  {'source': '/download/mac-intel', 'destination': pick(r'x64\.dmg$'), 'type': 302},
  {'source': '/download/windows', 'destination': pick(r'x64-setup\.exe$'), 'type': 302},
  {'source': '/download/windows-arm', 'destination': pick(r'arm64-setup\.exe$'), 'type': 302},
]
json.dump(cfg, open('firebase.json', 'w'), indent=2)
for r in site['redirects']: print(r['source'], '->', r['destination'])
PY
firebase deploy --project g-rescue --only hosting --non-interactive
echo "G-RESCUE-DEPLOY-DONE"
