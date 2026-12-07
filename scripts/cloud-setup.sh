#!/bin/bash
# Cloud setup for billboard-builder sessions. Every step is best effort: a step
# that fails says so and the session still starts. It finds the checkout from
# its own place, so it runs from any directory (`bash scripts/cloud-setup.sh`
# in the checkout). The project's cloud environment ("billboard-builder")
# runs a copy of these same steps in its own setup, so a change to one is a
# change to both.
# Node 24: the repository's engines field and its CI use 24.x; the image has 22.
node24() {
  [ -x /opt/node24/bin/node ] && return 0
  curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o /tmp/node24.sums || return 1
  f=$(grep -o 'node-v24[0-9.]*-linux-x64.tar.xz' /tmp/node24.sums | head -1)
  [ -n "$f" ] || return 1
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$f" -o "/tmp/$f" || return 1
  (cd /tmp && grep " $f\$" node24.sums | sha256sum -c -) || return 1
  mkdir -p /opt/node24 && tar -xJf "/tmp/$f" -C /opt/node24 --strip-components=1 || return 1
  rm -f "/tmp/$f" /tmp/node24.sums
}
if node24; then
  mkdir -p /root/.local/bin
  for b in node npm npx; do ln -sf /opt/node24/bin/$b /root/.local/bin/$b; done
  export PATH=/opt/node24/bin:$PATH
else
  echo "setup: Node 24 was not installed; the image's Node stays in use"
fi
# The repository's Playwright (1.58) looks for Chromium build 1208; the image has a newer one.
for d in chromium chromium_headless_shell; do
  have=$(ls -d /opt/pw-browsers/$d-[0-9]* 2>/dev/null | head -1)
  if [ -n "$have" ] && [ ! -e /opt/pw-browsers/$d-1208 ]; then ln -s "$have" /opt/pw-browsers/$d-1208; fi
done
root=$(cd "$(dirname "$0")/.." && pwd)
if [ -d "$root" ]; then
  cd "$root"
  # The bundled fonts are Git LFS files; a fresh clone holds only pointers.
  git lfs pull || echo "setup: git lfs pull failed; fonts are still pointer files"
  npm ci || echo "setup: npm ci failed"
fi
exit 0
