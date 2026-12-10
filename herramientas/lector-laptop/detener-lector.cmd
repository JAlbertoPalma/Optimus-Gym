@echo off
rem OptimusGym - detiene el servicio de PRUEBA del lector de huella de la laptop.
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post http://localhost:3101/detener | Out-Null; 'Lector detenido.' } catch { 'El lector no estaba corriendo.' }"
