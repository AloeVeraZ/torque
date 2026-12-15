#!/usr/bin/env bash
set -euo pipefail
source_dir="$1"; destination="$2"; app_pid="$3"; platform="$4"; stage="$5"
# A Mac development copy can install a first Torque.app into ~/Applications, so there the destination may not exist yet.
[[ "$source_dir" == "$stage/extracted/"* ]] || exit 1
[[ -d "$destination" || ( "$platform" == darwin && "$destination" == *.app && ! -e "$destination" ) ]] || exit 1
# Tests set DECK_NO_LAUNCH=1 (nothing is opened and the Dock is left alone), DECK_NO_DOCK=1 (the Dock alone) and
# DECK_UPDATE_WAIT (seconds to wait for the app to exit, a minute otherwise).
launch() { if [[ "${DECK_NO_LAUNCH:-}" == 1 ]]; then echo "Not opening $1 (DECK_NO_LAUNCH)"; else /usr/bin/open "$1"; fi; }
if [[ "$platform" == darwin ]]; then
  lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  # lsd can register a moved bundle again shortly after its -u, so every path forgotten here is unregistered once more at
  # the end, after it is gone (forget_again).
  forgotten=("$source_dir" "$stage/previous.app"); again_done=0
  forget() { forgotten+=("$1"); "$lsregister" -u "$1" >/dev/null 2>&1 || true; rm -rf -- "$1" || true; }
  forget_again() { [[ "$again_done" == 1 ]] && return 0; again_done=1; sleep 1; for p in "${forgotten[@]}"; do "$lsregister" -u "$p" >/dev/null 2>&1 || true; done; echo "Unregistered ${#forgotten[@]} old app paths again"; return 0; }
  # However the helper ends, a bundle left in the stage would be one more Torque in Spotlight and the Apps launcher (a
  # signed unpacked copy, or the previous app with its old icon): each is unregistered and deleted, with the download.
  # previous.app goes only once an app is back at the destination: it is never the only copy. install.log,
  # install-plan.json and install.sh stay. A signal between the two moves fires no ERR trap, so the old app is put back
  # here first; if it can't be, nothing is deleted.
  cleanup() {
    set +e
    if [[ ! -e "$destination" && -e "$stage/previous.app" ]]; then mv -- "$stage/previous.app" "$destination"; fi
    if [[ ! -e "$destination" && -e "$stage/previous.app" ]]; then echo "The previous app is still at $stage/previous.app"; return 0; fi
    while IFS= read -r -d '' bundle; do forget "$bundle"; done < <(find "$stage" -name '*.app' -type d -prune ! -path "$stage/previous.app" -print0 2>/dev/null)
    rm -rf -- "$stage/extracted"
    if [[ -e "$destination" && -e "$stage/previous.app" ]]; then forget "$stage/previous.app"; fi
    find "$stage" -maxdepth 1 -type f \( -name '*.zip' -o -name '*.tar.gz' -o -name '*.part' \) -delete 2>/dev/null
    return 0
  }
  trap 'cleanup; forget_again' EXIT
  trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM
