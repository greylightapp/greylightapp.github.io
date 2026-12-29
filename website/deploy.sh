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
  # (the fixed download names and version.json are made by the release step)
  echo "Installers: $FILES"
else
  echo "No installers published yet; the download buttons will wait for them."
fi
FILES="$FILES" RAW="$RAW" python3 - <<'PY'
import json, os, re
files = os.environ.get('FILES', '').split()
raw = os.environ['RAW']
def pick(fixed, pat):
    if fixed in files: return f'{raw}/{fixed}'
    m = [f for f in files if re.search(pat, f) and not f.startswith('G-Rescue_mac') and not f.startswith('G-Rescue_windows')]
    return f'{raw}/{m[0]}' if m else '/#download'
cfg = json.load(open('firebase.json'))
site = next(h for h in cfg['hosting'] if h['target'] == 'download')
site['redirects'] = [
  {'source': '/download/mac-apple', 'destination': pick('G-Rescue_mac-apple.dmg', r'aarch64\.dmg$'), 'type': 302},
  {'source': '/download/mac-intel', 'destination': pick('G-Rescue_mac-intel.dmg', r'x64\.dmg$'), 'type': 302},
  {'source': '/download/windows', 'destination': pick('G-Rescue_windows-setup.exe', r'x64-setup\.exe$'), 'type': 302},
  {'source': '/download/windows-arm', 'destination': pick('G-Rescue_windows-arm-setup.exe', r'arm64-setup\.exe$'), 'type': 302},
]
# Every G-Rescue asks the website for the latest version: forward that to the
# version file published with the installers, so new versions reach people at once.
if os.path.exists(os.path.expanduser('~/grescue-dl/version.json')):
    site['redirects'].append({'source': '/version.json', 'destination': f'{raw}/version.json', 'type': 302})
site['headers'] = [h for h in site['headers'] if h['source'] != '/files/**']
json.dump(cfg, open('firebase.json', 'w'), indent=2)
vers = sorted({m.group(1) for f in files for m in [re.match(r'G-Rescue_([0-9.]+)_', f)] if m}, key=lambda v: [int(x) for x in v.split('.')])
if vers and not os.path.exists(os.path.expanduser('~/grescue-dl/version.json')):
    # Older publishing without its own version file
    json.dump({'latest': vers[-1], 'notes': '', 'url': 'https://g-rescue.web.app/#download'}, open('download/version.json', 'w'))
if vers:
    json.dump({'latest': vers[-1]}, open('admin/version.json', 'w'))
    print('Latest version:', vers[-1])
for r in site['redirects']: print(r['source'], '->', r['destination'])
PY
firebase deploy --project g-rescue --only hosting,firestore:rules --non-interactive
echo "G-RESCUE-DEPLOY-DONE"
