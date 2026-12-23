#!/usr/bin/env bash
# usage: build-image.sh <work-dir> <out.erofs>
# Packs Debian arm64, the aarch64 Golem release, Node, the prepared app and the server's data into an image unkernel boots.
# If <work-dir>/compilation_cache exists (exported by bake.mjs), the VM starts with the app already compiled.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); work=$(cd "$1" && pwd); out=$2; . "$here/versions.env"
app=/opt/try-golem/app
fetch() { [ -f "$1" ] || curl -fsSL -o "$1" "$2"; echo "$3  $1" | sha256sum -c --quiet; }
fetch "$work/golem-aarch64" "https://github.com/golemcloud/golem/releases/download/v$GOLEM_VERSION/golem-aarch64-unknown-linux-gnu" "$GOLEM_AARCH64_SHA256"
fetch "$work/node-arm64.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-arm64.tar.xz" "$NODE_ARM64_SHA256"
root=$(mktemp -d); trap 'sudo rm -rf "$root"' EXIT
docker pull -q --platform linux/arm64 "$DEBIAN_IMAGE" >/dev/null
c=$(docker create --platform linux/arm64 "$DEBIAN_IMAGE" true); docker export "$c" | sudo tar -x -C "$root"; docker rm "$c" >/dev/null
sudo mkdir -p "$root/usr/local/lib/node" "$root$(dirname "$app")" "$root/etc/ssl/certs" "$root/usr/local/sbin"
sudo install -m 755 "$work/golem-aarch64" "$root/usr/local/bin/golem"
sudo tar -xJf "$work/node-arm64.tar.xz" -C "$root/usr/local/lib/node" --strip-components=1 --exclude='*/include' --exclude='*/share'
for b in node npm npx; do sudo ln -s "../lib/node/bin/$b" "$root/usr/local/bin/$b"; done
sudo cp -a "$work/data" "$root/opt/try-golem/data"
if [ -d "$work/compilation_cache" ]; then sudo cp -a "$work/compilation_cache" "$root/opt/try-golem/data/blobs/"; fi
sudo cp -a "$app" "$root$app"
# The app was installed on x86_64: replace each platform package with its arm64 build of the same version.
swap() { # <node_modules> <x64 package> <arm64 package>
  local v; v=$(jq -r .version "$root$app/$1/$2/package.json")
  local t; t=$(cd "$work" && npm pack --silent --ignore-scripts "$3@$v")
  sudo rm -rf "$root$app/$1/$2"; sudo mkdir -p "$root$app/$1/$3"; sudo tar -xzf "$work/$t" -C "$root$app/$1/$3" --strip-components=1
}
swap golem-temp/repl/ts/node_modules @esbuild/linux-x64 @esbuild/linux-arm64
swap node_modules @rollup/rollup-linux-x64-gnu @rollup/rollup-linux-arm64-gnu
sudo rm -rf "$root$app/node_modules/@rollup/rollup-linux-x64-musl"
sudo cp /etc/ssl/certs/ca-certificates.crt "$root/etc/ssl/certs/"
printf '127.0.0.1 localhost\n::1 localhost\n' | sudo tee "$root/etc/hosts" >/dev/null
sudo install -m 755 "$here/init" "$root/usr/local/sbin/kw-init"
echo golem | sudo tee "$root/usr/lib/kw-distro" >/dev/null
echo "try-golem-$GOLEM_VERSION-$(sudo find "$root" -type f -printf '%P %s\n' | sort | sha256sum | cut -c1-16)" | sudo tee "$root/usr/lib/kw-image" >/dev/null
sudo chown -R root:root "$root/opt" "$root/etc/ssl" "$root/usr/local"
rm -f "$out"
if [ "${DEDUPE:-1}" = 1 ]; then opts=-Ededupe; else opts=--workers=$(nproc); fi   # deduplication is single-threaded and slow
# In a container, for one version everywhere: with -Ededupe, erofs-utils 1.9.1 writes an empty image and
# reports success. dump.erofs also reports success for a missing file, so its output is checked.
docker run --rm -v "$root:/root-fs:ro" -v "$(dirname "$out"):/out" "$DEBIAN_X86_64_IMAGE" sh -ec "
  apt-get update -qq && apt-get install -yqq erofs-utils >/dev/null 2>&1
  mkfs.erofs --quiet -L kwroot -zzstd,level=9 -C131072 $opts /out/$(basename "$out") /root-fs
  dump.erofs --path=/usr/local/bin/golem /out/$(basename "$out") | grep -q 'regular file'"
sudo chown "$(id -u)" "$out"; ls -l "$out"
