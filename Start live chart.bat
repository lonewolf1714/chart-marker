@echo off
title Live chart
python "%~dp0server.py"
if errorlevel 1 pause
