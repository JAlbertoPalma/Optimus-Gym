# OptimusGym · Servicio de PRUEBA del lector de huella de la laptop (Windows Biometric Framework).
#
# SOLO PARA DEMOSTRACIÓN. La versión final usará un lector de huella real con su SDK.
# Probado con el sensor Goodix (USB 27C6:5503), que entrega imágenes de 80×64 píxeles.
#
# Es solo un PUENTE: captura la imagen del toque y la entrega. No guarda ni compara nada;
# la API compara, cifra y guarda en la base de datos.
#
# Corre oculto. La pantalla de clientes lo inicia sola (POST /api/v1/lector/iniciar → iniciar-lector.cmd);
# Windows pide permiso de administrador porque solo a esos programas les entrega la imagen de la huella.
# Mientras captura muestra un aviso pequeño al frente ("Apoya el índice derecho · toque 1 de 3"):
# Windows solo le entrega el toque a la ventana activa. Al terminar, el foco regresa al navegador.
#
#   GET  /estado                         → { listo, sensor }
#   POST /capturar?titulo=…&detalle=…    → { imagenBase64, ancho, alto, calidad }  (espera el dedo hasta 20 s)
#        &discreto=1&espera=6            → para el Panel: aviso pequeño abajo y espera corta.
#                                          Responde 409 si el usuario está en otra ventana (no le quita el foco).
#        &teclas=1                       → si alguien teclea números (su código de cliente) mientras el aviso tiene el foco,
#                                          deja de esperar el dedo y responde { teclas } para que el Panel las reciba.
#   POST /terminar                       → oculta el aviso y regresa el foco a la ventana anterior
#   POST /detener                        → cierra el servicio
param(
  [int]$Puerto = 3101,
  # Páginas que pueden llamar a este servicio (la interfaz web de la API)
  [string[]]$Origenes = @('http://localhost:3000', 'http://127.0.0.1:3000'),
  [int]$EsperaSegundos = 20
)
$ErrorActionPreference = 'Stop'
$bitacora = Join-Path $env:TEMP 'optimusgym-lector.log'
function Anotar($texto) { Add-Content -Path $bitacora -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $texto" }

Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Web
$codigo = @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

/// Se tecleó algo mientras se esperaba el dedo (ver AvisoLector.TomarTeclas).
public class HayTeclasException : Exception { }

public static class LectorLaptop {
  const uint HUELLA = 8, POOL_SISTEMA = 1, ACCESO_CRUDO = 0x1;
  const byte DATOS_CRUDOS = 0x20, SIN_PROPOSITO = 0;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Unidad {
    public uint UnitId, PoolType, BiometricFactor, SensorSubType, Capabilities;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string DeviceInstanceId;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Description;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Manufacturer;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Model;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string SerialNumber;
    public uint FwMajor, FwMinor;
  }
  [DllImport("winbio.dll")] static extern int WinBioEnumBiometricUnits(uint factor, out IntPtr unidades, out UIntPtr n);
  [DllImport("winbio.dll")] static extern int WinBioFree(IntPtr p);
  [DllImport("winbio.dll")] static extern int WinBioOpenSession(uint factor, uint pool, uint flags, IntPtr unidades, UIntPtr n, IntPtr bd, out uint sesion);
  [DllImport("winbio.dll")] static extern int WinBioCloseSession(uint sesion);
  [DllImport("winbio.dll")] static extern int WinBioCancel(uint sesion);
  [DllImport("winbio.dll")] static extern int WinBioCaptureSample(uint sesion, byte proposito, byte flags, out uint unidad, out IntPtr muestra, out UIntPtr tam, out uint rechazo);

  static uint sesion;
  public const int ANCHO = 80, ALTO = 64;

  public static string Sensor() {
    IntPtr arr; UIntPtr n;
    int hr = WinBioEnumBiometricUnits(HUELLA, out arr, out n);
    if (hr != 0 || n.ToUInt32() == 0) return null;
    var u = (Unidad)Marshal.PtrToStructure(arr, typeof(Unidad)); WinBioFree(arr);
    return u.Manufacturer + " · " + u.Description;
  }

  public static void Abrir() {
    int hr = WinBioOpenSession(HUELLA, POOL_SISTEMA, ACCESO_CRUDO, IntPtr.Zero, UIntPtr.Zero, new IntPtr(1), out sesion);
    if (hr == unchecked((int)0x80070005)) throw new Exception("Windows negó el acceso al sensor: el servicio debe correr como administrador.");
    if (hr != 0) throw new Exception("No se pudo abrir el sensor (0x" + hr.ToString("X8") + ").");
  }
  public static void Cerrar() { if (sesion != 0) WinBioCloseSession(sesion); sesion = 0; }

  static byte[] ultima;            // último toque entregado
  const double MISMO_TOQUE = 35;   // diferencia media por píxel: dos toques distintos dan 80 o más

  // Errores de "conexión perdida" con el servicio biométrico de Windows (WbioSrvc). Windows reinicia ese servicio
  // por su cuenta (al despertar de la suspensión, tras un rato sin uso…) y la sesión abierta deja de servir.
  static bool ConexionPerdida(int hr) {
    switch ((uint)hr) {
      case 0x80010006: case 0x80010007: case 0x80010108: case 0x800706BA: case 0x800706BE: case 0x80070006: return true;
      default: return false;
    }
  }
  class SesionPerdida : Exception { public SesionPerdida(int hr) : base("0x" + hr.ToString("X8")) { } }

  /// Espera un toque NUEVO. Devuelve la imagen 80×64 (8 bits) o lanza TimeoutException / Exception.
  /// Windows solo entrega el toque a la ventana activa: antes de llamar, el aviso debe estar al frente.
  /// Si Windows reinició su servicio biométrico, se vuelve a conectar y se reintenta una vez.
  public static byte[] Capturar(int esperaMs) {
    try { return CapturarUnaVez(esperaMs); }
    catch (SesionPerdida) {
      Cerrar(); Thread.Sleep(800);
      try { Abrir(); } catch { Thread.Sleep(2000); Abrir(); }  // el servicio puede tardar un poco en volver
      return CapturarUnaVez(esperaMs);
    }
  }

  static byte[] CapturarUnaVez(int esperaMs) {
    byte[] img = null; int hr = 0; uint rechazo = 0;
    var t = Task.Run(() => {
      while (true) {
        uint unidad; IntPtr p; UIntPtr tam;
        hr = WinBioCaptureSample(sesion, SIN_PROPOSITO, DATOS_CRUDOS, out unidad, out p, out tam, out rechazo);
        if (hr != 0) return;
        var bir = new byte[(int)tam.ToUInt32()]; Marshal.Copy(p, bir, 0, bir.Length); WinBioFree(p);
        img = ImagenDe(bir);
        // Con el dedo todavía apoyado el sensor entrega otra muestra del MISMO toque: se descarta
        if (ultima == null || DiferenciaMedia(img, ultima) >= MISMO_TOQUE) return;
        Thread.Sleep(150);
      }
    });
    var reloj = System.Diagnostics.Stopwatch.StartNew();
    bool fin;
    while (!(fin = t.Wait(40)) && reloj.ElapsedMilliseconds < esperaMs && !AvisoLector.HayTeclas) { }
    if (!fin) {
      WinBioCancel(sesion); t.Wait(3000);
      if (AvisoLector.HayTeclas) throw new HayTeclasException();
      throw new TimeoutException();
    }
    if (t.IsFaulted) throw t.Exception.InnerException;
    if (ConexionPerdida(hr)) throw new SesionPerdida(hr);
    if (hr == unchecked((int)0x80098008)) throw new Exception("Toque rechazado por el sensor (detalle " + rechazo + "). Vuelve a apoyar el dedo.");
    if (hr != 0) throw new Exception("Error del sensor (0x" + hr.ToString("X8") + "). Vuelve a intentar; si se repite, detén el lector con detener-lector.cmd.");
    ultima = img;
    return img;
  }

  static double DiferenciaMedia(byte[] a, byte[] b) {
    long s = 0; for (int i = 0; i < a.Length; i++) s += Math.Abs(a[i] - b[i]);
    return (double)s / a.Length;
  }

  /// Extrae la imagen procesada del registro WinBio (bloque estándar ANSI 381) del sensor Goodix 27C6:5503.
  static byte[] ImagenDe(byte[] bir) {
    int off = BitConverter.ToInt32(bir, 12);           // bloque de datos estándar
    int rec = off + 40;                                // después de la cabecera ANSI 381
    int ancho = BitConverter.ToUInt16(bir, rec + 4), alto = BitConverter.ToUInt16(bir, rec + 6);
    int inicio = rec + 14 + 60440;                     // imagen de 8 bits dentro de los datos del fabricante
    if (ancho != ANCHO || alto != ALTO || inicio + ANCHO * ALTO > bir.Length)
      throw new Exception("Formato del sensor no reconocido (" + ancho + "x" + alto + "). Este servicio de prueba solo conoce el Goodix 27C6:5503.");
    var img = new byte[ANCHO * ALTO]; Array.Copy(bir, inicio, img, 0, img.Length); return img;
  }

  /// Calidad 0–100: porcentaje del sensor cubierto por crestas (varianza local alta).
  public static int Calidad(byte[] im) {
    int buenos = 0, R = 3;
    for (int y = 0; y < ALTO; y++) for (int x = 0; x < ANCHO; x++) {
      double s = 0, s2 = 0; int n = 0;
      for (int j = -R; j <= R; j++) for (int i = -R; i <= R; i++) {
        int yy = y + j, xx = x + i; if (yy < 0 || xx < 0 || yy >= ALTO || xx >= ANCHO) continue;
        double v = im[yy * ANCHO + xx]; s += v; s2 += v * v; n++;
      }
      double mu = s / n; if (Math.Sqrt(Math.Max(0, s2 / n - mu * mu)) > 30) buenos++;
    }
    return (int)Math.Round(100.0 * buenos / (ANCHO * ALTO));
  }
}

/// Aviso pequeño que se pone al frente mientras se captura (Windows solo entrega el toque a la ventana activa).
/// Vive en su propio hilo con su ciclo de mensajes; el resto del servicio lo usa con Mostrar/Ocultar.
public static class AvisoLector {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool unir);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cual);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int max);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  static Form forma; static Label titulo, detalle, marca; static bool chico; static IntPtr anterior = IntPtr.Zero;
  // Números tecleados mientras el aviso tiene el foco: son el código de cliente que alguien escribe en el Panel
  static readonly System.Text.StringBuilder teclas = new System.Text.StringBuilder();
  static volatile bool leerTeclas;
  public static bool HayTeclas { get { lock (teclas) return teclas.Length > 0; } }
  public static string TomarTeclas() { lock (teclas) { var s = teclas.ToString(); teclas.Clear(); return s; } }
  static void AlTeclear(object quien, KeyPressEventArgs e) {
    if (!leerTeclas) return;
    lock (teclas) if ((e.KeyChar >= '0' && e.KeyChar <= '9') || (e.KeyChar == '\r' && teclas.Length > 0)) teclas.Append(e.KeyChar);
    e.Handled = true;
  }

  public static bool AlFrenteOk;   // si el aviso quedó como ventana activa en el último Mostrar

  public static void Iniciar() {
    var listo = new ManualResetEvent(false);
    var hilo = new Thread(() => {
      forma = new Form {
        FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.CenterScreen, ShowInTaskbar = false,
        TopMost = true, Size = new Size(440, 150), BackColor = Color.FromArgb(31, 41, 51), Text = "Optimus Gym · Lector de huella"
      };
      var barra = new Panel { Dock = DockStyle.Left, Width = 6, BackColor = Color.FromArgb(232, 102, 26) };
      marca = new Label { Text = "OPTIMUS GYM · LECTOR DE HUELLA", ForeColor = Color.FromArgb(141, 152, 165), Font = new Font("Segoe UI", 8.5f, FontStyle.Bold), AutoSize = false, Location = new Point(26, 16), Size = new Size(400, 18) };
      titulo = new Label { ForeColor = Color.White, Font = new Font("Segoe UI", 17f, FontStyle.Bold), AutoSize = false, Location = new Point(24, 40), Size = new Size(400, 38) };
      detalle = new Label { ForeColor = Color.FromArgb(201, 209, 218), Font = new Font("Segoe UI", 11f), AutoSize = false, Location = new Point(26, 84), Size = new Size(400, 48) };
      forma.Controls.AddRange(new Control[] { barra, marca, titulo, detalle });
      forma.KeyPreview = true; forma.KeyPress += AlTeclear;
      var h = forma.Handle; // crea la ventana sin mostrarla
      listo.Set();
      Application.Run();
    });
    hilo.SetApartmentState(ApartmentState.STA); hilo.IsBackground = true; hilo.Start();
    listo.WaitOne();
  }

  // Panel: el aviso solo toma el foco si la ventana activa es el Panel (o ya es el aviso).
  // Si el usuario está en otra ventana (cobrando, registrando…) se quita del camino y devuelve false.
  public static bool MostrarDiscreto(string t, bool conTeclas) {
    bool ok = false;
    leerTeclas = conTeclas;
    forma.Invoke((Action)(() => {
      if (forma.Visible && !chico) return;               // otra pantalla está capturando una huella
      var fg = GetForegroundWindow();
      // Recién iniciado, Windows puede dar por activa esta misma ventana aunque esté oculta: cuenta la que está debajo
      if (fg == forma.Handle && !forma.Visible)
        do fg = GetWindow(fg, 2); while (fg != IntPtr.Zero && !(IsWindowVisible(fg) && Titulo(fg) != ""));
      if (fg != forma.Handle && !Titulo(fg).Contains("Optimus Gym · Panel")) { forma.Hide(); anterior = IntPtr.Zero; return; }
      if (fg != forma.Handle) { anterior = fg; Acomodar(true, Screen.FromHandle(fg)); }
      titulo.Text = t;
      if (!forma.Visible) forma.Show();
      AlFrenteOk = AlFrente(forma.Handle);
      ok = true;
    }));
    return ok;
  }

  static string Titulo(IntPtr h) { var s = new System.Text.StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }

  // Tamaño del aviso: pequeño abajo al centro (Panel) o normal a media pantalla
  static void Acomodar(bool pequeno, Screen pantalla) {
    chico = pequeno;
    marca.Visible = detalle.Visible = !pequeno;
    titulo.Font = new Font("Segoe UI", pequeno ? 9f : 17f, pequeno ? FontStyle.Regular : FontStyle.Bold);
    titulo.Location = pequeno ? new Point(18, 6) : new Point(24, 40);
    titulo.Size = pequeno ? new Size(170, 20) : new Size(400, 38);
    forma.Size = pequeno ? new Size(190, 30) : new Size(440, 150);
    var a = pantalla.Bounds;
    forma.Location = new Point(a.Left + (a.Width - forma.Width) / 2, pequeno ? a.Bottom - 34 : a.Top + (a.Height - forma.Height) / 2);
  }

  public static void Mostrar(string t, string d) {
    leerTeclas = false; TomarTeclas();
    forma.Invoke((Action)(() => {
      if (chico) { forma.Hide(); anterior = IntPtr.Zero; Acomodar(false, Screen.FromHandle(GetForegroundWindow())); }
      titulo.Text = t; detalle.Text = d;
      if (!forma.Visible) { var fg = GetForegroundWindow(); if (fg != forma.Handle) anterior = fg; forma.Show(); }
      AlFrenteOk = AlFrente(forma.Handle);
    }));
  }

  public static void Ocultar() {
    forma.Invoke((Action)(() => {
      if (!forma.Visible) return;
      forma.Hide();
      if (anterior != IntPtr.Zero) { AlFrente(anterior); anterior = IntPtr.Zero; }
    }));
  }

  // Windows no deja que cualquier programa se ponga al frente. Se une la entrada con la ventana activa y,
  // si no basta, se mantiene Alt presionada mientras se cambia de ventana (Windows lo permite así); Alt se
  // suelta ya sobre el aviso, para que el navegador no abra su menú.
  static bool AlFrente(IntPtr h) {
    for (int intento = 0; intento < 3 && GetForegroundWindow() != h; intento++) {
      var fg = GetForegroundWindow();
      uint hiloFg = GetWindowThreadProcessId(fg, IntPtr.Zero), propio = GetCurrentThreadId();
      bool unido = hiloFg != 0 && hiloFg != propio && AttachThreadInput(propio, hiloFg, true);
      BringWindowToTop(h); SetForegroundWindow(h);
      if (unido) AttachThreadInput(propio, hiloFg, false);
      if (GetForegroundWindow() == h) break;
      keybd_event(0x12, 0, 0x1, UIntPtr.Zero);          // Alt abajo
      SetForegroundWindow(h);
      keybd_event(0x12, 0, 0x1 | 0x2, UIntPtr.Zero);    // Alt arriba
      Thread.Sleep(50);
    }
    return GetForegroundWindow() == h;
  }
}
'@
Add-Type -TypeDefinition $codigo -ReferencedAssemblies System.Windows.Forms, System.Drawing

