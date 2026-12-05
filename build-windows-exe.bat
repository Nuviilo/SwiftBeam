@echo off
setlocal EnableExtensions EnableDelayedExpansion

echo ==================================================
echo   SwiftBeam - Windows EXE Build Script
echo ==================================================
echo.

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js LTS from https://nodejs.org/ and run this script again.
    pause
    exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
    echo [ERROR] npm is not available in PATH.
    pause
    exit /b 1
)

REM Stop any running SwiftBeam instance so release files are not locked
taskkill /F /IM "SwiftBeam.exe" >nul 2>nul

echo [1/6] Installing project dependencies...
call npm install --no-audit --no-fund
if not errorlevel 1 goto DEPS_OK
echo [WARN] Retrying npm install with --legacy-peer-deps...
call npm install --legacy-peer-deps --no-audit --no-fund
if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
)
:DEPS_OK

REM Ensure esbuild binary exists even if npm v11 allowScripts skipped postinstall
if exist "node_modules\@esbuild\win32-x64\esbuild.exe" goto ESBUILD_OK
if not exist "node_modules\esbuild\install.js" goto ESBUILD_OK
echo Ensuring esbuild Windows binary is installed...
call node "node_modules\esbuild\install.js"
:ESBUILD_OK

echo [2/6] Ensuring Electron and electron-builder are available...
set "NEED_ELECTRON_PKG=0"
if not exist "node_modules\electron\package.json" set "NEED_ELECTRON_PKG=1"
if not exist "node_modules\electron-builder\package.json" set "NEED_ELECTRON_PKG=1"
if "!NEED_ELECTRON_PKG!"=="0" goto PKG_CHECK_DONE

call npm install --no-save --legacy-peer-deps --no-audit --no-fund --ignore-scripts electron@35.2.0 electron-builder@^26.0.12
if errorlevel 1 (
    echo [ERROR] Failed to install Electron and electron-builder packages.
    pause
    exit /b 1
)
:PKG_CHECK_DONE

for /f "delims=" %%v in ('node -p "require('./node_modules/electron/package.json').version"') do set "ELECTRON_VER=%%v"
if "!ELECTRON_VER!"=="" (
    echo [ERROR] Could not detect installed Electron version.
    pause
    exit /b 1
)
echo Detected Electron v!ELECTRON_VER!

REM Download and extract Electron runtime via resumable curl + built-in unzip (bypasses npm allowScripts & GitHub ECONNRESET)
if exist "node_modules\electron\dist\electron.exe" goto ELECTRON_READY

echo Downloading Electron v!ELECTRON_VER! Windows runtime...
set "EL_ZIP=%TEMP%\electron-v!ELECTRON_VER!-win32-x64.zip"
if exist "!EL_ZIP!" del /f /q "!EL_ZIP!" >nul 2>nul
set "EL_URL_PRIMARY=https://github.com/electron/electron/releases/download/v!ELECTRON_VER!/electron-v!ELECTRON_VER!-win32-x64.zip"
set "EL_URL_MIRROR=https://cdn.npmmirror.com/binaries/electron/v!ELECTRON_VER!/electron-v!ELECTRON_VER!-win32-x64.zip"

where curl.exe >nul 2>nul
if errorlevel 1 goto USE_PS_DOWNLOAD

curl.exe -fL --retry 5 --retry-delay 2 -C - -o "!EL_ZIP!" "!EL_URL_PRIMARY!"
if not errorlevel 1 goto EXTRACT_ELECTRON

echo [WARN] Primary GitHub download interrupted. Trying mirror...
del /f /q "!EL_ZIP!" >nul 2>nul
curl.exe -fL --retry 5 --retry-delay 2 -C - -o "!EL_ZIP!" "!EL_URL_MIRROR!"
if not errorlevel 1 goto EXTRACT_ELECTRON
goto ELECTRON_DOWNLOAD_FAIL

:USE_PS_DOWNLOAD
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -Uri '!EL_URL_PRIMARY!' -OutFile '!EL_ZIP!' -UseBasicParsing } catch { Invoke-WebRequest -Uri '!EL_URL_MIRROR!' -OutFile '!EL_ZIP!' -UseBasicParsing }"
if errorlevel 1 goto ELECTRON_DOWNLOAD_FAIL

