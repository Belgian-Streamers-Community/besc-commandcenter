@echo off
rem BESC Kit-agent starten (Streamkit fase 1). Zet dit bestand in de kitmap naast START-BESC.cmd.
rem Gebruik: 04-Agent.cmd            blijven draaien
rem          04-Agent.cmd --check    alleen configuratie controleren
rem          04-Agent.cmd --once     een proefronde
setlocal
set "KIT=%~dp0"
set "NODE=%KIT%node\node.exe"
if not exist "%NODE%" (
  where node >nul 2>nul && (set "NODE=node") || (
    echo Node.js niet gevonden. Pak de officiele Windows-zip van nodejs.org ^(LTS, x64^) uit in "%KIT%node\" zodat node.exe daar staat.
    pause & exit /b 1
  )
)
if not exist "%KIT%agent\besc-kit-agent.mjs" ( echo De map "%KIT%agent" ontbreekt. & pause & exit /b 1 )
title BESC Kit-agent
set "MODE=%~1"
if "%MODE%"=="" set "MODE=--run"
"%NODE%" "%KIT%agent\besc-kit-agent.mjs" %MODE%
set RC=%ERRORLEVEL%
if not "%MODE%"=="--run" pause
exit /b %RC%
