using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Collections.Generic;

// Runs without elevation. The job handle belongs only to this process; Windows
// terminates the media process when the handle closes, including forced termination.
internal static class MediaHost
{
    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimits Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits information, uint length);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenThread(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint SuspendThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);
    private static readonly List<IntPtr> HeldThreads = new List<IntPtr>();
    private static void ResumeMedia()
    {
        foreach (IntPtr thread in HeldThreads) { ResumeThread(thread); CloseHandle(thread); }
        HeldThreads.Clear();
        Console.Out.WriteLine("localcast_buffer_hold=0");
    }
    private static void HoldMedia()
    {
        if (HeldThreads.Count != 0 || child.HasExited) return;
        try {
            foreach (ProcessThread thread in child.Threads) {
                IntPtr handle = OpenThread(0x0002, false, (uint)thread.Id);
                if (handle == IntPtr.Zero) continue;
                if (SuspendThread(handle) == uint.MaxValue) CloseHandle(handle);
                else HeldThreads.Add(handle);
            }
            Console.Out.WriteLine("localcast_buffer_hold=1");
        } catch { ResumeMedia(); }
    }
    private static IntPtr job = IntPtr.Zero;
    private static Process child;
    private static readonly object Gate = new object();

    // Windows CRT quoting. No command shell is involved.
    private static string Quote(string argument)
    {
        var output = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in argument)
        {
            if (character == '\\') { slashes++; continue; }
            if (character == '"') { output.Append('\\', slashes * 2 + 1); output.Append('"'); }
            else { output.Append('\\', slashes); output.Append(character); }
            slashes = 0;
        }
        output.Append('\\', slashes * 2);
        output.Append('"');
        return output.ToString();
    }
    private static void KillOwnedJob()
    {
        lock (Gate)
        {
            if (job != IntPtr.Zero) { CloseHandle(job); job = IntPtr.Zero; }
        }
    }
    public static int Main(string[] args)
    {
        try
        {
            if (args.Length < 2) throw new ArgumentException("Missing owner PID or media executable.");
            int ownerPid;
            if (!int.TryParse(args[0], out ownerPid)) throw new ArgumentException("Invalid owner PID.");
            var owner = Process.GetProcessById(ownerPid);
            if (!string.Equals(owner.ProcessName, "node", StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("Owner must be Node.js.");
            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
            var limits = new ExtendedLimits();
            limits.Basic.LimitFlags = 0x00002000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits)))) throw new Win32Exception(Marshal.GetLastWin32Error());
            var arguments = new StringBuilder();
            for (int index = 2; index < args.Length; index++) { if (index > 2) arguments.Append(' '); arguments.Append(Quote(args[index])); }
            child = new Process();
            child.StartInfo = new ProcessStartInfo(args[1], arguments.ToString())
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            if (!child.Start()) throw new Exception("Unable to start media process.");
            if (!AssignProcessToJobObject(job, child.Handle)) { child.Kill(); throw new Win32Exception(Marshal.GetLastWin32Error()); }
            child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs data) { if (data.Data != null) { try { Console.Out.WriteLine(data.Data); } catch { KillOwnedJob(); } } };
            child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs data) { if (data.Data != null) { try { Console.Error.WriteLine(data.Data); } catch { KillOwnedJob(); } } };
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            var ownerMonitor = new Thread(delegate() { try { owner.WaitForExit(); } finally { KillOwnedJob(); } });
            ownerMonitor.IsBackground = true;
            ownerMonitor.Start();
            var inputMonitor = new Thread(delegate()
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        if (line == "pause") { HoldMedia(); continue; }
                        if (line == "resume") { ResumeMedia(); continue; }
                        if (line == "q") { ResumeMedia(); if (!child.HasExited) child.StandardInput.WriteLine("q"); return; }
                    }
                }
                catch { }
                KillOwnedJob();
            });
            inputMonitor.IsBackground = true;
            inputMonitor.Start();
            child.WaitForExit();
            return child.ExitCode;
        }
        catch (Exception exception) { Console.Error.WriteLine("Media supervisor: " + exception.Message); return 1; }
        finally { KillOwnedJob(); foreach (IntPtr thread in HeldThreads) CloseHandle(thread); if (child != null) child.Dispose(); }
    }
}