function Responder($ctx, [int]$estado, $objeto) {
  $origen = $ctx.Request.Headers['Origin']
  if ($origen -and $Origenes -contains $origen) {
    $ctx.Response.AddHeader('Access-Control-Allow-Origin', $origen)
    $ctx.Response.AddHeader('Vary', 'Origin')
    $ctx.Response.AddHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    $ctx.Response.AddHeader('Access-Control-Allow-Headers', 'Content-Type')
    $ctx.Response.AddHeader('Access-Control-Allow-Private-Network', 'true')
  }
  $ctx.Response.StatusCode = $estado
  if ($null -ne $objeto) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($objeto | ConvertTo-Json -Compress))
    $ctx.Response.ContentType = 'application/json; charset=utf-8'
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  }
  $ctx.Response.Close()
}

$sensor = [LectorLaptop]::Sensor()
if (-not $sensor) { Anotar 'No se encontró un sensor de huella en esta computadora.'; exit 1 }
try { [LectorLaptop]::Abrir() } catch { Anotar $_.Exception.InnerException.Message; exit 1 }

$http = New-Object Net.HttpListener
$http.Prefixes.Add("http://localhost:$Puerto/")
try { $http.Start() } catch { Anotar "El puerto $Puerto ya está en uso (¿el lector ya estaba corriendo?)."; [LectorLaptop]::Cerrar(); exit 0 }
[AvisoLector]::Iniciar()
Anotar "Lector de prueba listo en http://localhost:$Puerto · $sensor"

