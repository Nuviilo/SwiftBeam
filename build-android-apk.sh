#!/usr/bin/env bash
set -euo pipefail

echo "=================================================="
echo "  SwiftBeam - Build Android APK (No Android Studio)"
echo "=================================================="
echo

cd "$(dirname "$0")"
ROOT_DIR="$(pwd)"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js and npm are required. On Omarchy/Arch: sudo pacman -S nodejs npm"
  exit 1
fi

if ! command -v java >/dev/null 2>&1; then
  echo "[ERROR] Java (JDK 17) is required. On Omarchy/Arch: sudo pacman -S jdk17-openjdk"
  exit 1
fi

if ! command -v unzip >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  echo "[ERROR] curl and unzip are required. On Omarchy/Arch: sudo pacman -S curl unzip"
  exit 1
fi

# 1. Locate or bootstrap lightweight Android SDK Command-Line Tools (no Android Studio needed)
SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$SDK_DIR" ] || [ ! -d "$SDK_DIR" ]; then
  if [ -d "$HOME/Android/Sdk" ]; then
    SDK_DIR="$HOME/Android/Sdk"
  elif [ -d "/opt/android-sdk" ]; then
    SDK_DIR="/opt/android-sdk"
  else
    SDK_DIR="$ROOT_DIR/.android-sdk"
  fi
fi

export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"

if [ ! -f "$SDK_DIR/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "[1/5] Downloading Android Command-Line Tools into $SDK_DIR..."
  mkdir -p "$SDK_DIR/cmdline-tools"
  TMP_ZIP="$(mktemp /tmp/cmdline-tools.XXXXXX.zip)"
  curl -fL "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" -o "$TMP_ZIP"
  TMP_EXTRACT="$(mktemp -d /tmp/cmdline-extract.XXXXXX)"
  unzip -q "$TMP_ZIP" -d "$TMP_EXTRACT"
  rm -rf "$SDK_DIR/cmdline-tools/latest"
  mv "$TMP_EXTRACT/cmdline-tools" "$SDK_DIR/cmdline-tools/latest"
  rm -rf "$TMP_ZIP" "$TMP_EXTRACT"
fi

SDKMANAGER="$SDK_DIR/cmdline-tools/latest/bin/sdkmanager"
if [ ! -d "$SDK_DIR/platforms/android-35" ] || [ ! -d "$SDK_DIR/build-tools/35.0.0" ]; then
  echo "[2/5] Installing Android SDK Platform 35 & Build Tools..."
  yes | "$SDKMANAGER" --sdk_root="$SDK_DIR" --licenses >/dev/null 2>&1 || true
  "$SDKMANAGER" --sdk_root="$SDK_DIR" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
else
  echo "[2/5] Android SDK Platform 35 already installed."
fi

# Ensure local.properties points Gradle to the SDK
echo "sdk.dir=$SDK_DIR" > "$ROOT_DIR/android/local.properties"

# 2. Locate or bootstrap Gradle 8.9
GRADLE_BIN="$(command -v gradle || true)"
if [ -z "$GRADLE_BIN" ]; then
  GRADLE_HOME_DIR="$ROOT_DIR/.gradle-dist/gradle-8.9"
  if [ ! -x "$GRADLE_HOME_DIR/bin/gradle" ]; then
    echo "[3/5] Downloading Gradle 8.9..."
    mkdir -p "$ROOT_DIR/.gradle-dist"
    TMP_GRADLE="$(mktemp /tmp/gradle.XXXXXX.zip)"
    curl -fL "https://services.gradle.org/distributions/gradle-8.9-bin.zip" -o "$TMP_GRADLE"
    unzip -q "$TMP_GRADLE" -d "$ROOT_DIR/.gradle-dist"
    rm -f "$TMP_GRADLE"
  fi
  GRADLE_BIN="$GRADLE_HOME_DIR/bin/gradle"
else
  echo "[3/5] Using system Gradle: $GRADLE_BIN"
fi

echo "[4/5] Building web bundle and compiling Android APK..."
cd "$ROOT_DIR/android"
"$GRADLE_BIN" assembleDebug --no-daemon

APK_SRC="$ROOT_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
if [ ! -f "$APK_SRC" ]; then
  echo "[ERROR] APK was not produced at $APK_SRC"
  exit 1
fi

echo "[5/5] Copying APK to release/SwiftBeam.apk..."
mkdir -p "$ROOT_DIR/release"
cp "$APK_SRC" "$ROOT_DIR/release/SwiftBeam.apk"

echo
echo "=================================================="
echo "  APK BUILD SUCCEEDED!"
echo "  Output: $ROOT_DIR/release/SwiftBeam.apk"
echo "=================================================="
ls -lh "$ROOT_DIR/release/SwiftBeam.apk"
