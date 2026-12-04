@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo   SwiftBeam - Windows EXE Build Script
echo ==================================================
echo.

cd /d "%~dp0"

where node >nul 2>nul
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js LTS from https://nodejs.org/ and run this script again.
    pause
    exit /b 1
)

where npm >nul 2>nul
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] npm is not available in PATH.
    pause
    exit /b 1
)

REM Stop any running SwiftBeam instance so release files are not locked
taskkill /F /IM "SwiftBeam.exe" >nul 2>nul

echo [1/6] Installing project dependencies...
call npm install --no-audit --no-fund
if !ERRORLEVEL! NEQ 0 (
    echo [WARN] Retrying npm install with --legacy-peer-deps...
    call npm install --legacy-peer-deps --no-audit --no-fund
    if !ERRORLEVEL! NEQ 0 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

REM Ensure esbuild native binary is present even if npm allowScripts skipped postinstall
if exist "node_modules\esbuild\install.js" (
    if not exist "node_modules\@esbuild\win32-x64\esbuild.exe" (
        echo Ensuring esbuild Windows binary is installed...
        call node "node_modules\esbuild\install.js"
    )
)

echo [2/6] Ensuring Electron 35 and electron-builder are available...
if not exist "node_modules\electron\dist\electron.exe" (
    call npm install --no-save --legacy-peer-deps --no-audit --no-fund electron@35.2.0 electron-builder@^26.0.12
    if !ERRORLEVEL! NEQ 0 (
        echo [ERROR] Failed to install Electron and electron-builder.
        pause
        exit /b 1
    )
) else if not exist "node_modules\electron-builder\package.json" (
    call npm install --no-save --legacy-peer-deps --no-audit --no-fund electron-builder@^26.0.12
    if !ERRORLEVEL! NEQ 0 (
        echo [ERROR] Failed to install electron-builder.
        pause
        exit /b 1
    )
)

REM If npm allowScripts skipped Electron postinstall, run install.js directly with retries
if not exist "node_modules\electron\dist\electron.exe" (
    set /a EL_TRY=1
    :ELECTRON_RETRY
    echo Downloading local Electron runtime ^(attempt !EL_TRY! of 3^)...
    call node "node_modules\electron\install.js"
    if exist "node_modules\electron\dist\electron.exe" goto ELECTRON_OK
    if !EL_TRY! LSS 3 (
        set /a EL_TRY+=1
        timeout /t 3 /nobreak >nul
        goto ELECTRON_RETRY
    )
    echo [ERROR] Failed to download local Electron runtime.
    pause
    exit /b 1
)
:ELECTRON_OK

for /f "delims=" %%v in ('node -p "require('./node_modules/electron/package.json').version"') do set ELECTRON_VER=%%v
if "!ELECTRON_VER!"=="" (
    echo [ERROR] Could not detect installed Electron version.
    pause
    exit /b 1
)
echo Detected Electron v!ELECTRON_VER!

echo [3/6] Generating platform icons (build\icon.ico and build\icon.png)...
if exist "scripts\generate-icons.mjs" (
    call node "scripts\generate-icons.mjs"
    if !ERRORLEVEL! NEQ 0 (
        echo [ERROR] Failed to generate app icons.
        pause
        exit /b 1
    )
)

echo [4/6] Building frontend bundle (Vite) and local Wi-Fi server...
call npm run build
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)

if not exist "dist-server" mkdir "dist-server"
call npm run build:server
if !ERRORLEVEL! NEQ 0 (
    echo [ERROR] Server bundle failed.
    pause
    exit /b 1
)

echo [5/6] Cleaning previous release output...
if exist "release" rmdir /s /q "release"

echo [6/6] Packaging Windows .exe installer and portable executable...
set CSC_IDENTITY_AUTO_DISCOVERY=false
set ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true

set "DIST_ARG="
if exist "node_modules\electron\dist\electron.exe" (
    echo Using pre-installed local Electron runtime from node_modules\electron\dist
    set DIST_ARG="-c.electronDist=%~dp0node_modules\electron\dist"
)

set /a ATTEMPT=1
:BUILD_RETRY
echo Packaging attempt !ATTEMPT! of 3...
call "%~dp0node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win -c.electronVersion=!ELECTRON_VER! !DIST_ARG!
if !ERRORLEVEL! EQU 0 goto BUILD_OK

if !ATTEMPT! LSS 3 (
    set /a ATTEMPT+=1
    echo [WARN] Packaging hit a network/download interruption. Retrying in 3 seconds...
    timeout /t 3 /nobreak >nul
    goto BUILD_RETRY
)

echo [ERROR] electron-builder failed to package the .exe after 3 attempts.
pause
exit /b 1

:BUILD_OK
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
