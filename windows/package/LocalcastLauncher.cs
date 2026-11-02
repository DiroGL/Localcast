using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Collections.Generic;
using System.ComponentModel;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public sealed class PackageFile { public string path; public string sha256; public long size; }
public sealed class PackageManifest { public int format; public string buildId; public string version; public PackageFile[] files; }

internal static class LocalcastLauncher
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly object LogGate = new object();
    private static PackageManifest Package;

    [STAThread]
    public static int Main(string[] args)
    {
        bool diagnostic = args.Length != 0;
        try
        {
            ServicePointManager.DefaultConnectionLimit = 16;
            using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream("package-manifest.json"))
            using (var reader = new StreamReader(input)) Package = Json.Deserialize<PackageManifest>(reader.ReadToEnd());
            if (Package.format != 1 || !System.Text.RegularExpressions.Regex.IsMatch(Package.buildId, "^[0-9a-f]{20}$"))
                throw new Exception("El paquete de Localcast no es valido.");
            if (args.Length == 2 && args[0] == "--extract-only")
            {
                string target = Path.GetFullPath(args[1]);
                RequireEmpty(target);
                Extract(target);
                Console.WriteLine(Json.Serialize(new { buildId = Package.buildId, files = Package.files.Length, directory = target }));
                return 0;
            }
            if (args.Length == 4 && args[0] == "--self-test")
            {
                int admin = int.Parse(args[2]), viewer = int.Parse(args[3]);
                if (admin < 1024 || admin > 65535 || viewer < 1024 || viewer > 65535 || admin == viewer)
                    throw new Exception("Puertos de prueba no validos.");
                string target = Path.GetFullPath(args[1]);
                RequireEmpty(target);
                string testState = Path.Combine(target, "state");
                string application = Path.Combine(testState, "app", Package.buildId);
                Extract(application);
                string programs = Path.Combine(target, "Programs");
                WindowsIntegration.Install(testState, application, Assembly.GetExecutingAssembly().Location, Package, programs, false);
                Run(application, testState, admin, viewer, true);
                if (!WindowsIntegration.SamePath(WindowsIntegration.ShortcutTarget(Path.Combine(programs, "Localcast.lnk")), Path.Combine(testState, "Localcast.exe")))
                    throw new Exception("El acceso de Inicio no apunta a la copia instalada.");
                WindowsIntegration.DeleteInstallation(testState, testState);
                WindowsIntegration.RemoveUserEntries(testState, programs, false);
                Console.WriteLine(Json.Serialize(new { ok = true, buildId = Package.buildId, files = Package.files.Length }));
                return 0;
            }
            if (args.Length != 0) throw new Exception("Argumentos no reconocidos.");
            if (new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator))
                throw new Exception("Abre Localcast normalmente, sin Ejecutar como administrador. El permiso se solicita al pulsar Emitir.");
            string state = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Localcast");
            string sid = WindowsIdentity.GetCurrent().User.Value;
            using (var mutex = new Mutex(false, "Local\\Localcast-" + sid))
            {
                bool owned;
                try { owned = mutex.WaitOne(0); } catch (AbandonedMutexException) { owned = true; }
                if (!owned)
                {
                    DateTime deadline = DateTime.UtcNow.AddSeconds(60);
                    do
                    {
                        if (ReuseExisting()) return 0;
                        Thread.Sleep(250);
                    } while (DateTime.UtcNow < deadline);
                    throw new Exception("Localcast se esta iniciando. Vuelve a abrirlo en unos segundos.");
                }
                try
                {
                    if (ReuseExisting()) return 0;
                    string cache = Path.Combine(state, "app");
                    Directory.CreateDirectory(cache);
                    string application = Path.Combine(cache, Package.buildId);
                    if (!Verify(application))
                    {
                        string staging = Path.Combine(cache, Package.buildId + ".new-" + Guid.NewGuid().ToString("N"));
                        Extract(staging);
                        // Preserve an incomplete old cache rather than deleting an unknown directory.
                        if (Directory.Exists(application)) Directory.Move(application, application + ".old-" + Guid.NewGuid().ToString("N"));
                        Directory.Move(staging, application);
                    }
                    WindowsIntegration.Install(state, application, Assembly.GetExecutingAssembly().Location, Package, WindowsIntegration.ProgramsRoot, true);
                    Run(application, state, 3000, 3001, false);
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (diagnostic) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, "Localcast", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool ReuseExisting()
    {
        var health = TryGet("http://127.0.0.1:3000/api/health");
        if (health == null) return false;
        if (!health.ContainsKey("name") || Convert.ToString(health["name"]) != "localcast")
            throw new Exception("El puerto 3000 esta ocupado por otro programa.");
        if (!health.ContainsKey("buildId") || Convert.ToString(health["buildId"]) != Package.buildId)
            throw new Exception("Localcast ya esta abierto con otra version. Cierralo antes de ejecutar esta version.");
        OpenBrowser();
        return true;
    }

    private static void RequireEmpty(string directory)
    {
        if (Directory.Exists(directory) && Directory.GetFileSystemEntries(directory).Length != 0)
            throw new Exception("La carpeta de prueba debe estar vacia.");
    }

    private static string SafePath(string directory, string relative)
    {
        string prefix = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0) throw new Exception("Ruta no valida en el paquete.");
        string full = Path.GetFullPath(Path.Combine(prefix, relative.Replace('/', Path.DirectorySeparatorChar)));
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new Exception("Ruta fuera del paquete.");
        return full;
    }

    private static string Hash(string file)
    {
        using (var input = File.OpenRead(file))
        using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    private static bool Verify(string directory)
    {
        foreach (var file in Package.files)
        {
            string path = SafePath(directory, file.path);
            if (!File.Exists(path) || new FileInfo(path).Length != file.size || Hash(path) != file.sha256) return false;
        }
        return true;
    }

    private static void Extract(string directory)
    {
        RequireEmpty(directory);
        Directory.CreateDirectory(directory);
        var expected = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in Package.files) if (!expected.Add(file.path)) throw new Exception("Archivo duplicado en el paquete.");
        using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var archive = new ZipArchive(input, ZipArchiveMode.Read))
        {
            foreach (var entry in archive.Entries)
            {
                if (!expected.Remove(entry.FullName)) throw new Exception("Archivo inesperado en el paquete.");
                string destination = SafePath(directory, entry.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write))
                using (var content = entry.Open()) content.CopyTo(output);
            }
        }
        if (expected.Count != 0 || !Verify(directory)) throw new Exception("El paquete esta incompleto o danado. Vuelve a descargar Localcast.");
    }

    private static Dictionary<string, object> Get(string url)
    {
        var request = (HttpWebRequest)WebRequest.Create(url);
        request.Proxy = null;
        request.Timeout = 1000;
        request.ReadWriteTimeout = 2000;
        using (var response = request.GetResponse())
        using (var reader = new StreamReader(response.GetResponseStream())) return Json.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
    }

    private static Dictionary<string, object> TryGet(string url)
    {
        try { return Get(url); } catch (WebException) { return null; }
    }

    private static WebResponse Panel(string baseUrl)
    {
        var request = (HttpWebRequest)WebRequest.Create(baseUrl + "/api/events");
        request.Proxy = null;
        request.Timeout = 5000;
        request.KeepAlive = false;
        var response = request.GetResponse();
        if (response.GetResponseStream().ReadByte() < 0) throw new Exception("El panel de prueba no se conecto.");
        return response;
    }

    private static void Log(string path, string line)
    {
        if (line == null) return;
        lock (LogGate) { try { File.AppendAllText(path, line + Environment.NewLine); } catch { } }
    }

    private static void OpenBrowser()
    {
        Process.Start(new ProcessStartInfo("http://127.0.0.1:3000") { UseShellExecute = true });
    }

    private static void Run(string application, string state, int admin, int viewer, bool smoke)
    {
        string logs = Path.Combine(state, "runtime", "logs");
        Directory.CreateDirectory(logs);
        string outputLog = Path.Combine(logs, "server.log"), errorLog = Path.Combine(logs, "server-error.log");
        File.WriteAllText(outputLog, "");
        File.WriteAllText(errorLog, "");
        var start = new ProcessStartInfo(Path.Combine(application, "bin", "node.exe"), "--disable-warning=ExperimentalWarning \"" + Path.Combine(application, "dist", "apps", "server", "src", "index.js") + "\"");
        start.WorkingDirectory = application;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardOutput = true;
        start.RedirectStandardError = true;
        foreach (string name in new[] { "NODE_OPTIONS", "NODE_PATH", "LOCALCAST_TEST", "LOCALCAST_ADMIN_PORT", "LOCALCAST_VIEWER_PORT", "LOCALCAST_PANEL_GRACE_MS", "LOCALCAST_TEST_INTERFACES" }) start.EnvironmentVariables.Remove(name);
        start.EnvironmentVariables["LOCALCAST_STORAGE_DIR"] = state;
        start.EnvironmentVariables["LOCALCAST_BUILD_ID"] = Package.buildId;
        start.EnvironmentVariables["LOCALCAST_SESSION_ID"] = Guid.NewGuid().ToString();
        start.EnvironmentVariables["LOCALCAST_AUTO_EXIT"] = "1";
        if (smoke)
        {
            start.EnvironmentVariables["LOCALCAST_TEST"] = "1";
            start.EnvironmentVariables["LOCALCAST_ADMIN_PORT"] = admin.ToString();
            start.EnvironmentVariables["LOCALCAST_VIEWER_PORT"] = viewer.ToString();
            start.EnvironmentVariables["LOCALCAST_PANEL_GRACE_MS"] = "1000";
        }
        using (var job = new OwnedJob())
        using (var server = new Process())
        {
            server.StartInfo = start;
            server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs data) { Log(outputLog, data.Data); };
            server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs data) { Log(errorLog, data.Data); };
            server.Start();
            job.Attach(server);
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
            string baseUrl = "http://127.0.0.1:" + admin;
            DateTime deadline = DateTime.UtcNow.AddSeconds(60);
            Dictionary<string, object> health = null;
            while (!server.HasExited && DateTime.UtcNow < deadline)
            {
                health = TryGet(baseUrl + "/api/health");
                if (health != null) break;
                Thread.Sleep(150);
            }
            if (health == null || Convert.ToInt32(health["pid"]) != server.Id || Convert.ToString(health["buildId"]) != Package.buildId)
            {
                if (smoke && File.Exists(errorLog)) Console.Error.WriteLine(File.ReadAllText(errorLog));
                throw new Exception("Localcast no pudo iniciarse. Comprueba el puerto " + admin + ". Registro: " + errorLog);
            }
            if (smoke)
            {
                var boot = Get(baseUrl + "/api/bootstrap");
                if (Convert.ToInt32(((Dictionary<string, object>)boot["stats"])["total"]) != 0 || ((System.Collections.ICollection)boot["playlists"]).Count != 0)
                    throw new Exception("El paquete contiene datos personales.");
                deadline = DateTime.UtcNow.AddSeconds(30);
                bool available = false;
                do
                {
                    boot = Get(baseUrl + "/api/bootstrap");
                    available = Convert.ToBoolean(((Dictionary<string, object>)boot["media"])["available"]);
                    if (available) break;
                    Thread.Sleep(200);
                } while (DateTime.UtcNow < deadline);
                if (!available) throw new Exception("Las herramientas multimedia del paquete no funcionan.");
                string database = Path.Combine(state, "runtime", "test-" + admin, "data", "catalog.db");
                if (!File.Exists(database)) throw new Exception("El catalogo no se guardo separado de la aplicacion extraida.");
                using (var first = Panel(baseUrl))
                {
                    using (var second = Panel(baseUrl)) { }
                    Thread.Sleep(1300);
                    if (server.HasExited) throw new Exception("El servidor se apago con un panel abierto.");
                }
                if (!server.WaitForExit(15000) || server.ExitCode != 0) throw new Exception("El cierre del paquete no termino correctamente.");
            }
            else
            {
                OpenBrowser();
                server.WaitForExit();
                if (server.ExitCode != 0 && !File.Exists(Path.Combine(state, "uninstalling"))) throw new Exception("Localcast se cerro por un error. Registro: " + errorLog);
            }
        }
    }
}

// Own only the server tree. The user's browser is launched outside this job.
internal sealed class OwnedJob : IDisposable
{
    [StructLayout(LayoutKind.Sequential)] private struct Basic { public long UserTime, JobTime; public uint Flags; public UIntPtr Min, Max; public uint Processes; public UIntPtr Affinity; public uint Priority, Scheduling; }
    [StructLayout(LayoutKind.Sequential)] private struct Counters { public ulong A, B, C, D, E, F; }
    [StructLayout(LayoutKind.Sequential)] private struct Limits { public Basic Basic; public Counters Io; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, uint length);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    private IntPtr handle;
    public OwnedJob()
    {
        handle = CreateJobObject(IntPtr.Zero, null);
        var limits = new Limits(); limits.Basic.Flags = 0x2000;
        if (handle == IntPtr.Zero || !SetInformationJobObject(handle, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits))))
        { Dispose(); throw new Win32Exception(Marshal.GetLastWin32Error()); }
    }
    public void Attach(Process process)
    {
        if (!AssignProcessToJobObject(handle, process.Handle)) { process.Kill(); throw new Win32Exception(Marshal.GetLastWin32Error()); }
    }
    public void Dispose() { if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; } }
}
