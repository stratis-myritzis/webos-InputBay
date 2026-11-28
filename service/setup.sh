#!/bin/sh
# One-time root setup, run by InputBay through Homebrew Channel's exec service
# (or by "npm run deploy"). Usage: setup.sh <sha256 of service-launch>
#
# webOS runs developer-app services in a jail that cannot read input devices or
# change Moonlight. This registers a small launcher that starts the InputBay
# service outside the jail, as Moonlight's own app user, never as root.
set -eu
id=com.inputbay.app.service
pkg=/media/developer/apps/usr/palm/services/$id
dir=/var/lib/webosbrew/inputbay
svc=/var/luna-service2-dev/services.d/$id.service
stock="/usr/bin/run-js-service -n $pkg"
runner=/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/run-js-service

fail() { echo "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail 'Setup must run as root. Is Homebrew Channel running with root access?'
[ -r "$runner" ] || fail 'Homebrew Channel is not installed.'
[ -f "$svc" ] || fail 'InputBay is not installed correctly. Reinstall it and try again.'
[ -d /var/palm/jail/com.limelight.webos ] || fail 'Install Moonlight and open it once, then run setup again.'
printf '%s' "${1-}" | grep -qxE '[0-9a-f]{64}' || fail 'Missing launcher checksum.'

umask 077
mkdir -p "$dir"
[ ! -L "$dir" ] && [ "$(stat -c %u "$dir")" = 0 ] || fail "Unexpected owner of $dir."
chmod 755 "$dir"
# Keep a root-owned copy, verified against the checksum built into the app.
cp "$pkg/service-launch" "$dir/launcher.new"
printf '%s  %s\n' "$1" "$dir/launcher.new" | sha256sum -c - >/dev/null || {
    rm -f "$dir/launcher.new"; fail 'The bundled launcher failed verification.'
}
chmod 755 "$dir/launcher.new"
mv -f "$dir/launcher.new" "$dir/launcher"
grep -qxF "Exec=$stock" "$svc" || grep -qxF "Exec=$dir/launcher" "$svc" ||
    fail 'Unexpected service registration; not changing it.'
sed "s|^Exec=.*|Exec=$dir/launcher|" "$svc" > "$dir/service.new"
chmod 644 "$dir/service.new"
cat "$dir/service.new" > "$svc"
rm -f "$dir/service.new"
ls-control scan-services >/dev/null 2>&1 || true

# Stop the jailed instance so the next request starts the registered launcher.
for pid in $(ps -eo pid,args | awk -v id="$id" '$2 == id || (index($0, "run-js-service") && index($0, "/" id)) {print $1}'); do
    [ "$pid" = $$ ] || kill "$pid" 2>/dev/null || true
done
echo 'InputBay setup complete.'
