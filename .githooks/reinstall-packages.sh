# Sourced by post-merge and post-checkout; not a hook of its own.
#
# reinstall_if_lock_changed OLD NEW: when package-lock.json differs between
# the two commits, print one line and run npm install in this checkout. A
# failed install prints one line and never fails the merge or checkout.
reinstall_if_lock_changed() {
  old=$1
  new=$2
  case "$old" in "" | *[!0]*) ;; *) return 0 ;; esac
  [ "$old" = "$new" ] && return 0
  git rev-parse -q --verify "$old^{commit}" >/dev/null 2>&1 || return 0
  git diff --quiet "$old" "$new" -- package-lock.json && return 0
  command -v npm >/dev/null 2>&1 || {
    echo "package-lock.json changed, but npm is not on the path: run npm install yourself."
    return 0
  }
  echo "package-lock.json changed: reinstalling packages (npm install)."
  npm install --no-audit --no-fund --loglevel=error >/dev/null 2>&1 ||
    echo "npm install failed: run it yourself to see why."
  return 0
}
