using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Web.Script.Serialization;
using Microsoft.Win32;

public sealed class LocalcastInstallation
{
    public int format;
    public string userSid, buildId, version, application;
}

internal static class WindowsIntegration
{
    private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Localcast";
    public static string StateRoot { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Localcast"); } }
    public static string ProgramsRoot { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Localcast"); } }
    public static string UserSid { get { return WindowsIdentity.GetCurrent().User.Value; } }
    public static string MutexName { get { return @"Local\Localcast-" + UserSid; } }
    public static string LauncherName = "Localcast.exe", UninstallerName = "Desinstalar Localcast.exe";
    // The panel uses 3000; when another program already holds it, 3050. The browser keeps
    // positions and preferences per address, so each port used leaves a marker in the state
    // folder for the uninstaller to clean that address too.
    public static readonly int[] PanelPorts = { 3000, 3050 };

    public static string PanelUrl(int port) { return "http://127.0.0.1:" + port; }

    public static string PortMarker(string state, int port) { return Path.Combine(state, "panel-port-" + port); }

    public static bool PortInUse(int port)
    {
        foreach (var listener in System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())
            if (listener.Port == port) return true;
        return false;
    }

    public static bool SamePath(string first, string second)
    {
        return string.Equals(Path.GetFullPath(first).TrimEnd('\\'), Path.GetFullPath(second).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
    }

    public static bool Inside(string path, string directory)
    {
        return Path.GetFullPath(path).StartsWith(Path.GetFullPath(directory).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
    }

    private static void AtomicCopy(string source, string destination)
    {
        if (SamePath(source, destination)) return;
        string temporary = destination + ".new";
        File.Copy(source, temporary, true);
        if (File.Exists(destination)) File.Replace(temporary, destination, null);
        else File.Move(temporary, destination);
    }

    public static void Install(string state, string application, string sourceExe, PackageManifest package, string programs, bool register)
    {
        if (!Inside(application, state) || !File.Exists(Path.Combine(application, "localcast.package.json")))
            throw new Exception("La carpeta de componentes instalada no es valida.");
        Directory.CreateDirectory(state);
        string launcher = Path.Combine(state, LauncherName), uninstaller = Path.Combine(state, UninstallerName);
        AtomicCopy(sourceExe, launcher);
        AtomicCopy(Path.Combine(application, "bin", "LocalcastUninstaller.exe"), uninstaller);
        var installation = new LocalcastInstallation { format = 1, userSid = UserSid, buildId = package.buildId, version = package.version, application = Path.GetFullPath(application) };
        File.WriteAllText(Path.Combine(state, "installation.json"), new JavaScriptSerializer().Serialize(installation));
        Directory.CreateDirectory(programs);
        Shortcut(Path.Combine(programs, "Localcast.lnk"), launcher, state, "Abrir Localcast en el navegador");
        Shortcut(Path.Combine(programs, "Desinstalar Localcast.lnk"), uninstaller, state, "Eliminar Localcast y sus datos de este usuario");
        if (register)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(UninstallKey))
            {
                key.SetValue("DisplayName", "Localcast");
                key.SetValue("DisplayVersion", package.version);
                key.SetValue("InstallLocation", state);
                key.SetValue("DisplayIcon", launcher + ",0");
                key.SetValue("UninstallString", "\"" + uninstaller + "\"");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }
    }

    private static void Shortcut(string path, string target, string working, string description)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut = null;
        try
        {
            shortcut = shell.CreateShortcut(path);
            shortcut.TargetPath = target;
            shortcut.WorkingDirectory = working;
            shortcut.Description = description;
            shortcut.IconLocation = target + ",0";
            shortcut.Save();
        }
        finally
        {
            if (shortcut != null) Marshal.FinalReleaseComObject(shortcut);
            Marshal.FinalReleaseComObject(shell);
        }
    }

    public static string ShortcutTarget(string path)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut = null;
        try { shortcut = shell.CreateShortcut(path); return Convert.ToString(shortcut.TargetPath); }
        finally { if (shortcut != null) Marshal.FinalReleaseComObject(shortcut); Marshal.FinalReleaseComObject(shell); }
    }

    public static LocalcastInstallation Read(string state)
    {
        string marker = Path.Combine(state, "installation.json");
        if (!File.Exists(marker)) throw new Exception("No se encuentra una instalacion de Localcast para este usuario.");
        var installation = new JavaScriptSerializer().Deserialize<LocalcastInstallation>(File.ReadAllText(marker));
        if (installation.format != 1 || installation.userSid != UserSid || !Inside(installation.application, Path.Combine(state, "app")))
            throw new Exception("La instalacion no pertenece a este usuario o su ruta no es valida.");
        if ((File.GetAttributes(state) & FileAttributes.ReparsePoint) != 0)
            throw new Exception("La carpeta de Localcast es un enlace. No se elimina automaticamente.");
        return installation;
    }

    public static void RemoveUserEntries(string state, string programs, bool register)
    {
        foreach (string name in new[] { "Localcast.lnk", "Desinstalar Localcast.lnk" })
        {
            string file = Path.Combine(programs, name);
            if (File.Exists(file) && Inside(ShortcutTarget(file), state)) File.Delete(file);
        }
        if (Directory.Exists(programs) && Directory.GetFileSystemEntries(programs).Length == 0) Directory.Delete(programs);
        if (register)
        {
            using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey))
            {
                if (key == null) return;
                string location = Convert.ToString(key.GetValue("InstallLocation"));
                if (string.IsNullOrEmpty(location) || !SamePath(location, state)) return;
            }
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
        }
    }

    // Each build is extracted to its own folder under app\. Once a newer one is installed the
    // others are only old program files: lists, settings and records live in data\ and runtime\.
    // A folder a process is still running from is kept and removed on a later start.
    public static bool HasOtherBuilds(string state, string keep)
    {
        string root = Path.Combine(state, "app");
        if (!Directory.Exists(root)) return false;
        foreach (string folder in Directory.GetDirectories(root)) if (!SamePath(folder, keep)) return true;
        return false;
    }

    public static void RemoveOtherBuilds(string state, string keep)
    {
        string root = Path.Combine(state, "app");
        if (!Inside(keep, root) || !Directory.Exists(root)) return;
        var running = new System.Collections.Generic.List<string>();
        foreach (var process in Process.GetProcesses())
        {
            using (process)
            {
                try { running.Add(process.MainModule.FileName); } catch { }
            }
        }
        foreach (string folder in Directory.GetDirectories(root))
        {
            if (SamePath(folder, keep) || running.Exists(delegate(string file) { return Inside(file, folder); })) continue;
            try { DeleteTree(folder, root); } catch { }
        }
    }

    public static void DeleteInstallation(string state, string expected)
    {
        if (!SamePath(state, expected)) throw new Exception("La ruta de eliminacion no coincide con la instalacion.");
        Read(state);
        DeleteTree(state, state);
    }

    private static void DeleteTree(string directory, string boundary)
    {
        if (!SamePath(directory, boundary) && !Inside(directory, boundary)) throw new Exception("Ruta fuera de Localcast.");
        if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
            throw new Exception("No se siguen enlaces al eliminar Localcast.");
        foreach (string entry in Directory.GetFileSystemEntries(directory))
        {
            var attributes = File.GetAttributes(entry);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
            {
                if ((attributes & FileAttributes.Directory) != 0) Directory.Delete(entry, false);
                else File.Delete(entry);
            }
            else if ((attributes & FileAttributes.Directory) != 0) DeleteTree(entry, boundary);
            else if (!SamePath(directory, boundary) || Path.GetFileName(entry) != "installation.json") File.Delete(entry);
        }
        if (SamePath(directory, boundary)) File.Delete(Path.Combine(directory, "installation.json"));
        Directory.Delete(directory, false);
    }
}
