@echo off
rem Signs the app file for Google Play with your own upload key. The key and its passwords stay on this computer.
rem Usage: drag the unsigned .aab file onto this file, or: sign-aab.bat app.aab keystore alias
setlocal
set "EXPECTED=3F:31:B6:5E:17:66:48:97:E5:3E:EB:63:DC:99:53:9E:87:4B:F1:EC:A2:11:CA:61:96:D9:D7:48:86:1B:4A:33"
set "AAB=%~1"
set "KEY=%~2"
set "ALIAS=%~3"
if not defined AAB set /p "AAB=Path of the unsigned .aab file: "
set "AAB=%AAB:"=%"
if not exist "%AAB%" echo File not found: "%AAB%"& goto fail

set "BIN="
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\jarsigner.exe" set "BIN=%JAVA_HOME%\bin\"
if not defined BIN if exist "%ProgramFiles%\Android\Android Studio\jbr\bin\jarsigner.exe" set "BIN=%ProgramFiles%\Android\Android Studio\jbr\bin\"
if not defined BIN where jarsigner >nul 2>nul || (echo Java was not found. Install Android Studio or a Java JDK 17, then try again.& goto fail)

if not defined KEY set /p "KEY=Path of your upload key file (.jks or .keystore): "
set "KEY=%KEY:"=%"
if not exist "%KEY%" echo File not found: "%KEY%"& goto fail
if defined ALIAS goto sign
echo.
echo These are the names (alias) in your key file:
"%BIN%keytool" -list -keystore "%KEY%"
set /p "ALIAS=Type the alias: "

:sign
set "PASS="
if defined RG_STOREPASS set "PASS=-storepass:env RG_STOREPASS"
for %%F in ("%AAB%") do set "OUT=%%~dpnF-signed.aab"
"%BIN%jarsigner" -sigalg SHA256withRSA -digestalg SHA-256 %PASS% -keystore "%KEY%" -signedjar "%OUT%" "%AAB%" "%ALIAS%"
if errorlevel 1 echo Signing failed.& goto fail

"%BIN%keytool" -printcert -jarfile "%OUT%" | findstr /c:"%EXPECTED%" >nul
if errorlevel 1 (
  echo.
  echo WARNING: this is not the key that signed RescueGrid Responder 1.0.2. Google Play will refuse the file
  echo if that version was uploaded before. Look for the older key file, or ask Google Play for a key reset.
  if not defined RG_STOREPASS pause
  exit /b 2
)
echo.
echo Done. Upload this file to Google Play: "%OUT%"
if not defined RG_STOREPASS pause
exit /b 0

:fail
if not defined RG_STOREPASS pause
exit /b 1
