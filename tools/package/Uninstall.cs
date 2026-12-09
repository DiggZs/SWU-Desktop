// "Uninstall.exe": removes an installed SWU Desktop from this computer. The setup puts it in the install folder and
// lists the app under Settings > Apps, whose Uninstall button runs it. It closes the app if it is open, removes the
// app's files (keeping the person's decks, settings, game history and simulation reports if they ask), the shortcuts
// that start this copy and the Apps entry. Built by tools\package\build-package.js with the C# compiler that is part of
// Windows, so it is written for that compiler (C# 5).
//
//     Uninstall.exe                              asks, with a window
//     Uninstall.exe --quiet [--remove-data]      without a window; keeps the decks and history unless --remove-data

using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Uninstaller
{
    public const string AppName = AppFolder.AppName;
    public const string AppsKey = AppFolder.AppsKey;

    public static string InstallFolder
    {
        get { return Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location); }
    }

    /// <summary>Why this folder must not be removed, or null when it is an installed copy of the app.</summary>
    public static string ReasonNotToRemove(string folder)
    {
        return AppFolder.ReasonItIsNotAnInstall(folder);
    }

    /// <summary>
    /// Removes the app's files from `folder`, except this program (which is removed once it has ended) and, with
    /// `keepData`, the person's decks and history. Returns how many files could not be removed.
    /// </summary>
    public static int RemoveFiles(string folder, bool keepData, Action<int> report)
    {
        int failed = AppFolder.RemoveFiles(folder, keepData, Assembly.GetExecutingAssembly().Location, delegate(int percent) { report(percent * 95 / 100); });
        report(100);
        return failed;
    }

    /// <summary>Removes the Desktop and Start menu shortcuts that start the copy in `folder` (others are left alone).</summary>
    public static void RemoveShortcuts(string folder)
    {
        string exe = Path.Combine(folder, AppName + ".exe");
        Environment.SpecialFolder[] places = { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Programs };
        foreach (Environment.SpecialFolder place in places)
        {
            try
            {
                string shortcut = Path.Combine(Environment.GetFolderPath(place), AppName + ".lnk");
                if (File.Exists(shortcut) && string.Equals(TargetOf(shortcut), exe, StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(shortcut);
                }
            }
            catch (Exception)
            {
                // a shortcut left behind does no harm
            }
        }
    }

    private static string TargetOf(string shortcutPath)
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(shellType);
        object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
        return (string)shortcut.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, shortcut, null);
    }

    /// <summary>Removes the app's entry from Settings > Apps, if it is the entry of the copy in `folder`.</summary>
    public static void RemoveAppsEntry(string folder)
    {
        try
        {
            string location;
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(AppsKey))
            {
                if (key == null)
                {
                    return;
                }
                location = key.GetValue("InstallLocation") as string;
            }
            if (location != null && string.Equals(location.TrimEnd('\\'), folder.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            {
                Registry.CurrentUser.DeleteSubKeyTree(AppsKey, false);
            }
        }
        catch (Exception)
        {
            // an entry left behind: Settings > Apps offers to remove it when its uninstaller is gone
        }
    }

    /// <summary>
    /// Once this program has ended: removes it, and the install folder if nothing is left in it (the decks and history,
    /// when they are kept, stay in it). Called as it ends; a program cannot delete itself while it runs, so a hidden
    /// command prompt tries every second until this one has closed (for up to a minute), then removes the folder.
    /// </summary>
    public static void RemoveSelfLater(string folder)
    {
        string self = Assembly.GetExecutingAssembly().Location;
        string command = "/c (for /l %i in (1,1,60) do @if exist \"" + self + "\" (del /f /q \"" + self + "\" >nul 2>&1"
            + " & if exist \"" + self + "\" ping -n 2 127.0.0.1 >nul)) & rmdir \"" + folder + "\" >nul 2>&1";
        ProcessStartInfo info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), command);
        info.WorkingDirectory = Path.GetTempPath();
        info.CreateNoWindow = true;
        info.UseShellExecute = false;
        info.WindowStyle = ProcessWindowStyle.Hidden;
        Process.Start(info);
    }

    /// <summary>The whole removal, apart from this program itself (see <see cref="RemoveSelfLater"/>). Returns how many files could not be removed.</summary>
    public static int Run(string folder, bool keepData, Action<int> report)
    {
        AppFolder.CloseApp(folder);
        int failed = RemoveFiles(folder, keepData, report);
        RemoveShortcuts(folder);
        RemoveAppsEntry(folder);
        return failed;
    }
}

internal sealed class UninstallForm : Form
{
    private readonly string folder;
    private readonly CheckBox keepBox = new CheckBox();
    private readonly ProgressBar progress = new ProgressBar();
    private readonly Label status = new Label();
    private readonly Button removeButton = new Button();
    private readonly Button cancelButton = new Button();
    private readonly BackgroundWorker worker = new BackgroundWorker();
    private bool done;

