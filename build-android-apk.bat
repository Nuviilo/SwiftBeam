@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo   SwiftBeam - Build Android APK (No Android Studio)
echo ==================================================
echo.

cd /d "%~dp0"
set "ROOT_DIR=%cd%"

where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Node.js is required.
    pause
    exit /b 1
)

where java >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] JDK 17 is required in PATH.
    pause
    exit /b 1
)

set "SDK_DIR=%ANDROID_HOME%"
if "%SDK_DIR%"=="" set "SDK_DIR=%ANDROID_SDK_ROOT%"
if "%SDK_DIR%"=="" (
    if exist "%LOCALAPPDATA%\Android\Sdk" (
        set "SDK_DIR=%LOCALAPPDATA%\Android\Sdk"
    ) else (
        set "SDK_DIR=%ROOT_DIR%\.android-sdk"
    )
)

set "ANDROID_HOME=%SDK_DIR%"
set "ANDROID_SDK_ROOT=%SDK_DIR%"

if not exist "%SDK_DIR%\cmdline-tools\latest\bin\sdkmanager.bat" (
    echo [1/5] Downloading Android Command-Line Tools into %SDK_DIR%...
    if not exist "%SDK_DIR%\cmdline-tools" mkdir "%SDK_DIR%\cmdline-tools"
    powershell -NoProfile -Command "Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip' -OutFile '%TEMP%\cmdline-tools.zip'; Expand-Archive -Path '%TEMP%\cmdline-tools.zip' -DestinationPath '%TEMP%\cmdline-extract' -Force; Move-Item '%TEMP%\cmdline-extract\cmdline-tools' '%SDK_DIR%\cmdline-tools\latest' -Force; Remove-Item '%TEMP%\cmdline-tools.zip','%TEMP%\cmdline-extract' -Recurse -Force"
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Failed to download Android Command-Line Tools.
        pause
        exit /b 1
    )
)

set "SDKMANAGER=%SDK_DIR%\cmdline-tools\latest\bin\sdkmanager.bat"
if not exist "%SDK_DIR%\platforms\android-35" (
    echo [2/5] Installing Android SDK Platform 35 and Build Tools...
    echo y| call "%SDKMANAGER%" --sdk_root="%SDK_DIR%" --licenses >nul 2>nul
    call "%SDKMANAGER%" --sdk_root="%SDK_DIR%" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] sdkmanager failed to install Android SDK 35.
        pause
        exit /b 1
    )
) else (
    echo [2/5] Android SDK Platform 35 already installed.
)

set "SDK_ESCAPED=%SDK_DIR:\=\\%"
echo sdk.dir=%SDK_ESCAPED%> "%ROOT_DIR%\android\local.properties"

set "GRADLE_BIN="
where gradle >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    set "GRADLE_BIN=gradle"
) else (
    if not exist "%ROOT_DIR%\.gradle-dist\gradle-8.9\bin\gradle.bat" (
        echo [3/5] Downloading Gradle 8.9...
        if not exist "%ROOT_DIR%\.gradle-dist" mkdir "%ROOT_DIR%\.gradle-dist"
        powershell -NoProfile -Command "Invoke-WebRequest -Uri 'https://services.gradle.org/distributions/gradle-8.9-bin.zip' -OutFile '%TEMP%\gradle89.zip'; Expand-Archive -Path '%TEMP%\gradle89.zip' -DestinationPath '%ROOT_DIR%\.gradle-dist' -Force; Remove-Item '%TEMP%\gradle89.zip' -Force"
        if %ERRORLEVEL% NEQ 0 (
            echo [ERROR] Failed to download Gradle 8.9.
            pause
            exit /b 1
        )
    )
    set "GRADLE_BIN=%ROOT_DIR%\.gradle-dist\gradle-8.9\bin\gradle.bat"
)

echo [4/5] Building web bundle and compiling Android APK...
pushd "%ROOT_DIR%\android"
call "%GRADLE_BIN%" assembleDebug --no-daemon
if %ERRORLEVEL% NEQ 0 (
    popd
    echo [ERROR] Gradle APK build failed.
    pause
    exit /b 1
)
popd

echo [5/5] Copying APK to release\SwiftBeam.apk...
if not exist "%ROOT_DIR%\release" mkdir "%ROOT_DIR%\release"
copy /Y "%ROOT_DIR%\android\app\build\outputs\apk\debug\app-debug.apk" "%ROOT_DIR%\release\SwiftBeam.apk" >nul

echo.
echo ==================================================
echo   APK BUILD SUCCEEDED!
echo   Output: %ROOT_DIR%\release\SwiftBeam.apk
echo ==================================================
pause
exit /b 0
