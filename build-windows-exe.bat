@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo   SwiftBeam - Windows EXE Build Script
echo ==================================================
echo.

where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js LTS from https://nodejs.org/ and run this script again.
    pause
    exit /b 1
)

where npm >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] npm is not available in PATH.
    pause
    exit /b 1
)

echo [1/5] Installing project dependencies...
call npm install --no-audit --no-fund
if %ERRORLEVEL% NEQ 0 (
    echo [WARN] Retrying npm install with --legacy-peer-deps...
    call npm install --legacy-peer-deps --no-audit --no-fund
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

if not exist "node_modules\electron" (
    echo [2/5] Installing Electron and electron-builder for Windows packaging...
    call npm install --no-save --legacy-peer-deps --no-audit --no-fund electron electron-builder
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Failed to install Electron / electron-builder.
        pause
        exit /b 1
    )
) else (
    if not exist "node_modules\electron-builder" (
        echo [2/5] Installing electron-builder...
        call npm install --no-save --legacy-peer-deps --no-audit --no-fund electron-builder
        if %ERRORLEVEL% NEQ 0 (
            echo [ERROR] Failed to install electron-builder.
            pause
            exit /b 1
        )
    ) else (
        echo [2/5] Electron and electron-builder already installed.
    )
)

echo [3/5] Building frontend bundle (Vite)...
call npm run build
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)

echo [4/5] Bundling local Wi-Fi server (esbuild)...
call npm run build:server
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Server bundle failed.
    pause
    exit /b 1
)

echo [5/5] Packaging Windows .exe installer and portable executable...
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npx electron-builder --config electron-builder.yml --win
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] electron-builder failed to package the .exe.
    pause
    exit /b 1
)

echo.
echo ==================================================
echo   BUILD SUCCEEDED!
echo   EXE files are in: %cd%\release
echo ==================================================
echo.
if exist "release" (
    start "" "release"
)
pause
exit /b 0
