#!/usr/bin/env bash
# Publishes the G-Rescue websites from Google Cloud Shell (signed in as the
# Greylight account). Run:  curl -sL <raw url of this file> | bash
set -euo pipefail
REPO=https://github.com/greylightapp/greylightapp.github.io
cd ~
rm -rf grescue grescue-dl
git clone -q -b g-rescue --depth 1 "$REPO" grescue
cd grescue/website
# Installers stay on GitHub (Firebase's free plan doesn't host program files);
# the website's download buttons forward to them.
RAW=https://raw.githubusercontent.com/greylightapp/greylightapp.github.io/g-rescue-downloads
rm -rf download/files
FILES=""
if git ls-remote --exit-code "$REPO" g-rescue-downloads >/dev/null 2>&1; then
  git clone -q -b g-rescue-downloads --depth 1 "$REPO" ~/grescue-dl
  FILES=$(cd ~/grescue-dl && ls *.dmg *-setup.exe 2>/dev/null | tr '\n' ' ')
  echo "Installers: $FILES"
else
  echo "No installers published yet; the download buttons will wait for them."
fi
FILES="$FILES" RAW="$RAW" python3 - <<'PY'
import json, os, re
files = os.environ.get('FILES', '').split()
raw = os.environ['RAW']
def pick(pat):
    m = [f for f in files if re.search(pat, f)]
    return f'{raw}/{m[0]}' if m else '/#download'
cfg = json.load(open('firebase.json'))
site = next(h for h in cfg['hosting'] if h['target'] == 'download')
site['redirects'] = [
  {'source': '/download/mac-apple', 'destination': pick(r'aarch64\.dmg$'), 'type': 302},
  {'source': '/download/mac-intel', 'destination': pick(r'x64\.dmg$'), 'type': 302},
  {'source': '/download/windows', 'destination': pick(r'x64-setup\.exe$'), 'type': 302},
  {'source': '/download/windows-arm', 'destination': pick(r'arm64-setup\.exe$'), 'type': 302},
]
site['headers'] = [h for h in site['headers'] if h['source'] != '/files/**']
json.dump(cfg, open('firebase.json', 'w'), indent=2)
vers = sorted({m.group(1) for f in files for m in [re.match(r'G-Rescue_([0-9.]+)_', f)] if m}, key=lambda v: [int(x) for x in v.split('.')])
if vers:
    json.dump({'latest': vers[-1], 'notes': 'Important fix: scans that stopped with an error now work, on Windows and Mac, including the deep scan for formatted cards. Also clearer help when a card can’t be read, and from now on G-Rescue updates itself in one click.', 'url': 'https://g-rescue.web.app/#download'}, open('download/version.json', 'w'))
    json.dump({'latest': vers[-1]}, open('admin/version.json', 'w'))
    print('Latest version:', vers[-1])
for r in site['redirects']: print(r['source'], '->', r['destination'])
PY
firebase deploy --project g-rescue --only hosting,firestore:rules --non-interactive
echo "G-RESCUE-DEPLOY-DONE"
