@echo off
rem OptimusGym - inicia (oculto) el servicio de PRUEBA del lector de huella de la laptop.
rem Normalmente lo inicia la pantalla de clientes. Windows pedira permiso de administrador:
rem sin el, no entrega la imagen de la huella. Para detenerlo: detener-lector.cmd
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('\"' + '%~dp0servicio-lector.ps1' + '\"')"