try {
  while ($http.IsListening) {
    $ctx = $http.GetContext()
    $ruta = $ctx.Request.Url.AbsolutePath.TrimEnd('/'); $metodo = $ctx.Request.HttpMethod
    $origen = $ctx.Request.Headers['Origin']
    if ($origen -and -not ($Origenes -contains $origen)) { Responder $ctx 403 @{ mensaje = 'Origen no permitido' }; continue }
    $discreto = $false
    try {
      if ($metodo -eq 'OPTIONS') { Responder $ctx 204 $null }
      elseif ($metodo -eq 'GET' -and $ruta -eq '/estado') { Responder $ctx 200 @{ listo = $true; sensor = $sensor; panel = $true; teclas = $true } }
      elseif ($metodo -eq 'POST' -and $ruta -eq '/capturar') {
        $q = [Web.HttpUtility]::ParseQueryString($ctx.Request.Url.Query)  # UTF-8: respeta los acentos
        $titulo = $q['titulo']; if (-not $titulo) { $titulo = 'Apoya el dedo' }
        $detalle = $q['detalle']; if (-not $detalle) { $detalle = 'Apoya el dedo en el sensor de la laptop' }
        $discreto = $q['discreto'] -eq '1'
        $espera = 0; if (-not [int]::TryParse($q['espera'], [ref]$espera) -or $espera -lt 2 -or $espera -gt 60) { $espera = $EsperaSegundos }
        if ($discreto) {
          if (-not [AvisoLector]::MostrarDiscreto($titulo, $q['teclas'] -eq '1')) { Responder $ctx 409 @{ mensaje = 'El Panel no está al frente.' }; continue }
        } else { [AvisoLector]::Mostrar($titulo, $detalle) }
        if (-not [AvisoLector]::AlFrenteOk) { Anotar 'El aviso no pudo ponerse al frente; Windows podría no entregar el toque.' }
        $img = [LectorLaptop]::Capturar($espera * 1000)
        $cal = [LectorLaptop]::Calidad($img)
        Responder $ctx 200 @{ imagenBase64 = [Convert]::ToBase64String($img); ancho = [LectorLaptop]::ANCHO; alto = [LectorLaptop]::ALTO; calidad = $cal; avisoAlFrente = [AvisoLector]::AlFrenteOk }
      }
      elseif ($metodo -eq 'POST' -and $ruta -eq '/terminar') { [AvisoLector]::Ocultar(); Responder $ctx 204 $null }
      elseif ($metodo -eq 'POST' -and $ruta -eq '/detener') { [AvisoLector]::Ocultar(); Responder $ctx 204 $null; break }
      else { Responder $ctx 404 @{ mensaje = 'Ruta no encontrada' } }
    } catch {
      $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
      if ($e -is [HayTeclasException]) {
        [AvisoLector]::Ocultar()     # lo que siga tecleando ya llega al navegador
        Start-Sleep -Milliseconds 60
        Responder $ctx 200 @{ teclas = [AvisoLector]::TomarTeclas() }
        continue
      }
      if (-not $discreto) { [AvisoLector]::Ocultar() }  # en el Panel se queda, para no parpadear entre espera y espera
      if ($e -is [TimeoutException]) { Responder $ctx 408 @{ mensaje = "No se detectó el dedo en $espera segundos."; avisoAlFrente = [AvisoLector]::AlFrenteOk } }
      else { Anotar $e.Message; Responder $ctx 500 @{ mensaje = $e.Message } }
    }
  }
} finally {
  $http.Stop(); [LectorLaptop]::Cerrar(); Anotar 'Lector detenido.'
}
