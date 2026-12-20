@echo off
cd /d "%~dp0"
if exist "dist\PhotoSelector.exe" (
    start "" "dist\PhotoSelector.exe"
) else (
    echo Executable not found. Building...
    set "PATH=%USERPROFILE%\.cargo\bin;C:\Users\Public\llvm-mingw\llvm-mingw-20261215-msvcrt-x86_64\bin;%PATH%"
    call npm run build
    if exist "dist\PhotoSelector.exe" start "" "dist\PhotoSelector.exe"
)
