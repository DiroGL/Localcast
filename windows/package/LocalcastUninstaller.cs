using System;
using System.IO;
using System.Net;
using System.Diagnostics;
using System.Collections.Generic;
using System.Reflection;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class LocalcastUninstaller
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    // The panel port being addressed: 3000, or 3050 when another program held 3000.
    private static int Port = WindowsIntegration.PanelPorts[0];
    private static string BaseUrl { get { return WindowsIntegration.PanelUrl(Port); } }
    private static string ClosingMarker;

    [STAThread]
    public static int Main(string[] args)
    {
        bool testing = args.Length == 2 && args[0] == "--self-test";
        try
        {
            ServicePointManager.DefaultConnectionLimit = 16;
            if (testing) { SelfTest(Path.GetFullPath(args[1])); return 0; }
            if (args.Length == 2 && args[0] == "--finish") { Finish(args[1]); return 0; }
            if (args.Length != 0) throw new Exception("Argumentos no reconocidos.");
            string state = WindowsIntegration.StateRoot;
            var installation = WindowsIntegration.Read(state);
            if (MessageBox.Show("Se cerrara Localcast y se eliminaran sus componentes, listas importadas, favoritos, ajustes y registros de este usuario.\n\nTambien se intentaran borrar los datos de Localcast del navegador predeterminado.\n\n¿Quieres continuar?", "Desinstalar Localcast", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
            ClosingMarker = Path.Combine(state, "uninstalling");
            File.WriteAllText(ClosingMarker, "1");

            bool browserCleaned = CleanBrowser(state, installation);
            if (!browserCleaned && MessageBox.Show("No se pudo confirmar la limpieza del navegador predeterminado. Sus posiciones y preferencias pueden permanecer guardadas.\n\n¿Quieres continuar con la eliminacion de la aplicacion?", "Desinstalar Localcast", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
            StopOwnedServers(state);
            using (var mutex = new Mutex(false, WindowsIntegration.MutexName))
            {
                bool owned;
                try { owned = mutex.WaitOne(TimeSpan.FromSeconds(30)); } catch (AbandonedMutexException) { owned = true; }
                if (!owned) throw new Exception("Localcast sigue cerrandose. Espera unos segundos y vuelve a desinstalarlo.");
                try
                {
                    string id = Guid.NewGuid().ToString("N");
                    string temporary = Path.Combine(Path.GetTempPath(), "Localcast-uninstall-" + id);
                    Directory.CreateDirectory(temporary);
                    WriteResource("Remove-Firewall.ps1", Path.Combine(temporary, "Remove-Firewall.ps1"));
                    WriteResource("Finish-Uninstall.ps1", Path.Combine(temporary, "Finish-Uninstall.ps1"));
                    CleanFirewall(state, Path.Combine(temporary, "Remove-Firewall.ps1"));
                    File.WriteAllText(Path.Combine(state, "uninstall-pending.json"), Json.Serialize(new { id = id, userSid = WindowsIntegration.UserSid, parentPid = Process.GetCurrentProcess().Id, browserCleaned = browserCleaned }));
                    string child = Path.Combine(temporary, WindowsIntegration.UninstallerName);
                    File.Copy(Assembly.GetExecutingAssembly().Location, child);
                    Process.Start(new ProcessStartInfo(child, "--finish " + id) { UseShellExecute = false, CreateNoWindow = true });
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (testing) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, "Desinstalar Localcast", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally { if (ClosingMarker != null) { try { File.Delete(ClosingMarker); } catch { } } }
    }

    private static Dictionary<string, object> Get(string path)
    {
        var request = (HttpWebRequest)WebRequest.Create(BaseUrl + path);
        request.Proxy = null; request.Timeout = 1500; request.ReadWriteTimeout = 3000;
        using (var response = request.GetResponse())
        using (var reader = new StreamReader(response.GetResponseStream())) return Json.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
    }

    private static Dictionary<string, object> Health()
    {
        try { return Get("/api/health"); } catch { return null; }
    }

    private static void Post(string path, string token, object value)
    {
        var request = (HttpWebRequest)WebRequest.Create(BaseUrl + path);
        request.Proxy = null; request.Timeout = 5000; request.Method = "POST"; request.ContentType = "application/json";
        request.Headers["X-Localcast-Token"] = token;
        byte[] bytes = System.Text.Encoding.UTF8.GetBytes(Json.Serialize(value));
        request.ContentLength = bytes.Length;
        using (var output = request.GetRequestStream()) output.Write(bytes, 0, bytes.Length);
        using (var response = request.GetResponse()) { }
    }

    private static bool OwnedProcess(Process process, string state)
    {
        try { return string.Equals(process.ProcessName, "node", StringComparison.OrdinalIgnoreCase) && WindowsIntegration.Inside(process.MainModule.FileName, Path.Combine(state, "app")); }
        catch { return false; }
    }

    private static bool OwnedHealth(Dictionary<string, object> health, string state)
    {
        try
        {
            if (health == null || Convert.ToString(health["name"]) != "localcast") return false;
            using (var process = Process.GetProcessById(Convert.ToInt32(health["pid"]))) return OwnedProcess(process, state);
        }
        catch { return false; }
    }

    // The port of this installation's running server, or 0.
    private static int RunningPort(string state)
    {
        foreach (int port in WindowsIntegration.PanelPorts)
        {
            if (!WindowsIntegration.PortInUse(port)) continue;
            Port = port;
            if (OwnedHealth(Health(), state)) return port;
        }
        return 0;
    }

    // The browser keeps data per address: clean 3000 and every other port this installation used,
    // through the running server first, so that a temporary one never shares its folders with it.
    private static bool CleanBrowser(string state, LocalcastInstallation installation)
    {
        var ports = new List<int>();
        int running = RunningPort(state);
        if (running != 0) ports.Add(running);
        foreach (int port in WindowsIntegration.PanelPorts)
            if (!ports.Contains(port) && (port == WindowsIntegration.PanelPorts[0] || File.Exists(WindowsIntegration.PortMarker(state, port)))) ports.Add(port);
        bool cleaned = true;
        foreach (int port in ports)
        {
            Port = port;
            if (!CleanBrowserAt(state, installation)) cleaned = false;
        }
        return cleaned;
    }

    private static bool CleanBrowserAt(string state, LocalcastInstallation installation)
    {
        Process temporary = null;
        using (var job = new OwnedJob())
        {
            try
            {
                var health = Health();
                // Another program on the port: its address cannot be cleaned now.
                if ((health != null || WindowsIntegration.PortInUse(Port)) && !OwnedHealth(health, state)) return false;
                if (health == null)
                {
                    var start = new ProcessStartInfo(Path.Combine(installation.application, "bin", "node.exe"), "--disable-warning=ExperimentalWarning \"" + Path.Combine(installation.application, "dist", "apps", "server", "src", "index.js") + "\"");
                    start.UseShellExecute = false; start.CreateNoWindow = true; start.WorkingDirectory = installation.application;
                    foreach (string name in new[] { "NODE_OPTIONS", "NODE_PATH", "LOCALCAST_TEST", "LOCALCAST_ADMIN_PORT", "LOCALCAST_VIEWER_PORT", "LOCALCAST_PANEL_GRACE_MS", "LOCALCAST_TEST_INTERFACES" }) start.EnvironmentVariables.Remove(name);
                    start.EnvironmentVariables["LOCALCAST_STORAGE_DIR"] = state;
                    start.EnvironmentVariables["LOCALCAST_BUILD_ID"] = installation.buildId;
                    start.EnvironmentVariables["LOCALCAST_SESSION_ID"] = Guid.NewGuid().ToString();
                    start.EnvironmentVariables["LOCALCAST_AUTO_EXIT"] = "0";
                    start.EnvironmentVariables["LOCALCAST_ADMIN_PORT"] = Port.ToString();
                    temporary = Process.Start(start); job.Attach(temporary);
                    DateTime ready = DateTime.UtcNow.AddSeconds(30);
                    do { health = Health(); if (OwnedHealth(health, state)) break; Thread.Sleep(200); } while (!temporary.HasExited && DateTime.UtcNow < ready);
                    if (!OwnedHealth(health, state)) return false;
                }
                string token = Convert.ToString(Get("/api/bootstrap")["token"]);
                string id = Guid.NewGuid().ToString("N");
                Post("/api/uninstall/prepare", token, new { id = id });
                Process.Start(new ProcessStartInfo(BaseUrl + "/limpiar-datos?request=" + id) { UseShellExecute = true });
                DateTime deadline = DateTime.UtcNow.AddSeconds(30);
                do
                {
                    var status = Get("/api/uninstall/status");
                    if (Convert.ToString(status["id"]) == id && Convert.ToBoolean(status["done"]))
                    {
                        Post("/api/shutdown", token, new { });
                        // The next port may need a temporary server on the same folders.
                        for (DateTime gone = DateTime.UtcNow.AddSeconds(15); Health() != null && DateTime.UtcNow < gone; ) Thread.Sleep(250);
                        return true;
                    }
                    Thread.Sleep(250);
                } while (DateTime.UtcNow < deadline);
                return false;
            }
            catch { return false; }
            finally
            {
                if (temporary != null)
                {
                    if (!temporary.HasExited)
                    {
                        try { Post("/api/shutdown", Convert.ToString(Get("/api/bootstrap")["token"]), new { }); } catch { }
                        temporary.WaitForExit(10000);
                    }
                    temporary.Dispose();
                }
            }
        }
    }

    private static void StopOwnedServers(string state)
    {
        foreach (int port in WindowsIntegration.PanelPorts)
        {
            if (!WindowsIntegration.PortInUse(port)) continue;
            Port = port;
            if (OwnedHealth(Health(), state))
            {
                try { Post("/api/shutdown", Convert.ToString(Get("/api/bootstrap")["token"]), new { }); } catch { }
            }
        }
        foreach (var process in Process.GetProcessesByName("node"))
        {
            using (process)
            {
                if (!OwnedProcess(process, state)) continue;
                if (!process.WaitForExit(15000)) { process.Kill(); process.WaitForExit(5000); }
            }
        }
    }

    private static string PowerShell { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), @"System32\WindowsPowerShell\v1.0\powershell.exe"); } }

    private static void WriteResource(string name, string destination)
    {
        using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
    }

    private static void CleanFirewall(string state, string script)
    {
        string arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" -StateRoot \"" + state + "\"";
        int result;
        using (var check = Process.Start(new ProcessStartInfo(PowerShell, arguments + " -CheckOnly") { UseShellExecute = false, CreateNoWindow = true }))
        {
            if (!check.WaitForExit(15000)) { check.Kill(); throw new Exception("No se pudo comprobar el firewall. No se han eliminado los archivos de Localcast."); }
            result = check.ExitCode;
        }
        if (result == 0) return;
        try
        {
            using (var cleanup = Process.Start(new ProcessStartInfo(PowerShell, arguments) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden }))
            {
                cleanup.WaitForExit();
                if (cleanup.ExitCode != 0) throw new Exception("No se pudo retirar la regla del firewall.");
            }
        }
        catch { throw new Exception("No se completo la limpieza del firewall. Los archivos de Localcast se conservan para que puedas volver a desinstalarlo."); }
    }

    private static void Finish(string id)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-f0-9]{32}$")) throw new Exception("Solicitud de eliminacion no valida.");
        string temporary = Path.Combine(Path.GetTempPath(), "Localcast-uninstall-" + id);
        if (!WindowsIntegration.SamePath(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), temporary)) throw new Exception("El desinstalador debe finalizar desde su carpeta temporal.");
        string state = WindowsIntegration.StateRoot;
        WindowsIntegration.Read(state);
        var pending = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(state, "uninstall-pending.json")));
        if (Convert.ToString(pending["id"]) != id || Convert.ToString(pending["userSid"]) != WindowsIntegration.UserSid) throw new Exception("La solicitud no pertenece a este usuario.");
        try { using (var parent = Process.GetProcessById(Convert.ToInt32(pending["parentPid"]))) parent.WaitForExit(15000); } catch (ArgumentException) { }
        using (var mutex = new Mutex(false, WindowsIntegration.MutexName))
        {
            bool owned;
            try { owned = mutex.WaitOne(TimeSpan.FromSeconds(30)); } catch (AbandonedMutexException) { owned = true; }
            if (!owned) throw new Exception("Localcast sigue abierto. No se han eliminado los archivos.");
            try
            {
                StopOwnedServers(state);
                WindowsIntegration.DeleteInstallation(state, WindowsIntegration.StateRoot);
                WindowsIntegration.RemoveUserEntries(state, WindowsIntegration.ProgramsRoot, true);
            }
            finally { mutex.ReleaseMutex(); }
        }
        Process.Start(new ProcessStartInfo(PowerShell, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + Path.Combine(temporary, "Finish-Uninstall.ps1") + "\" -OwnerPid " + Process.GetCurrentProcess().Id + " -CleanupRoot \"" + temporary + "\"") { UseShellExecute = false, CreateNoWindow = true });
        string message = "Se han eliminado los componentes, los datos y los accesos de Localcast de este usuario.\n\nEl archivo original que descargaste puede seguir en tu carpeta de descargas.";
        if (!Convert.ToBoolean(pending["browserCleaned"])) message += "\n\nLos datos del navegador no se pudieron limpiar automaticamente.";
        MessageBox.Show(message, "Localcast desinstalado", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    private static void SelfTest(string root)
    {
        if (Directory.Exists(root) && Directory.GetFileSystemEntries(root).Length != 0) throw new Exception("La carpeta de prueba debe estar vacia.");
        string state = Path.Combine(root, "Localcast"), app = Path.Combine(state, "app", "test-build"), programs = Path.Combine(root, "Programs");
        Directory.CreateDirectory(Path.Combine(app, "bin"));
        File.WriteAllText(Path.Combine(app, "localcast.package.json"), "{}");
        File.Copy(Assembly.GetExecutingAssembly().Location, Path.Combine(app, "bin", "LocalcastUninstaller.exe"));
        var package = new PackageManifest { format = 1, buildId = "test-build", version = "1.0.0" };
        WindowsIntegration.Install(state, app, Assembly.GetExecutingAssembly().Location, package, programs, false);
        Directory.CreateDirectory(Path.Combine(state, "data"));
        string data = Path.Combine(state, "data", "keep.txt"); File.WriteAllText(data, "persistent");
        package.version = "1.0.1";
        WindowsIntegration.Install(state, app, Assembly.GetExecutingAssembly().Location, package, programs, false);
        if (File.ReadAllText(data) != "persistent") throw new Exception("La actualizacion borro datos.");
        if (!WindowsIntegration.SamePath(WindowsIntegration.ShortcutTarget(Path.Combine(programs, "Localcast.lnk")), Path.Combine(state, "Localcast.exe"))) throw new Exception("El acceso de Inicio no apunta a la copia instalada.");
        string other = Path.Combine(root, "unrelated.txt"); File.WriteAllText(other, "preserved");
        bool refused = false;
        try { WindowsIntegration.DeleteInstallation(state, root); } catch { refused = true; }
        if (!refused || !File.Exists(data)) throw new Exception("La eliminacion no valida correctamente su ruta.");
        WindowsIntegration.DeleteInstallation(state, state);
        WindowsIntegration.RemoveUserEntries(state, programs, false);
        if (Directory.Exists(state) || Directory.Exists(programs) || File.ReadAllText(other) != "preserved") throw new Exception("La prueba de desinstalacion no termino correctamente.");
        Console.WriteLine("PASS: accesos, actualizacion persistente y eliminacion limitada al perfil simulado; registro y firewall reales sin cambios.");
    }
}