:EXTRACT_ELECTRON
echo Extracting Electron runtime into node_modules\electron\dist...
if not exist "node_modules\electron\dist" mkdir "node_modules\electron\dist"

where tar.exe >nul 2>nul
if not errorlevel 1 (
    tar.exe -xf "!EL_ZIP!" -C "node_modules\electron\dist"
    if not errorlevel 1 goto FINALIZE_ELECTRON
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '!EL_ZIP!' -DestinationPath 'node_modules\electron\dist' -Force"
if errorlevel 1 goto ELECTRON_DOWNLOAD_FAIL

:FINALIZE_ELECTRON
node -e "const fs=require('fs');fs.writeFileSync('node_modules/electron/path.txt','electron.exe');fs.writeFileSync('node_modules/electron/dist/version','v'+process.argv[1]);" "!ELECTRON_VER!"
del /f /q "!EL_ZIP!" >nul 2>nul

if exist "node_modules\electron\dist\electron.exe" goto ELECTRON_READY

:ELECTRON_DOWNLOAD_FAIL
echo [ERROR] Could not download or extract Electron v!ELECTRON_VER!.
echo Check your internet connection and try running this script again.
pause
exit /b 1

:ELECTRON_READY
echo Electron runtime ready.

echo [3/6] Generating platform icons (build\icon.ico and build\icon.png)...
if not exist "scripts\generate-icons.mjs" goto ICONS_OK
call node "scripts\generate-icons.mjs"
if errorlevel 1 (
    echo [ERROR] Failed to generate app icons.
    pause
    exit /b 1
)
:ICONS_OK

echo [4/6] Building frontend bundle (Vite) and local Wi-Fi server...
call npm run build
if errorlevel 1 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
)

if not exist "dist-server" mkdir "dist-server"
call npm run build:server
if errorlevel 1 (
    echo [ERROR] Server bundle failed.
    pause
    exit /b 1
)

echo [5/6] Cleaning previous release output...
if exist "release" rmdir /s /q "release"

echo [6/6] Packaging Windows .exe installer and portable executable...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
set "ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true"
set "DIST_ARG=-c.electronDist=%~dp0node_modules\electron\dist"

set /a ATTEMPT=1
:BUILD_RETRY
echo Packaging attempt !ATTEMPT! of 2...
call "%~dp0node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win -c.electronVersion=!ELECTRON_VER! "!DIST_ARG!"
if not errorlevel 1 goto BUILD_OK

if !ATTEMPT! GEQ 2 goto TRY_RCEDIT_FALLBACK

set /a ATTEMPT+=1
echo [WARN] Standard packaging failed. Retrying with mirror in 2 seconds...
set "ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/"
timeout /t 2 /nobreak >nul
goto BUILD_RETRY

:TRY_RCEDIT_FALLBACK
echo [WARN] Switching to fast rcedit fallback (bypasses winCodeSign symlinks)...
if exist "release" rmdir /s /q "release"
if not exist "node_modules\rcedit\bin\rcedit-x64.exe" (
    call npm install --no-save --no-audit --no-fund --ignore-scripts rcedit
)
call "%~dp0node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win dir -c.win.signAndEditExecutable=false -c.electronVersion=!ELECTRON_VER! "!DIST_ARG!"
if errorlevel 1 goto BUILD_FAIL

if exist "node_modules\rcedit\bin\rcedit-x64.exe" if exist "release\win-unpacked\SwiftBeam.exe" (
    call "node_modules\rcedit\bin\rcedit-x64.exe" "release\win-unpacked\SwiftBeam.exe" --set-icon "build\icon.ico" --set-version-string ProductName "SwiftBeam" --set-version-string FileDescription "SwiftBeam Wi-Fi File Sharing"
)

call "%~dp0node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win portable --prepackaged "release\win-unpacked" -c.win.signAndEditExecutable=false -c.electronVersion=!ELECTRON_VER! "!DIST_ARG!"
if not errorlevel 1 goto BUILD_OK

:BUILD_FAIL
echo [ERROR] electron-builder failed to package the .exe.
pause
exit /b 1

:BUILD_OK
echo.
echo ==================================================
echo   BUILD SUCCEEDED!
echo   EXE files are in: %~dp0release
echo ==================================================
echo.
if exist "release" start "" "%~dp0release"
pause
exit /b 0