    /// <summary>Whether the app was removed, so this program is to be removed too once its window has closed.</summary>
    public bool Removed { get; private set; }

    public UninstallForm(string folder)
    {
        this.folder = folder;
        this.Text = "Uninstall " + Uninstaller.AppName;
        this.ClientSize = new Size(560, 250);
        this.FormBorderStyle = FormBorderStyle.FixedDialog;
        this.MaximizeBox = false;
        this.MinimizeBox = false;
        this.StartPosition = FormStartPosition.CenterScreen;
        this.Font = new Font("Segoe UI", 9.5f);
        try
        {
            this.Icon = Icon.ExtractAssociatedIcon(Path.Combine(folder, Uninstaller.AppName + ".exe"));
        }
        catch (Exception)
        {
            // the default icon will do
        }

        Label intro = new Label();
        intro.Text = "This removes SWU Desktop from this computer: the app in\n" + folder + "\n"
            + "and its Desktop and Start menu shortcuts. If the app is open, it is closed first.";
        intro.SetBounds(16, 14, 528, 66);
        this.Controls.Add(intro);

        this.keepBox.Text = "Keep my decks, settings, game history and simulation reports\n"
            + "(they stay in that folder; installing SWU Desktop there again brings them back)";
        this.keepBox.Checked = true;
        this.keepBox.CheckAlign = ContentAlignment.TopLeft;
        this.keepBox.TextAlign = ContentAlignment.TopLeft;
        this.keepBox.SetBounds(16, 86, 528, 44);
        this.Controls.Add(this.keepBox);

        this.progress.SetBounds(16, 142, 528, 20);
        this.Controls.Add(this.progress);

        this.status.SetBounds(16, 168, 528, 36);
        this.Controls.Add(this.status);

        this.removeButton.Text = "Uninstall";
        this.removeButton.SetBounds(344, 208, 96, 30);
        this.removeButton.Click += this.RemoveOrClose;
        this.Controls.Add(this.removeButton);

        this.cancelButton.Text = "Cancel";
        this.cancelButton.SetBounds(448, 208, 96, 30);
        this.cancelButton.Click += delegate { this.Close(); };
        this.Controls.Add(this.cancelButton);
        this.CancelButton = this.cancelButton;

        this.worker.WorkerReportsProgress = true;
        this.worker.DoWork += delegate(object sender, DoWorkEventArgs e)
        {
            e.Result = Uninstaller.Run(this.folder, (bool)e.Argument, this.worker.ReportProgress);
        };
        this.worker.ProgressChanged += delegate(object sender, ProgressChangedEventArgs e)
        {
            this.progress.Value = Math.Min(100, Math.Max(0, e.ProgressPercentage));
            this.status.Text = "Removing... " + e.ProgressPercentage + "%";
        };
        this.worker.RunWorkerCompleted += this.Finished;
    }

    private void RemoveOrClose(object sender, EventArgs e)
    {
        if (this.done)
        {
            this.Close();
            return;
        }
        this.keepBox.Enabled = false;
        this.removeButton.Enabled = false;
        this.cancelButton.Enabled = false;
        this.status.Text = "Closing the app if it is open...";
        this.worker.RunWorkerAsync(this.keepBox.Checked);
    }

    private void Finished(object sender, RunWorkerCompletedEventArgs e)
    {
        this.done = true;
        this.removeButton.Text = "Close";
        this.removeButton.Enabled = true;
        if (e.Error != null)
        {
            this.status.Text = "Not everything was removed: " + e.Error.Message;
            return;
        }
        this.Removed = true;
        int failed = (int)e.Result;
        this.progress.Value = 100;
        if (failed > 0)
        {
            this.status.Text = "Removed, except " + failed + " file(s) in use. Restart the computer and delete the folder to remove them.";
        }
        else if (this.keepBox.Checked)
        {
            this.status.Text = "SWU Desktop has been removed. Your decks and history are kept in that folder: delete it to remove them too.";
        }
        else
        {
            this.status.Text = "SWU Desktop has been removed.";
        }
    }
}

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        // nothing may hold the install folder open while it is removed
        Environment.CurrentDirectory = Path.GetTempPath();

        string folder = Uninstaller.InstallFolder;
        bool quiet = Array.IndexOf(args, "--quiet") >= 0;
        string reason = Uninstaller.ReasonNotToRemove(folder);
        if (reason != null)
        {
            if (!quiet)
            {
                MessageBox.Show(reason, "Uninstall " + Uninstaller.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            return 2;
        }

        if (quiet)
        {
            try
            {
                int failed = Uninstaller.Run(folder, Array.IndexOf(args, "--remove-data") < 0, delegate(int percent) { });
                Uninstaller.RemoveSelfLater(folder);
                return failed == 0 ? 0 : 1;
            }
            catch (Exception)
            {
                return 1;
            }
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        UninstallForm form = new UninstallForm(folder);
        Application.Run(form);
        if (form.Removed)
        {
            Uninstaller.RemoveSelfLater(folder);
        }
        return 0;
    }
}
