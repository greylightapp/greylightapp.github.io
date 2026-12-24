#!/bin/bash
# Builds the recovery engines for the Mac app from their source code, so they
# run on macOS 11 and later and need nothing else installed.
#   PhotoRec 7.2 (deep scan)      https://www.cgsecurity.org/
#   The Sleuth Kit fls + icat (quick scan) https://www.sleuthkit.org/
# Usage: ci/build-engines-mac.sh DEST_DIR
set -euo pipefail
DEST="$(cd "$1" && pwd)"
WORK="$(mktemp -d)"
export MACOSX_DEPLOYMENT_TARGET=11.0
JOBS=$(sysctl -n hw.ncpu)
# ENGINE_ARCH=arm64 builds the Apple silicon engines on an Intel Mac.
CROSS=()
if [ "${ENGINE_ARCH:-}" = "arm64" ] && [ "$(uname -m)" != "arm64" ]; then
  export CC="clang -arch arm64" CXX="clang++ -arch arm64"
  CROSS=(--host=aarch64-apple-darwin --build=x86_64-apple-darwin)
  echo "Building engines for Apple silicon (arm64) on $(uname -m)"
fi
cd "$WORK"

echo "== PhotoRec"
curl -fsSL -o testdisk.tar.bz2 https://www.cgsecurity.org/testdisk-7.2.tar.bz2
tar xjf testdisk.tar.bz2
cd testdisk-7.2
# Only system libraries (ncurses, zlib, iconv come with every Mac).
./configure ${CROSS[@]+"${CROSS[@]}"} --disable-qt --without-ntfs --without-ntfs3g --without-ewf --without-ext2fs \
  --without-reiserfs --without-jpeg --disable-dependency-tracking >/dev/null
make -j"$JOBS" >/dev/null
cp src/photorec "$DEST/photorec"
cd "$WORK"

echo "== The Sleuth Kit"
AUTH=(); [ -n "${GITHUB_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $GITHUB_TOKEN")
TSK_URL=$(curl -fsSL ${AUTH[@]+"${AUTH[@]}"} https://api.github.com/repos/sleuthkit/sleuthkit/releases/latest \
  | python3 -c "import sys,json; a=[x['browser_download_url'] for x in json.load(sys.stdin)['assets'] if x['name'].endswith('.tar.gz') and 'sleuthkit-' in x['name']]; print(a[0])")
curl -fsSL -o tsk.tar.gz "$TSK_URL"
mkdir tsk && tar xzf tsk.tar.gz -C tsk --strip-components 1
cd tsk
./configure ${CROSS[@]+"${CROSS[@]}"} --disable-java --disable-shared --enable-static --without-afflib --without-libewf \
  --without-libvhdi --without-libvmdk --without-libbfio --without-libvslvm --without-libcrypto \
  --without-zlib --disable-dependency-tracking >/dev/null
make -j"$JOBS" >/dev/null
cp tools/fstools/fls tools/fstools/icat "$DEST/"
cd "$WORK"

chmod 755 "$DEST/photorec" "$DEST/fls" "$DEST/icat"
codesign --force -s - "$DEST/photorec" "$DEST/fls" "$DEST/icat"
echo "== Built engines"
for t in photorec fls icat; do
  file "$DEST/$t"
  otool -L "$DEST/$t" | tail -n +2
done

if [ "${ENGINE_ARCH:-}" = "arm64" ]; then
  for t in photorec fls icat; do file "$DEST/$t" | grep -q arm64 || { echo "::error::$t is not arm64"; exit 1; }; done
fi
