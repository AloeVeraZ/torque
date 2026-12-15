#!/bin/bash
# Installs this checkout's app files and simulator runtime, with the locally prepared CAD, as
# ~/Applications/Torque.app on this Mac: the macOS counterpart of install-local.ps1. Development use on
# this computer only; nothing is published, and public packages (tools/package.py) still leave the CAD out.
# - Starts from the installed Torque.app, or the older Deck Driver Station.app (its Electron runtime and
#   Java stay), and builds the new bundle in ~/Applications/.Torque-installing under a name without .app,
#   so LaunchServices and Spotlight never list the half-built copy as another Torque.
# - Checks the copy byte for byte, swaps it in, then unregisters and deletes the bundle it replaced: no
#   backup bundles are kept, since each one shows up as another Torque in the Apps launcher. If the swap
#   fails, the old bundle is put back.
# - Re-registers the new bundle; when its icon changed, restarts the Dock so the Dock and Apps launcher draw it.
# - Closes only that bundle's own app; leaves user data (~/Library/Application Support/Torque) untouched.
# Usage: tools/simulation/install-local-mac.sh [--no-launch]   (run node tools/simulation/build.cjs first)
# --no-launch, or DECK_NO_LAUNCH=1, skips opening Torque and the Dock restart (for tests run with a temporary HOME).
# DECK_NO_DOCK=1 skips only the Dock restart, as it does for src/update-install.sh.
set -euo pipefail
source="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
apps="$HOME/Applications"; target="$apps/Torque.app"; legacy="$apps/Deck Driver Station.app"
for required in sim-runtime/manifest.json sim-runtime/driver/classes/deck/sim/RunBridge.class sim-runtime/occt/occt-import-js.wasm ui/vendor/three-view.js; do
  [[ -e "$source/$required" ]] || { echo "Missing $required. Run: node tools/simulation/build.cjs" >&2; exit 1; }
done
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
launch=1; [[ "${1:-}" == "--no-launch" || "${DECK_NO_LAUNCH:-}" == "1" ]] && launch=0
dock=$launch; [[ "${DECK_NO_DOCK:-}" == "1" ]] && dock=0
unregister() { [[ -e "$1" ]] && "$lsregister" -u "$1" >/dev/null 2>&1 || true; }
# The stage is a plain folder: the bundle inside it is named Torque, not Torque.app, until it moves into place. The
# bundle being replaced is set aside there as "replaced", and replaced.from records where it came from.
stage="$apps/.Torque-installing"; staged="$stage/Torque"; replaced="$stage/replaced"; from="$stage/replaced.from"; swapped=0
# Where the set-aside bundle came from: Torque.app or Deck Driver Station.app, nothing else.
replaced_from() { local origin; origin="$(cat -- "$from" 2>/dev/null || true)"; [[ "$origin" == "$legacy" ]] && echo "$legacy" || echo "$target"; }
# Puts a set-aside bundle back when its own place is empty (a run stopped between the two moves). Fails, and leaves
# it where it is, if it cannot. A Deck Driver Station.app set aside is not put back once Torque.app stands in its stead:
# that run started from it only because there was no Torque.app, so the new one made it, and it is the copy that stays.
restore_replaced() {
  [[ -d "$replaced" ]] || return 0
  local origin; origin="$(replaced_from)"
  [[ -e "$origin" ]] && return 0
  if [[ "$origin" == "$legacy" && -d "$target" ]]; then "$lsregister" -u "$legacy" >/dev/null 2>&1 || true; return 0; fi
  mv -- "$replaced" "$origin" && rm -f -- "$from" && echo "Put back $(basename "$origin" .app), left aside by a run that stopped part way."
}
# Clears the stage, unregistering what is in it. The stage is never deleted while it holds the only copy of a
# replaced bundle: before the swap has finished, that bundle goes back to its place first, or the stage stays.
clear_stage() {
  if (( ! swapped )) && ! restore_replaced; then echo "The old app is at $replaced; the stage was kept." >&2; return 1; fi
  for old in "$staged" "$replaced" "$apps/.Torque-installing.app"; do unregister "$old"; done
  rm -rf -- "$stage" "$apps/.Torque-installing.app"; }
