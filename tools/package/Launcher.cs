// "SWU Desktop.exe": starts the app from the folder this file is in, without a console window. It does what
// "SWU_Desktop.vbs" does (runs tools\launcher.js on the Node that comes with the app) as a program that can be
// pinned and given a shortcut. Built by tools\package\build-package.js with the C# compiler that is part of Windows.
// Written for that compiler (C# 5): no newer language features.
//
// It also swaps in updates. tools\update\updater.js (run by the launcher) unpacks a release into .update\new and
// writes .update\ready.txt; the launcher then ends and starts this program with "--apply-update <its process id>".
// Once that process has ended and nothing else of the app runs, each part ("unit") the release changes is moved to
// .update\old and the new one moved in from .update\new (moves within one drive, so nothing is copied), version.json
// last; then the launcher starts again on the new parts. Until that start succeeds, .update\applied.txt is kept: the
// launcher removes it once the app is up, and "--rollback" (from a launcher whose servers did not start), or a third
// start that finds it still there, moves the old parts back and adds the release to .update\refused.txt so it is not
// taken again. Everything is written to logs\update.log.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    private static string root;

    [STAThread]
    private static int Main(string[] args)
    {
        root = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        string node = Path.Combine(root, "tools", "node26", "node.exe");
        string launcher = Path.Combine(root, "tools", "launcher.js");

        try
        {
            if (args.Length >= 2 && (args[0] == "--apply-update" || args[0] == "--rollback"))
            {
                WaitForExit(args[1]);
                if (args[0] == "--apply-update")
                {
                    ApplyUpdate();
                }
                else
                {
                    RollBack("its servers did not start");
                }
            }
            else
            {
                CheckUnconfirmedUpdate();
            }
        }
        catch (Exception error)
        {
            Log("update: " + error);
        }

        // for testing the updater on a copy of the app without starting it (its servers would take the app's ports)
        if (Environment.GetEnvironmentVariable("SWU_UPDATE_ONLY") == "true")
        {
            return 0;
        }

        if (!File.Exists(node) || !File.Exists(launcher))
        {
            MessageBox.Show(
                "SWU Desktop.exe must stay in the SWU Desktop folder, next to its tools, engine and client folders.\n\nMissing: " + (File.Exists(node) ? launcher : node),
                "SWU Desktop", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        try
        {
            ProcessStartInfo info = new ProcessStartInfo(node, "\"" + launcher + "\"");
            info.WorkingDirectory = root;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            Process.Start(info);
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show("SWU Desktop could not start:\n\n" + error.Message, "SWU Desktop", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static string UpdateDir { get { return Path.Combine(root, ".update"); } }

    private static void Log(string message)
    {
        try
        {
            string logs = Path.Combine(root, "logs");
            Directory.CreateDirectory(logs);
            File.AppendAllText(Path.Combine(logs, "update.log"), DateTime.UtcNow.ToString("o") + " " + message + "\r\n");
        }
        catch (Exception)
        {
        }
    }

    private static void WaitForExit(string processId)
    {
        int id;
        if (!int.TryParse(processId, out id))
        {
            return;
        }
        try
        {
            Process.GetProcessById(id).WaitForExit(30000);
        }
        catch (Exception)
        {
            // already ended
        }
    }

    /// <summary>The lines of one of the updater's files, as (key, value) pairs: "unit engine" is ("unit", "engine").</summary>
    private static List<KeyValuePair<string, string>> ReadLines(string file)
    {
        List<KeyValuePair<string, string>> lines = new List<KeyValuePair<string, string>>();
        foreach (string line in File.ReadAllLines(file, Encoding.UTF8))
        {
            int space = line.IndexOf(' ');
            if (space > 0)
            {
                lines.Add(new KeyValuePair<string, string>(line.Substring(0, space), line.Substring(space + 1).Trim()));
            }
        }
        return lines;
    }

    private static string Value(List<KeyValuePair<string, string>> lines, string key)
    {
        foreach (KeyValuePair<string, string> line in lines)
        {
            if (line.Key == key)
            {
                return line.Value;
            }
        }
        return "";
    }

    /// <summary>The units a release swaps, checked to be paths inside the app that are not the person's data.</summary>
    private static List<string> Units(List<KeyValuePair<string, string>> lines)
    {
        List<string> units = new List<string>();
        foreach (KeyValuePair<string, string> line in lines)
        {
            if (line.Key != "unit")
            {
                continue;
            }
            string unit = line.Value.Replace('/', '\\');
            string top = unit.Split('\\')[0];
            if (unit.Length == 0 || Path.IsPathRooted(unit) || unit.Contains("..") || unit.Contains(":")
                || top.Equals(".update", StringComparison.OrdinalIgnoreCase) || top.Equals("logs", StringComparison.OrdinalIgnoreCase)
                || AppFolder.IsData(unit) || unit.Equals("version.json", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("unexpected unit " + line.Value);
            }
            units.Add(unit);
        }
        units.Add("version.json");
        return units;
    }

    private static bool Exists(string target)
    {
        return File.Exists(target) || Directory.Exists(target);
    }

    private static void Move(string from, string to)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(to));
        if (Directory.Exists(from))
        {
            Directory.Move(from, to);
        }
        else
        {
            File.Move(from, to);
        }
    }

    /// <summary>Moves `target` out of the way into `holder` (a folder in .update), keeping its path under it.</summary>
    private static void MoveAside(string unit, string holder)
    {
        string target = Path.Combine(root, unit);
        if (Exists(target))
        {
            string aside = Path.Combine(holder, unit);
            if (Exists(aside))
            {
                aside = Path.Combine(holder + "-" + Guid.NewGuid().ToString("N"), unit);
            }
            Move(target, aside);
        }
    }

    private static void DeleteFolder(string folder)
    {
        try
        {
            if (Directory.Exists(folder))
            {
                Directory.Delete(folder, true);
            }
        }
        catch (Exception error)
        {
            Log("update: could not remove " + folder + " (" + error.Message + ")");
        }
    }

    private static void ApplyUpdate()
    {
        string ready = Path.Combine(UpdateDir, "ready.txt");
        string newDir = Path.Combine(UpdateDir, "new");
        string oldDir = Path.Combine(UpdateDir, "old");
        if (!File.Exists(ready) || !Directory.Exists(newDir))
        {
            return;
        }
        List<KeyValuePair<string, string>> lines = ReadLines(ready);
        string version = Value(lines, "version");
        List<string> units = Units(lines);

        // nothing of the app may run while its files are moved: a window or server left open keeps the release waiting
        for (int tries = 0; AppFolder.RunningProcesses(root).Count > 0; tries++)
        {
            if (tries == 20)
            {
                Log("update: release " + version + " waits: the app is still running");
                return;
            }
            Thread.Sleep(500);
        }

        // what an earlier release replaced and was never removed goes now
        DeleteFolder(oldDir);
        Log("update: swapping in release " + version + " (" + units.Count + " parts)");
        List<string> done = new List<string>();
        try
        {
            foreach (string unit in units)
            {
                MoveAside(unit, oldDir);
                done.Add(unit);
                string incoming = Path.Combine(newDir, unit);
                if (Exists(incoming))
                {
                    Move(incoming, Path.Combine(root, unit));
                }
            }
        }
        catch (Exception error)
        {
            Log("update: could not swap in release " + version + " (" + error.Message + "): putting the old parts back");
            PutBack(done, oldDir);
            File.Delete(ready);
            DeleteFolder(newDir);
            AddRefused(Value(lines, "sequence"));
            return;
        }

        List<string> applied = new List<string>();
        applied.Add("version " + version);
        applied.Add("sequence " + Value(lines, "sequence"));
        applied.Add("attempts 0");
        foreach (string unit in units)
        {
            if (unit != "version.json")
            {
                applied.Add("unit " + unit.Replace('\\', '/'));
            }
        }
        File.WriteAllLines(Path.Combine(UpdateDir, "applied.txt"), applied.ToArray(), new UTF8Encoding(false));
        File.Delete(ready);
        DeleteFolder(newDir);
        Log("update: release " + version + " swapped in");
        if (units.Exists(delegate(string unit) { return string.Equals(unit, AppFolder.AppName + ".exe", StringComparison.OrdinalIgnoreCase); }))
        {
            AppFolder.RefreshIcons(
                Path.Combine(root, AppFolder.AppName + ".exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppFolder.AppName + ".lnk"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppFolder.AppName + ".lnk"));
        }
    }

    /// <summary>Moves the release's parts out and the old ones back, for `units` (in reverse order).</summary>
    private static void PutBack(List<string> units, string oldDir)
    {
        string discarded = Path.Combine(UpdateDir, "discarded-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss"));
        for (int i = units.Count - 1; i >= 0; i--)
        {
            string unit = units[i];
            try
            {
                string kept = Path.Combine(oldDir, unit);
                MoveAside(unit, discarded);
                if (Exists(kept))
                {
                    Move(kept, Path.Combine(root, unit));
                }
            }
            catch (Exception error)
            {
                Log("update: could not put back " + unit + " (" + error.Message + ")");
            }
        }
        DeleteFolder(discarded);
    }

    private static void AddRefused(string sequence)
    {
        if (sequence.Length > 0)
        {
            File.AppendAllText(Path.Combine(UpdateDir, "refused.txt"), sequence + "\r\n");
        }
    }

    private static void RollBack(string reason)
    {
        string appliedFile = Path.Combine(UpdateDir, "applied.txt");
        if (!File.Exists(appliedFile))
        {
            return;
        }
        for (int tries = 0; AppFolder.RunningProcesses(root).Count > 0 && tries < 20; tries++)
        {
            Thread.Sleep(500);
        }
        List<KeyValuePair<string, string>> lines = ReadLines(appliedFile);
        Log("update: release " + Value(lines, "version") + " is put back: " + reason);
        PutBack(Units(lines), Path.Combine(UpdateDir, "old"));
        AddRefused(Value(lines, "sequence"));
        File.Delete(appliedFile);
        DeleteFolder(Path.Combine(UpdateDir, "old"));
    }

    /// <summary>A normal start: a release swapped in that has twice started without the app coming up is put back.</summary>
    private static void CheckUnconfirmedUpdate()
    {
        string appliedFile = Path.Combine(UpdateDir, "applied.txt");
        if (!File.Exists(appliedFile))
        {
            return;
        }
        List<KeyValuePair<string, string>> lines = ReadLines(appliedFile);
        int attempts;
        int.TryParse(Value(lines, "attempts"), out attempts);
        attempts++;
        if (attempts > 2)
        {
            RollBack("it started " + (attempts - 1) + " times without the app coming up");
            return;
        }
        List<string> rewritten = new List<string>();
        foreach (KeyValuePair<string, string> line in lines)
        {
            rewritten.Add(line.Key == "attempts" ? "attempts " + attempts : line.Key + " " + line.Value);
        }
        File.WriteAllLines(appliedFile, rewritten.ToArray(), new UTF8Encoding(false));
    }
}
