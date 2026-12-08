// "SWU-Desktop-Setup.exe": installs SWU Desktop on a Windows computer. The app's files are a zip archive added to the
// end of this program by tools\package\build-package.js; this unpacks them into the folder chosen, makes the
// shortcuts, lists the app under Settings > Apps (for the person installing it, so its Uninstall button runs
// Uninstall.exe in that folder) and offers to start the app. Nothing is downloaded and nothing is written outside that
// folder, the shortcuts and that entry. Built with the C# compiler that is part of Windows, so it is written for that
// compiler (C# 5).
//
// Installing over an earlier copy closes it if it is running and replaces its files, keeping the person's decks,
// settings, game history and simulation reports (see AppFolder.cs).
//
// The end of the file is: <zip archive> <32 bytes: SHA-256 of the archive> <8 bytes: length of the archive>
// <8 bytes: "SWUDPKG2">. The archive is checked against that hash before anything is changed on the computer.

using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Reflection;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

/// <summary>A part of another stream, read as a stream of its own that starts at 0.</summary>
internal sealed class WindowStream : Stream
{
    private readonly Stream inner;
    private readonly long start;
    private readonly long length;
    private long position;

    public WindowStream(Stream inner, long start, long length)
    {
        this.inner = inner;
        this.start = start;
        this.length = length;
    }

    public override bool CanRead { get { return true; } }
    public override bool CanSeek { get { return true; } }
    public override bool CanWrite { get { return false; } }
    public override long Length { get { return this.length; } }

    public override long Position
    {
        get { return this.position; }
        set { this.position = value; }
    }

    public override int Read(byte[] buffer, int offset, int count)
    {
        long left = this.length - this.position;
        if (left <= 0)
        {
            return 0;
        }
        this.inner.Position = this.start + this.position;
        int read = this.inner.Read(buffer, offset, (int)Math.Min(count, left));
        this.position += read;
        return read;
    }

    public override long Seek(long offset, SeekOrigin origin)
    {
        this.position = origin == SeekOrigin.Begin ? offset : origin == SeekOrigin.Current ? this.position + offset : this.length + offset;
        return this.position;
    }

    public override void Flush() { }
    public override void SetLength(long value) { throw new NotSupportedException(); }
    public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
}

internal sealed class SetupForm : Form
{
    private const string AppName = AppFolder.AppName;
    private const string Marker = "SWUDPKG2";
    private const int TailLength = 32 + 8 + 8;


    private readonly TextBox folderBox = new TextBox();
    private readonly Button browseButton = new Button();
    private readonly CheckBox desktopBox = new CheckBox();
    private readonly CheckBox startMenuBox = new CheckBox();
    private readonly ProgressBar progress = new ProgressBar();
    private readonly Label status = new Label();
    private readonly Button installButton = new Button();
    private readonly Button closeButton = new Button();
    private readonly BackgroundWorker worker = new BackgroundWorker();
    private bool installed;

    public SetupForm()
    {
        this.Text = AppName + " Setup";
        this.ClientSize = new Size(560, 300);
        this.FormBorderStyle = FormBorderStyle.FixedDialog;
        this.MaximizeBox = false;
        this.StartPosition = FormStartPosition.CenterScreen;
        this.Font = new Font("Segoe UI", 9.5f);
        try
        {
            this.Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        }
        catch (Exception)
        {
            // the default icon will do
        }

        Label intro = new Label();
        intro.Text = "This installs SWU Desktop: Star Wars: Unlimited on this computer, against local AI players.\n"
            + "Everything it needs is in this file; nothing is downloaded. It needs about 1 GB of disk space\n"
            + "and runs in a window of its own (no web browser is used).";
        intro.SetBounds(16, 14, 528, 62);
        this.Controls.Add(intro);

        Label folderLabel = new Label();
        folderLabel.Text = "Install in:";
        folderLabel.SetBounds(16, 86, 528, 20);
        this.Controls.Add(folderLabel);

        this.folderBox.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppName);
        this.folderBox.SetBounds(16, 108, 430, 26);
        this.Controls.Add(this.folderBox);

        this.browseButton.Text = "Browse...";
        this.browseButton.SetBounds(454, 106, 90, 28);
        this.browseButton.Click += this.Browse;
        this.Controls.Add(this.browseButton);