fi
for ((i=0;i<${DECK_UPDATE_WAIT:-60}*2;i++)); do kill -0 "$app_pid" 2>/dev/null || break; sleep .5; done
if kill -0 "$app_pid" 2>/dev/null; then echo 'App did not exit; update cancelled'; exit 1; fi
if [[ "$platform" == darwin ]]; then
  # Whatever fails, the app that was installed is put back if it was moved, and opened again: a failed update must not
  # leave Torque closed.
  reopen() { if [[ ! -e "$destination" && -e "$stage/previous.app" ]]; then mv -- "$stage/previous.app" "$destination" || true; fi; launch "$destination" || true; }
  trap reopen ERR
  /usr/bin/codesign --force --deep --sign - "$source_dir"
  mkdir -p -- "$(dirname -- "$destination")"
  if [[ -e "$destination" ]]; then mv -- "$destination" "$stage/previous.app"; fi
  if ! mv -- "$source_dir" "$destination"; then rm -rf -- "$destination"; reopen; exit 1; fi
  trap - ERR
  # The bundle's icon file, named by CFBundleIconFile, with or without its .icns.
  icon() { local name; name="$(/usr/bin/plutil -extract CFBundleIconFile raw -o - "$1/Contents/Info.plist" 2>/dev/null || echo deck)"; [[ "$name" == *.icns ]] || name="$name.icns"; printf '%s/Contents/Resources/%s' "$1" "$name"; }
  icon_changed=0
  if [[ -e "$stage/previous.app" ]] && ! cmp -s -- "$(icon "$stage/previous.app")" "$(icon "$destination")"; then icon_changed=1; fi
  cleanup
  # Finder and the Dock cache bundle icons; touching and re-registering shows the new one. The Dock and the Apps launcher
  # keep drawing the cached one until the Dock restarts, so that happens only when the icon really changed.
  touch -- "$destination" || true
  "$lsregister" -f "$destination" >/dev/null 2>&1 || true
  forget_again
  if [[ "$icon_changed" == 1 ]]; then
    if [[ "${DECK_NO_DOCK:-}" == 1 ]]; then echo 'The icon changed; Dock left alone (DECK_NO_DOCK)'
    elif [[ "${DECK_NO_LAUNCH:-}" == 1 ]]; then echo 'The icon changed; Dock left alone (DECK_NO_LAUNCH)'
    else echo 'The icon changed; restarting the Dock to show it'; /usr/bin/killall Dock >/dev/null 2>&1 || true; fi
  fi
  echo 'Update installed'
  launch "$destination"
else
  [[ -f "$destination/app/package.json" && -f "$source_dir/launch.sh" ]] || exit 1
  mkdir -- "$stage/previous"
  moved=(); installed=()
  # The previous version goes back and is started again: a failed update must not leave Torque closed, or half replaced.
  rollback() {
    trap - ERR; set +e
    for item in ${installed[@]+"${installed[@]}"}; do mv -- "$destination/$item" "$stage/failed-$item"; done
    for item in ${moved[@]+"${moved[@]}"}; do
      # A copy that stopped part way left a piece of the new one here: with it in place the old one would be moved inside it.
      if [[ -e "$destination/$item" ]]; then rm -rf -- "$destination/$item"; fi
      mv -- "$stage/previous/$item" "$destination/$item"
    done
    if [[ -x "$destination/launch.sh" ]]; then "$destination/launch.sh" >/dev/null 2>&1 & fi
    exit 1
  }
  trap rollback ERR
  for item in app runtime launch.sh; do
    mv -- "$destination/$item" "$stage/previous/$item"; moved+=("$item")
    mv -- "$source_dir/$item" "$destination/$item"; installed+=("$item")
  done
  trap - ERR
  # Refresh the menu icon copy and desktop entries so launchers show the updated icon.
  data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
  menu_icon="$data_dir/icons/hicolor/scalable/apps/deck-driver-station.svg"
  if [[ -f "$menu_icon" && -f "$destination/app/ui/icon.svg" ]]; then cp -- "$destination/app/ui/icon.svg" "$menu_icon" || true; fi
  desktop_dir="$(xdg-user-dir DESKTOP 2>/dev/null || printf '%s/Desktop' "$HOME")"
  for entry in "$data_dir/applications/deck-driver-station.desktop" "$desktop_dir/Deck Driver Station.desktop"; do
    if [[ -f "$entry" ]]; then touch -- "$entry" || true; fi
  done
  if [[ -d "$data_dir/icons/hicolor" ]]; then touch -- "$data_dir/icons/hicolor" || true; fi
  command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$data_dir/icons/hicolor" >/dev/null 2>&1 || true
  command -v update-desktop-database >/dev/null && update-desktop-database "$data_dir/applications" >/dev/null 2>&1 || true
  "$destination/launch.sh" >/dev/null 2>&1 &
fi