# First of all, before choosing what to start from: a bundle left aside by a stopped run goes back to its own place.
restore_replaced || { echo "A bundle left aside by an earlier run is at $replaced and could not be put back. Move it to ~/Applications yourself." >&2; exit 1; }
if [[ -d "$target" ]]; then base="$target"; elif [[ -d "$legacy" ]]; then base="$legacy"; else
  echo "No installed Torque.app or Deck Driver Station.app in ~/Applications. Install a macOS package first." >&2; exit 1; fi

# Close only the app running from the bundle being replaced, gracefully first.
if /usr/bin/pgrep -f "$base/Contents/MacOS/Electron" >/dev/null; then
  /usr/bin/pkill -TERM -f "$base/Contents/MacOS/Electron" || true
  for _ in $(seq 1 20); do /usr/bin/pgrep -f "$base/Contents/MacOS/Electron" >/dev/null || break; sleep 0.5; done
  /usr/bin/pkill -KILL -f "$base/Contents/MacOS/Electron" 2>/dev/null || true
  echo "Closed $(basename "$base" .app)."
fi

# Build the new bundle beside the old one, then swap, so a failure leaves the old app in place. A stage left by
# an interrupted run (or the .Torque-installing.app an older copy of this script used) is cleared first.
clear_stage; trap clear_stage EXIT
mkdir -p "$stage"; /usr/bin/ditto "$base" "$staged"
app="$staged/Contents/Resources/app"
for dir in src ui sim-runtime; do rm -rf -- "$app/$dir"; /usr/bin/ditto "$source/$dir" "$app/$dir"; done
cp "$source/package.json" "$app/package.json"
cp "$source/ui/icon.icns" "$staged/Contents/Resources/deck.icns"
plist="$staged/Contents/Info.plist"; pkgversion="$(node -p "require('$source/package.json').version")"
for kv in "CFBundleName=Torque" "CFBundleDisplayName=Torque" "CFBundleShortVersionString=$pkgversion" "CFBundleVersion=$pkgversion"; do
  /usr/bin/plutil -replace "${kv%%=*}" -string "${kv#*=}" "$plist"; done
/usr/bin/codesign --force --deep --sign - "$staged" 2>/dev/null

# Verify the copy byte for byte against the checkout.
checked=0
while IFS= read -r -d '' file; do rel="${file#$source/}"
  cmp -s "$file" "$app/$rel" || { echo "Installed $rel differs from the source; the old app is untouched." >&2; exit 1; }
  checked=$((checked+1)); done < <(find "$source/src" "$source/ui" "$source/sim-runtime" -type f -print0)

icon_changed=0; cmp -s "$base/Contents/Resources/deck.icns" "$staged/Contents/Resources/deck.icns" || icon_changed=1

# Swap: set the old bundle aside inside the stage, move the new one into place, and put the old one back if that fails.
printf '%s' "$base" > "$from"; mv -- "$base" "$replaced"
if ! { mv -- "$staged" "$target" && swapped=1; }; then
  if mv -- "$replaced" "$base" && rm -f -- "$from"; then echo "Could not move the new bundle into $target; the old app is back in place." >&2
  else trap - EXIT; echo "Could not move the new bundle into $target, nor the old one back. The old app is at $replaced." >&2; fi
  exit 1
fi
# The bundle that was replaced is not kept: unregister it, at its old path too when that was Deck Driver Station.app, then delete it.
[[ "$base" != "$target" ]] && "$lsregister" -u "$base" >/dev/null 2>&1 || true
clear_stage; trap - EXIT
[[ -L "$HOME/Desktop/Deck Driver Station.app" ]] && rm -f -- "$HOME/Desktop/Deck Driver Station.app"
[[ -d "$HOME/Desktop" && ! -e "$HOME/Desktop/Torque.app" ]] && ln -s "$target" "$HOME/Desktop/Torque.app"
# Tell LaunchServices about the new bundle, and redraw the Dock when the icon is new.
touch "$target"; "$lsregister" -f "$target" >/dev/null 2>&1 || true
if (( icon_changed )); then
  if (( dock )); then /usr/bin/killall Dock 2>/dev/null || true; echo "The icon changed; restarted the Dock."; else echo "The icon changed; the Dock was not restarted."; fi
fi
echo "Installed and verified $checked files into $target; the old bundle was removed."
(( launch )) && { /usr/bin/open "$target"; echo "Launched Torque."; }
exit 0