        this.desktopBox.Text = "Put a shortcut on the Desktop";
        this.desktopBox.Checked = true;
        this.desktopBox.SetBounds(16, 146, 260, 24);
        this.Controls.Add(this.desktopBox);

        this.startMenuBox.Text = "Put a shortcut in the Start menu";
        this.startMenuBox.Checked = true;
        this.startMenuBox.SetBounds(284, 146, 260, 24);
        this.Controls.Add(this.startMenuBox);

        this.progress.SetBounds(16, 186, 528, 20);
        this.Controls.Add(this.progress);

        this.status.Text = "Installing over an earlier copy updates it: its decks, game history and settings are kept.";
        this.status.SetBounds(16, 212, 528, 40);
        this.Controls.Add(this.status);

        this.installButton.Text = "Install";
        this.installButton.SetBounds(344, 258, 96, 30);
        this.installButton.Click += this.InstallOrStart;
        this.Controls.Add(this.installButton);
        this.AcceptButton = this.installButton;

        this.closeButton.Text = "Close";
        this.closeButton.SetBounds(448, 258, 96, 30);
        this.closeButton.Click += delegate { this.Close(); };
        this.Controls.Add(this.closeButton);

        this.worker.WorkerReportsProgress = true;
        this.worker.DoWork += this.Unpack;
        this.worker.ProgressChanged += delegate(object sender, ProgressChangedEventArgs e)
        {
            this.progress.Value = Math.Min(100, Math.Max(0, e.ProgressPercentage));
            this.status.Text = "Installing... " + e.ProgressPercentage + "%";
        };
        this.worker.RunWorkerCompleted += this.Finished;
    }

    private void Browse(object sender, EventArgs e)
    {
        using (FolderBrowserDialog dialog = new FolderBrowserDialog())
        {
            dialog.Description = "Choose where to install SWU Desktop. A folder named \"" + AppName + "\" is made there.";
            if (dialog.ShowDialog(this) == DialogResult.OK)
            {
                string chosen = dialog.SelectedPath;
                this.folderBox.Text = string.Equals(Path.GetFileName(chosen), AppName, StringComparison.OrdinalIgnoreCase) ? chosen : Path.Combine(chosen, AppName);
            }
        }
    }

    private void InstallOrStart(object sender, EventArgs e)
    {
        if (this.installed)
        {
            Process.Start(new ProcessStartInfo(Path.Combine(this.folderBox.Text, AppName + ".exe")) { WorkingDirectory = this.folderBox.Text });
            this.Close();
            return;
        }

        string folder = this.folderBox.Text.Trim();
        if (folder.Length == 0 || !Path.IsPathRooted(folder))
        {
            MessageBox.Show(this, "Choose a folder to install in, with its full path.", this.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        if (folder.Length > 90)
        {
            MessageBox.Show(this, "That folder's path is too long for some of the app's files. Choose one closer to the top of the drive.", this.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        this.folderBox.Text = folder;
        this.folderBox.Enabled = false;
        this.browseButton.Enabled = false;
        this.desktopBox.Enabled = false;
        this.startMenuBox.Enabled = false;
        this.installButton.Enabled = false;
        this.closeButton.Enabled = false;
        this.status.Text = "Installing...";
        this.worker.RunWorkerAsync(folder);
    }

    private void Unpack(object sender, DoWorkEventArgs e)
    {
        UnpackArchive((string)e.Argument, this.worker.ReportProgress);
    }

    /// <summary>
    /// Installs the app in `folder`, telling `report` each percent done: checks the archive at the end of this program,
    /// closes and clears out an earlier copy there (keeping the person's data), then unpacks the archive.
    /// </summary>
    public static void UnpackArchive(string folder, Action<int> report)
    {
        folder = Path.GetFullPath(folder);
        string prefix = folder.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string self = Assembly.GetExecutingAssembly().Location;

        using (FileStream setup = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            byte[] tail = new byte[TailLength];
            if (setup.Length < TailLength)
            {
                throw new InvalidDataException("This setup file is incomplete.");
            }
            setup.Position = setup.Length - TailLength;
            ReadFully(setup, tail);
            long archiveLength = BitConverter.ToInt64(tail, 32);
            if (Encoding.ASCII.GetString(tail, 40, 8) != Marker || archiveLength <= 0 || archiveLength > setup.Length - TailLength)
            {
                throw new InvalidDataException("This setup file holds no app files: it is incomplete, or was not built by build-package.js.");
            }
            long archiveStart = setup.Length - TailLength - archiveLength;

            // 0-20%: the archive is exactly what was built (a file damaged in copying is caught before anything changes)
            byte[] expected = new byte[32];
            Array.Copy(tail, 0, expected, 0, 32);
            if (!SameBytes(Hash(new WindowStream(setup, archiveStart, archiveLength), delegate(int percent) { report(percent / 5); }), expected))
            {
                throw new InvalidDataException("This setup file is damaged (its contents do not match what was built). Copy it again and run the new copy.");
            }

            using (ZipArchive archive = new ZipArchive(new WindowStream(setup, archiveStart, archiveLength), ZipArchiveMode.Read))
            {
                long needed = 0;
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    needed += entry.Length;
                }
                Directory.CreateDirectory(folder);
                long free = new DriveInfo(Path.GetPathRoot(folder)).AvailableFreeSpace;
                if (free < needed + 100L * 1024 * 1024)
                {
                    throw new InvalidOperationException("There is not enough free space on that drive: the app needs about " + (needed / (1024 * 1024) + 100)
                        + " MB and " + (free / (1024 * 1024)) + " MB are free.");
                }

                // 20-30%: an earlier copy in the folder is closed and its files removed, all but the person's data, so
                // nothing of the old version is left among the new one's files
                if (File.Exists(Path.Combine(folder, AppName + ".exe")))
                {
                    string reason = AppFolder.ReasonItIsNotAnInstall(folder);
                    if (reason != null && Directory.Exists(Path.Combine(folder, "engine")))
                    {
                        throw new InvalidOperationException(reason);
                    }
                    if (reason == null)
                    {
                        AppFolder.CloseApp(folder);
                        int failed = AppFolder.RemoveFiles(folder, true, self, delegate(int percent) { report(20 + percent / 10); });
                        if (failed > 0)
                        {
                            throw new IOException(failed + " file(s) of the copy already in that folder are in use.");
                        }
                    }
                }

                // 30-100%: the new version's files
                int done = 0;
                int lastPercent = -1;
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string name = entry.FullName.Replace('\\', '/');
                    while (name.StartsWith("./", StringComparison.Ordinal))
                    {
                        name = name.Substring(2);
                    }
                    string target = Path.GetFullPath(Path.Combine(folder, name.Replace('/', Path.DirectorySeparatorChar)));
                    if (name.Length > 0 && target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    {
                        if (name.EndsWith("/", StringComparison.Ordinal))
                        {
                            Directory.CreateDirectory(target);
                        }
                        else if (!(IsKept(name) && File.Exists(target)))
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(target));
                            entry.ExtractToFile(target, true);
                        }
                    }

                    done++;
                    int percent = 30 + (int)(done * 70L / archive.Entries.Count);
                    if (percent != lastPercent)
                    {
                        lastPercent = percent;
                        report(percent);
                    }
                }
            }
        }
    }

    private static void ReadFully(Stream stream, byte[] buffer)
    {
        int offset = 0;
        while (offset < buffer.Length)
        {
            int read = stream.Read(buffer, offset, buffer.Length - offset);
            if (read <= 0)
            {
                throw new InvalidDataException("This setup file is incomplete.");
            }
            offset += read;
        }
    }

    private static byte[] Hash(Stream stream, Action<int> report)
    {
        using (SHA256 sha = SHA256.Create())
        {
            byte[] buffer = new byte[1024 * 1024];
            long total = Math.Max(1, stream.Length);
            long read = 0;
            int lastPercent = -1;
            int count;
            while ((count = stream.Read(buffer, 0, buffer.Length)) > 0)
            {
                sha.TransformBlock(buffer, 0, count, null, 0);
                read += count;
                int percent = (int)(read * 100 / total);
                if (percent != lastPercent)
                {
                    lastPercent = percent;
                    report(percent);
                }
            }
            sha.TransformFinalBlock(buffer, 0, 0);
            return sha.Hash;
        }
    }

    private static bool SameBytes(byte[] a, byte[] b)
    {
        if (a.Length != b.Length)
        {
            return false;
        }
        for (int i = 0; i < a.Length; i++)
        {
            if (a[i] != b[i])
            {
                return false;
            }
        }
        return true;
    }

    private static bool IsKept(string name)
    {
        foreach (string kept in AppFolder.DataFolders)
        {
            if (name.StartsWith(kept + "/", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }
        return false;
    }

    private void Finished(object sender, RunWorkerCompletedEventArgs e)
    {
        this.closeButton.Enabled = true;
        if (e.Error != null)
        {
            bool inUse = (e.Error is IOException && !(e.Error is InvalidDataException)) || e.Error is UnauthorizedAccessException;
            this.status.Text = "Not installed.";
            MessageBox.Show(this,
                (inUse ? "A file could not be written. If SWU Desktop is running from that folder, close it and try again.\n\n" : "The app could not be installed.\n\n") + e.Error.Message,
                this.Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            this.folderBox.Enabled = true;
            this.browseButton.Enabled = true;
            this.desktopBox.Enabled = true;
            this.startMenuBox.Enabled = true;
            this.installButton.Enabled = true;
            return;
        }

        string problem = null;
        try
        {
            RegisterApp(this.folderBox.Text);
        }
        catch (Exception error)
        {
            problem = "it is not listed under Settings > Apps (" + error.Message + ")";
        }
        try
        {
            string exe = Path.Combine(this.folderBox.Text, AppName + ".exe");
            if (this.desktopBox.Checked)
            {
                MakeShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk"), exe);
            }
            if (this.startMenuBox.Checked)
            {
                MakeShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk"), exe);
            }
        }
        catch (Exception error)
        {
            problem = (problem == null ? "" : problem + "; ") + "a shortcut could not be made (" + error.Message + ")";
        }

        this.installed = true;
        this.progress.Value = 100;
        this.status.Text = problem == null
            ? "Installed. To remove it later: Settings > Apps > SWU Desktop > Uninstall, or Uninstall.exe in that folder."
            : "Installed, but " + problem + ". Start it with \"" + AppName + ".exe\" in that folder; remove it with Uninstall.exe there.";
        this.installButton.Text = "Start it";
        this.installButton.Enabled = true;
    }

    /// <summary>
    /// Lists the copy in `folder` under Settings > Apps for the person installing it (no administrator rights needed):
    /// its Uninstall button runs Uninstall.exe in that folder. Installing in another folder moves the entry there.
    /// </summary>
    public static void RegisterApp(string folder)
    {
        folder = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar);
        long bytes = 0;
        foreach (string file in Directory.GetFiles(folder, "*", SearchOption.AllDirectories))
        {
            bytes += new FileInfo(file).Length;
        }

        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(AppFolder.AppsKey))
        {
            string uninstaller = Path.Combine(folder, "Uninstall.exe");
            key.SetValue("DisplayName", AppName);
            key.SetValue("DisplayIcon", Path.Combine(folder, AppName + ".exe"));
            key.SetValue("DisplayVersion", BuildInfo.Version);
            key.SetValue("Publisher", "SWU Desktop (local build)");
            key.SetValue("InstallLocation", folder);
            key.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
            key.SetValue("UninstallString", "\"" + uninstaller + "\"");
            key.SetValue("QuietUninstallString", "\"" + uninstaller + "\" --quiet");
            key.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, bytes / 1024), RegistryValueKind.DWord);
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }

    private static void MakeShortcut(string shortcutPath, string exe)
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(shellType);
        object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
        Type type = shortcut.GetType();
        type.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exe });
        type.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { Path.GetDirectoryName(exe) });
        type.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Star Wars: Unlimited against local AI players" });
        type.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
    }
}

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        // without a window, for a script: SWU-Desktop-Setup.exe --install-to "C:\Some\Folder" [--register]
        // (no shortcuts are made; with --register the copy is listed under Settings > Apps, for Uninstall.exe)
        if ((args.Length == 2 || (args.Length == 3 && args[2] == "--register")) && args[0] == "--install-to")
        {
            try
            {
                SetupForm.UnpackArchive(args[1], delegate(int percent) { });
                if (args.Length == 3)
                {
                    SetupForm.RegisterApp(args[1]);
                }
                return 0;
            }
            catch (Exception)
            {
                return 1;
            }
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new SetupForm());
        return 0;
    }
}
