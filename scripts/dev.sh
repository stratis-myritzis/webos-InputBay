#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

# Noninteractive WSL shells may otherwise select Ubuntu's older /usr/bin/node.
if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    . "$HOME/.nvm/nvm.sh"
    nvm use --silent "$(cat .nvmrc)"
fi

ACTION="${1:-help}"
DEVICE="${WEBOS_DEVICE:-b7}"

if [[ "$ACTION" == ssh ]]; then
    exec ssh "${TV_SSH_TARGET:?Set TV_SSH_TARGET, for example root@192.168.1.50}"
fi

if ! command -v node >/dev/null || ! command -v ares-package >/dev/null; then
    printf '%s\n' 'Node 20+ and @webos-tools/cli are required in WSL. See README.md.' >&2
    exit 1
fi

APP_ID="$(node -p 'require("./app/appinfo.json").id')"
APP_VERSION="$(node -p 'require("./app/appinfo.json").version')"
PACKAGE_FILE="$PROJECT_ROOT/dist/${APP_ID}_${APP_VERSION}_all.ipk"
SERVICE_DIR="/media/developer/apps/usr/palm/services/${APP_ID}.service"

package_app() {
    mkdir -p dist
    local staging
    staging="$(mktemp -d)"
    trap 'rm -rf -- "$staging"' RETURN
    cp -r app "$staging/app"
    cp -r service "$staging/service"
    arm-linux-gnueabi-gcc -Os -Wall -Wextra -Werror -static -s native/moonlight-launch.c -o "$staging/service/moonlight-launch"
    arm-linux-gnueabi-gcc -Os -Wall -Wextra -Werror -static -s native/service-launch.c -o "$staging/service/service-launch"
    local launcher_sha
    launcher_sha="$(sha256sum "$staging/service/service-launch" | cut -d' ' -f1)"
    printf '%s\n' "$launcher_sha" > dist/service-launch.sha256
    # The app passes this checksum to service/setup.sh, which verifies the launcher before installing it.
    printf 'window.INPUTBAY_BUILD = {version: "%s", launcherSha256: "%s"};\n' "$APP_VERSION" "$launcher_sha" \
        > "$staging/app/build-info.js"
    ares-package --outdir dist "$staging/app" "$staging/service"
    if [[ ! -f "$PACKAGE_FILE" ]]; then
        printf 'Expected package was not created: %s\n' "$PACKAGE_FILE" >&2
        exit 1
    fi
}

case "$ACTION" in
    check)
        bash -n scripts/dev.sh
        sh -n service/setup.sh
        node --test tests/*.test.js
        ares-package --check app service
        ;;
    package)
        package_app
        ;;
    release)
        package_app
        release_file="dist/InputBay-${APP_VERSION}.ipk"
        cp "$PACKAGE_FILE" "$release_file"
        (cd dist && sha256sum "$(basename "$release_file")" > "$(basename "$release_file").sha256")
        printf 'Release package: %s\n' "$release_file"
        cat "$release_file.sha256"
        ;;
    deploy)
        package_app
        ares-install --device "$DEVICE" "$PACKAGE_FILE"
        # The app runs the same setup itself on first launch; doing it here keeps reinstalls seamless.
        ares-novacom --device "$DEVICE" --run "/bin/sh $SERVICE_DIR/setup.sh $(cat dist/service-launch.sha256)"
        ares-launch --device "$DEVICE" "$APP_ID"
        ;;
    launch)
        ares-launch --device "$DEVICE" "$APP_ID"
        ;;
    inspect)
        exec ares-inspect --device "$DEVICE" --app "$APP_ID"
        ;;
    info)
        ares-novacom --device "$DEVICE" --run id
        ares-device --device "$DEVICE" --system-info
        ;;
    help|-h|--help)
        printf '%s\n' 'Usage: bash scripts/dev.sh {check|package|release|deploy|launch|inspect|info|ssh}'
        ;;
    *)
        printf 'Unknown command: %s\n' "$ACTION" >&2
        exit 2
        ;;
esac
