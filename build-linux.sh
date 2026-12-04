#!/usr/bin/env bash
set -euo pipefail

echo "=================================================="
echo "  SwiftBeam - Linux Build Script"
echo "=================================================="
echo

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed or not in PATH."
  echo "Install Node.js LTS (e.g. https://nodejs.org/ or via nvm) and try again."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] npm is not available in PATH."
  exit 1
fi

pkill -f "swiftbeam" >/dev/null 2>&1 || true

echo "[1/6] Installing project dependencies..."
if ! npm install --no-audit --no-fund; then
  echo "[WARN] Retrying npm install with --legacy-peer-deps..."
  npm install --legacy-peer-deps --no-audit --no-fund
fi

echo "[2/6] Ensuring Electron and electron-builder are available..."
if [ ! -f "node_modules/electron/dist/electron" ]; then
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

echo "[6/6] Packaging Linux AppImage, .deb, and .tar.gz..."
export CSC_IDENTITY_AUTO_DISCOVERY=false
export ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true
DIST_ARGS=()
if [ -x "$(pwd)/node_modules/electron/dist/electron" ]; then
  DIST_ARGS+=("-c.electronDist=$(pwd)/node_modules/electron/dist")
fi
./node_modules/.bin/electron-builder --config electron-builder.yml --linux -c.electronVersion="$ELECTRON_VER" "${DIST_ARGS[@]}"

chmod +x release/*.AppImage 2>/dev/null || true

echo
echo "=================================================="
echo "  BUILD SUCCEEDED!"
echo "  Linux packages are in: $(pwd)/release"
echo "=================================================="
ls -lh release/
