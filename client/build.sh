#!/bin/sh
# Baut bb für alle Plattformen nach ../public/dl (nicht im Git). Braucht Go.
set -e
cd "$(dirname "$0")"
mkdir -p ../public/dl
for t in linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64; do
  os=${t%/*}; a=${t#*/}; ext=; [ "$os" = windows ] && ext=.exe
  CGO_ENABLED=0 GOOS=$os GOARCH=$a go build -trimpath -ldflags='-s -w' -o "../public/dl/bb-$os-$a$ext" .
done
ls -la ../public/dl
