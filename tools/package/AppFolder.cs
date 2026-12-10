// What the setup and the uninstaller both need to know about an installed copy of SWU Desktop: whether a folder holds
// one, which of its folders are the person's own data, closing the app running from it, and removing its files.
// Compiled into Setup.cs, Uninstall.cs and Launcher.cs by tools\package\build-package.js (C# 5, for the compiler in
// Windows).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Threading;

internal static class AppFolder
{
    public const string AppName = "SWU Desktop";

    /// <summary>The key of the app's entry in Settings > Apps (for the person who installed it).</summary>
    public const string AppsKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\SWU Desktop";

    /// <summary>What the person has made in the app: decks, settings, game history, simulation reports.</summary>
    public static readonly string[] DataFolders = { "data", ".app-data", ".app-profile" };

    /// <summary>Why `folder` must not be treated as an installed copy, or null when it is one.</summary>
    public static string ReasonItIsNotAnInstall(string folder)
    {
        string root = Path.GetPathRoot(folder);
        if (string.Equals(folder.TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
        {
            return "That is the top of a drive, not an installed copy of SWU Desktop.";
        }
        if (!File.Exists(Path.Combine(folder, AppName + ".exe")) || !File.Exists(Path.Combine(folder, @"tools\launcher.js")) || !Directory.Exists(Path.Combine(folder, "engine")))
        {
            return "This folder does not hold an installed copy of SWU Desktop:\n" + folder;
        }
        if (Directory.Exists(Path.Combine(folder, @"engine\.git")) || Directory.Exists(Path.Combine(folder, @"client\.git")))
        {
            return "This is the development copy of SWU Desktop, which is not changed this way:\n" + folder;
        }
        return null;
    }

    /// <summary>The ids of the programs of the app running from `folder`: its servers and window, and an older window that ran in Edge or Chrome on the folder's browser profile.</summary>
    public static List<int> RunningProcesses(string folder)
    {
        string prefix = folder.TrimEnd('\\') + "\\";
        string profile = prefix + ".app-profile";
        int self = Process.GetCurrentProcess().Id;
        List<int> ids = new List<int>();
        try
        {
            using (ManagementObjectSearcher searcher = new ManagementObjectSearcher("SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process"))
            {
                foreach (ManagementBaseObject found in searcher.Get())
                {
                    int id = Convert.ToInt32(found["ProcessId"]);
                    string exe = found["ExecutablePath"] as string;
                    string commandLine = found["CommandLine"] as string;
                    bool ours = (exe != null && exe.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        || (commandLine != null && commandLine.IndexOf(profile, StringComparison.OrdinalIgnoreCase) >= 0);
                    if (ours && id != self)
                    {
                        ids.Add(id);
                    }
                }
            }
        }
        catch (Exception)
        {
            // without the list of processes, files of a running app are reported as in use
        }
        return ids;
    }

    /// <summary>Closes the app running from `folder`, if it is.</summary>
    public static void CloseApp(string folder)
    {
        List<Process> closing = new List<Process>();
        foreach (int id in RunningProcesses(folder))
        {
            try
            {
                Process process = Process.GetProcessById(id);
                process.Kill();
                closing.Add(process);
            }
            catch (Exception)
            {
                // already gone, or not ours to close
            }
        }
        foreach (Process process in closing)
        {
            try
            {
                process.WaitForExit(5000);
            }
            catch (Exception)
            {
            }
        }
    }

    public static bool IsData(string relativePath)
    {
        foreach (string data in DataFolders)
        {
            if (relativePath.StartsWith(data + "\\", StringComparison.OrdinalIgnoreCase) || string.Equals(relativePath, data, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }
        return false;
    }

    /// <summary>
    /// Removes the files in `folder` except `keep` (a file or a folder, or null) and, with `keepData`, the person's data.
    /// Folders left empty are removed too. Returns how many files could not be removed.
    /// </summary>
    public static int RemoveFiles(string folder, bool keepData, string keep, Action<int> report)
    {
        string prefix = folder.TrimEnd('\\') + "\\";
        string keptFolder = keep == null ? null : keep.TrimEnd('\\') + "\\";
        string[] files = Directory.GetFiles(folder, "*", SearchOption.AllDirectories);
        int failed = 0;
        int lastPercent = -1;
        for (int i = 0; i < files.Length; i++)
        {
            string file = files[i];
            bool kept = (keep != null && (string.Equals(file, keep, StringComparison.OrdinalIgnoreCase) || file.StartsWith(keptFolder, StringComparison.OrdinalIgnoreCase)))
                || (keepData && IsData(file.Substring(prefix.Length)));
            if (!kept && !DeleteFile(file))
            {
                failed++;
            }
            int percent = (int)((i + 1) * 100L / Math.Max(1, files.Length));
            if (percent != lastPercent)
            {
                lastPercent = percent;
                report(percent);
            }
        }

        // the folders left empty, deepest first
        string[] folders = Directory.GetDirectories(folder, "*", SearchOption.AllDirectories);
        Array.Sort(folders, delegate(string a, string b) { return b.Length.CompareTo(a.Length); });
        foreach (string dir in folders)
        {
            try
            {
                if (Directory.GetFileSystemEntries(dir).Length == 0)
                {
                    Directory.Delete(dir);
                }
            }
            catch (Exception)
            {
                // left behind; the files in it, if any, were counted
            }
        }
        return failed;
    }

    private static bool DeleteFile(string file)
    {
        for (int attempt = 0; attempt < 5; attempt++)
        {
            try
            {
                File.SetAttributes(file, FileAttributes.Normal);
                File.Delete(file);
                return true;
            }
            catch (FileNotFoundException)
            {
                return true;
            }
            catch (DirectoryNotFoundException)
            {
                return true;
            }
            catch (Exception)
            {
                // a program that was just closed may still hold it for a moment
                Thread.Sleep(200);
            }
        }
        return false;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern void SHChangeNotify(int eventId, int flags, string item1, IntPtr item2);

    /// <summary>
    /// Makes Windows show the icon of the app as it is now. Explorer keeps the icon it last drew for a path, so a new
    /// "SWU Desktop.exe" in the same folder (a reinstall or an update) kept showing the old icon on its shortcuts.
    /// `paths` are the files whose icons may have changed: the program and its shortcuts.
    /// </summary>
    public static void RefreshIcons(params string[] paths)
    {
        try
        {
            foreach (string path in paths)
            {
                SHChangeNotify(0x00002000 /* SHCNE_UPDATEITEM */, 0x0005 /* SHCNF_PATHW */, path, IntPtr.Zero);
            }
            SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0x1000 /* SHCNF_IDLIST | SHCNF_FLUSH */, null, IntPtr.Zero);

            // what Windows itself runs to redraw its icons from the files, not from what it remembers of them
            string refresher = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "ie4uinit.exe");
            if (File.Exists(refresher))
            {
                ProcessStartInfo info = new ProcessStartInfo(refresher, "-show");
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                using (Process process = Process.Start(info))
                {
                    process.WaitForExit(10000);
                }
            }
        }
        catch (Exception)
        {
            // an old icon on a shortcut is not worth failing an install or an update for
        }
    }
}
