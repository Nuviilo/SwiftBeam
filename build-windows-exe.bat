@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo   SwiftBeam - Windows EXE Build Script
echo ==================================================
echo.

cd /d "%~dp0"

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

REM Stop any running SwiftBeam instance so release files are not locked
taskkill /F /IM "SwiftBeam.exe" >nul 2>nul

echo [1/6] Installing project dependencies...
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

echo [2/6] Ensuring Electron and electron-builder are available...
if not exist "node_modules\electron\package.json" (
    call npm install --no-save --legacy-peer-deps --no-audit --no-fund electron electron-builder
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Failed to install Electron and electron-builder.
        pause
        exit /b 1
    )
) else if not exist "node_modules\electron-builder\package.json" (
    call npm install --no-save --legacy-peer-deps --no-audit --no-fund electron-builder
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Failed to install electron-builder.
        pause
        exit /b 1
    )
)

for /f "delims=" %%v in ('node -p "require('./node_modules/electron/package.json').version"') do set ELECTRON_VER=%%v
if "%ELECTRON_VER%"=="" (
    echo [ERROR] Could not detect installed Electron version.
    pause
    exit /b 1
)
echo Detected Electron v%ELECTRON_VER%

echo [3/6] Building frontend bundle (Vite)...
call npm run build
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)

echo [4/6] Bundling local Wi-Fi server (esbuild)...
if not exist "dist-server" mkdir "dist-server"
call npm run build:server
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Server bundle failed.
    pause
    exit /b 1
)

echo [5/6] Cleaning previous release output...
if exist "release" rmdir /s /q "release"

echo [6/6] Packaging Windows .exe installer and portable executable...
set CSC_IDENTITY_AUTO_DISCOVERY=false
set ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true
call "%~dp0node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win -c.electronVersion=%ELECTRON_VER%
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] electron-builder failed to package the .exe.
    pause
    exit /b 1
)

echo.
echo ==================================================
echo   BUILD SUCCEEDED!
echo   EXE files are in: %~dp0release
echo ==================================================
echo.
if exist "release" (
    start "" "%~dp0release"
)
pause
exit /b 0
