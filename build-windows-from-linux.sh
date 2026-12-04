#!/usr/bin/env bash
set -euo pipefail

echo "=================================================="
echo "  SwiftBeam - Build Windows .EXE from Linux"
echo "=================================================="
echo

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed or not in PATH."
  echo "On Omarchy / Arch Linux, install it with: sudo pacman -S nodejs npm"
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] npm is not available in PATH."
  exit 1
fi

echo "[1/6] Installing project dependencies..."
if ! npm install --no-audit --no-fund; then
  echo "[WARN] Retrying npm install with --legacy-peer-deps..."
  npm install --legacy-peer-deps --no-audit --no-fund
fi

echo "[2/6] Ensuring Electron and electron-builder are available..."
if [ ! -f "node_modules/electron/package.json" ]; then
  npm install --no-save --legacy-peer-deps --no-audit --no-fund electron@35.2.0 electron-builder@^26.0.12
elif [ ! -f "node_modules/electron-builder/package.json" ]; then
  npm install --no-save --legacy-peer-deps --no-audit --no-fund electron-builder@^26.0.12
fi

ELECTRON_VER="$(node -p "require('./node_modules/electron/package.json').version")"
if [ -z "$ELECTRON_VER" ]; then
  echo "[ERROR] Could not detect installed Electron version."
  exit 1
fi
echo "Detected Electron v${ELECTRON_VER}"

echo "[3/6] Generating platform icons..."
if [ -f "scripts/generate-icons.mjs" ]; then
  node scripts/generate-icons.mjs
fi

echo "[4/6] Building frontend bundle (Vite) and local Wi-Fi server..."
npm run build
mkdir -p dist-server
npm run build:server

echo "[5/6] Cleaning previous release output..."
rm -rf release

echo "[6/6] Cross-compiling Windows .exe (NSIS + Portable)..."
export CSC_IDENTITY_AUTO_DISCOVERY=false
export ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true
for attempt in 1 2 3; do
  echo "Packaging attempt ${attempt} of 3..."
  if ./node_modules/.bin/electron-builder --config electron-builder.yml --win --x64 -c.electronVersion="$ELECTRON_VER"; then
    break
  fi
  if [ "$attempt" -eq 3 ]; then
    echo "[ERROR] electron-builder failed after 3 attempts."
    exit 1
  fi
  echo "[WARN] Download interrupted, retrying in 3s..."
  sleep 3
done

echo
echo "=================================================="
echo "  BUILD SUCCEEDED!"
echo "  Windows .exe files are in: $(pwd)/release"
echo "=================================================="
ls -lh release/*.exe
