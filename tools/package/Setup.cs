// "SWU-Desktop-Setup.exe": installs SWU Desktop on a Windows computer. It unpacks the app's files into the folder
// chosen, makes the shortcuts, lists the app under Settings > Apps (for the person installing it, so its Uninstall
// button runs Uninstall.exe in that folder) and offers to start the app. Nothing is written outside that folder, the
// shortcuts and that entry. Built with the C# compiler that is part of Windows, so it is written for that compiler
// (C# 5).
//
// The same program comes in two kinds, told apart by what tools\package\build-package.js or tools\update\release.js
// added to its end:
//
//   - the full setup (from build-package.js, and "SWU-Desktop-Setup-Offline.exe" on GitHub) carries the app's files:
//     <zip archive> <32 bytes: SHA-256 of the archive> <8 bytes: length of the archive> <8 bytes: "SWUDPKG2">.
//     The archive is checked against that hash before anything is changed on the computer.
//
//   - the small setup (the "SWU-Desktop-Setup.exe" of a release on GitHub) carries the list of that release's parts:
//     <list, UTF-8> <8 bytes: length of the list> <8 bytes: "SWUDWEB1">. It downloads each part from GitHub and
//     checks it against the size and SHA-256 the list gives, so it installs exactly the release it was made with, and
//     only then changes anything in the folder. The list is plain lines:
//         version <version>
//         part <name> <bytes> <sha256 in hex> <https address>      (one per part)
//         version.json
//         <the text of the installed copy's version.json, to the end>
//     A small file opens at once: Windows checks a downloaded program before it starts it, which for the full setup
//     (hundreds of MB, thousands of files inside) took close to a minute with nothing on the screen.
//
// Installing over an earlier copy closes it if it is running and replaces its files, keeping the person's decks,
// settings, game history and simulation reports (see AppFolder.cs).

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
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

/// <summary>A part of a release that the small setup downloads.</summary>
internal sealed class ReleasePart
{
    public string Name;
    public long Size;
    public string Sha256;
    public string Url;
}

/// <summary>The app could not be downloaded (as opposed to a file in the folder that could not be written).</summary>
internal sealed class DownloadException : Exception
{
    public DownloadException(string message) : base(message) { }
}

/// <summary>What this setup installs: the archive at its end (a full setup), or the release its list names (a small one).</summary>
internal sealed class Payload
{
    public const string FullMarker = "SWUDPKG2";
    public const string WebMarker = "SWUDWEB1";

    public bool Downloads;

    // a full setup
    public long ArchiveStart;
    public long ArchiveLength;
    public byte[] ArchiveHash;

    // a small setup
    public string Version;
    public List<ReleasePart> Parts = new List<ReleasePart>();
    public string VersionFile;

    public long DownloadSize
    {
        get
        {
            long total = 0;
            foreach (ReleasePart part in this.Parts)
            {
                total += part.Size;
            }
            return total;
        }
    }

    public static Payload Read(string setupFile)
    {
        using (FileStream setup = new FileStream(setupFile, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            if (setup.Length < 16)
            {
                throw new InvalidDataException("This setup file is incomplete.");
            }
            byte[] end = new byte[16];
            setup.Position = setup.Length - 16;
            ReadFully(setup, end);
            string marker = Encoding.ASCII.GetString(end, 8, 8);
            long length = BitConverter.ToInt64(end, 0);
            Payload payload = new Payload();

            if (marker == FullMarker)
            {
                long tailLength = 32 + 8 + 8;
                if (length <= 0 || length > setup.Length - tailLength)
                {
                    throw new InvalidDataException("This setup file is incomplete.");
                }
                payload.ArchiveLength = length;
                payload.ArchiveStart = setup.Length - tailLength - length;
                payload.ArchiveHash = new byte[32];
                setup.Position = setup.Length - tailLength;
                ReadFully(setup, payload.ArchiveHash);
                return payload;
            }

            if (marker == WebMarker)
            {
                if (length <= 0 || length > 1024 * 1024 || length > setup.Length - 16)
                {
                    throw new InvalidDataException("This setup file is incomplete.");
                }
                byte[] list = new byte[length];
                setup.Position = setup.Length - 16 - length;
                ReadFully(setup, list);
                payload.Downloads = true;
                payload.ParseList(Encoding.UTF8.GetString(list));
                return payload;
            }

            throw new InvalidDataException("This setup file holds no app files: it is incomplete, or was not built by build-package.js or release.js.");
        }
    }

    private void ParseList(string text)
    {
        Regex partLine = new Regex(@"^part ([A-Za-z0-9_-]+) (\d+) ([0-9a-f]{64}) (https://\S+)$");
        string[] lines = text.Replace("\r\n", "\n").Split('\n');
        for (int i = 0; i < lines.Length; i++)
        {
            string line = lines[i];
            if (line.StartsWith("version ", StringComparison.Ordinal))
            {
                this.Version = line.Substring(8);
                continue;
            }
            if (line == "version.json")
            {
                this.VersionFile = string.Join("\n", lines, i + 1, lines.Length - i - 1);
                break;
            }
            Match match = partLine.Match(line);
            if (!match.Success)
            {
                throw new InvalidDataException("This setup file's list of the app's parts is damaged.");
            }
            ReleasePart part = new ReleasePart();
            part.Name = match.Groups[1].Value;
            part.Size = long.Parse(match.Groups[2].Value);
            part.Sha256 = match.Groups[3].Value;
            part.Url = match.Groups[4].Value;
            this.Parts.Add(part);
        }
        if (this.Version == null || this.VersionFile == null || this.Parts.Count == 0)
        {
            throw new InvalidDataException("This setup file's list of the app's parts is incomplete.");
        }
    }

    public static void ReadFully(Stream stream, byte[] buffer)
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
}

internal sealed class SetupForm : Form
{
    private const string AppName = AppFolder.AppName;
    private const string DownloadFolder = ".setup-download";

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

        Payload payload = null;
        try
        {
            payload = Payload.Read(Assembly.GetExecutingAssembly().Location);
        }
        catch (Exception)
        {
            // said when Install is pressed
        }

        Label intro = new Label();
        intro.Text = payload != null && payload.Downloads
            ? "This installs SWU Desktop " + payload.Version + ": Star Wars: Unlimited on this computer, against local AI players.\n"
                + "It downloads the app from GitHub (" + (payload.DownloadSize / (1024 * 1024)) + " MB) and needs about 1 GB of disk space.\n"
                + "It runs in a window of its own (no web browser is used)."
            : "This installs SWU Desktop: Star Wars: Unlimited on this computer, against local AI players.\n"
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
            this.status.Text = e.UserState as string ?? "Installing... " + e.ProgressPercentage + "%";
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
        Install((string)e.Argument, delegate(int percent, string text) { this.worker.ReportProgress(percent, text); });
    }

    /// <summary>
    /// Installs the app in `folder`, telling `report` each percent done and what is happening (null: "Installing...").
    /// A full setup checks the archive at its end; a small one downloads its release's parts and checks each. Only then
    /// is an earlier copy there closed and cleared out (keeping the person's data), and the new files unpacked.
    /// </summary>
    public static void Install(string folder, Action<int, string> report)
    {
        folder = Path.GetFullPath(folder);
        string self = Assembly.GetExecutingAssembly().Location;
        Payload payload = Payload.Read(self);

        // a folder that holds something else than an installed copy is left alone
        bool replaces = false;
        if (File.Exists(Path.Combine(folder, AppName + ".exe")))
        {
            string reason = AppFolder.ReasonItIsNotAnInstall(folder);
            if (reason != null && Directory.Exists(Path.Combine(folder, "engine")))
            {
                throw new InvalidOperationException(reason);
            }
            replaces = reason == null;
        }

        if (!payload.Downloads)
        {
            using (FileStream setup = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                // 0-20%: the archive is exactly what was built (a file damaged in copying is caught before anything changes)
                if (!SameBytes(Hash(new WindowStream(setup, payload.ArchiveStart, payload.ArchiveLength), delegate(int percent) { report(percent / 5, null); }), payload.ArchiveHash))
                {
                    throw new InvalidDataException("This setup file is damaged (its contents do not match what was built). Copy it again and run the new copy.");
                }
                using (ZipArchive archive = new ZipArchive(new WindowStream(setup, payload.ArchiveStart, payload.ArchiveLength), ZipArchiveMode.Read))
                {
                    List<ZipArchive> archives = new List<ZipArchive>();
                    archives.Add(archive);
                    // 20-30%: an earlier copy goes; 30-100%: the new files
                    PutInPlace(folder, archives, replaces, self, 20, report);
                }
            }
            return;
        }

        // 0-70%: the release's parts, downloaded into the folder (next to an earlier copy, which still works if this fails)
        string downloadDir = Path.Combine(folder, DownloadFolder);
        List<ZipArchive> opened = new List<ZipArchive>();
        try
        {
            Directory.CreateDirectory(downloadDir);
            long free = new DriveInfo(Path.GetPathRoot(folder)).AvailableFreeSpace;
            long total = payload.DownloadSize;
            if (free < total * 4 + 100L * 1024 * 1024)
            {
                throw new InvalidOperationException("There is not enough free space on that drive: the app needs about " + (total * 4 / (1024 * 1024) + 100)
                    + " MB while it installs, and " + (free / (1024 * 1024)) + " MB are free.");
            }
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            long before = 0;
            foreach (ReleasePart part in payload.Parts)
            {
                string file = Path.Combine(downloadDir, part.Name + ".zip");
                long start = before;
                Download(part, file, delegate(long received)
                {
                    long got = start + received;
                    report((int)(got * 70 / Math.Max(1, total)), "Downloading the app: " + (got / (1024 * 1024)) + " of " + (total / (1024 * 1024)) + " MB");
                });
                before += part.Size;
            }

            // 70-75%: an earlier copy goes; 75-100%: the new files
            foreach (ReleasePart part in payload.Parts)
            {
                opened.Add(ZipFile.OpenRead(Path.Combine(downloadDir, part.Name + ".zip")));
            }
            PutInPlace(folder, opened, replaces, downloadDir, 70, report);
            File.WriteAllText(Path.Combine(folder, "version.json"), payload.VersionFile, new UTF8Encoding(false));
        }
        finally
        {
            foreach (ZipArchive archive in opened)
            {
                archive.Dispose();
            }
            try
            {
                Directory.Delete(downloadDir, true);
            }
            catch (Exception)
            {
                // left for the next install over this copy, which clears the folder
            }
        }
    }

    /// <summary>
    /// Closes and clears out the copy in `folder` if `replaces` (all but the person's data and `keep`), then unpacks
    /// `archives` there; progress runs from `from` percent: a tenth of what is left for clearing, the rest unpacking.
    /// </summary>
    private static void PutInPlace(string folder, List<ZipArchive> archives, bool replaces, string keep, int from, Action<int, string> report)
    {
        string prefix = folder.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        int span = 100 - from;
        int clearing = span / 10;

        long needed = 0;
        int count = 0;
        foreach (ZipArchive archive in archives)
        {
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                needed += entry.Length;
                count++;
            }
        }
        Directory.CreateDirectory(folder);
        long free = new DriveInfo(Path.GetPathRoot(folder)).AvailableFreeSpace;
        if (free < needed + 100L * 1024 * 1024)
        {
            throw new InvalidOperationException("There is not enough free space on that drive: the app needs about " + (needed / (1024 * 1024) + 100)
                + " MB and " + (free / (1024 * 1024)) + " MB are free.");
        }

        // an earlier copy in the folder is closed and its files removed, all but the person's data, so nothing of the
        // old version is left among the new one's files
        if (replaces)
        {
            AppFolder.CloseApp(folder);
            int failed = AppFolder.RemoveFiles(folder, true, keep, delegate(int percent) { report(from + percent * clearing / 100, null); });
            if (failed > 0)
            {
                throw new IOException(failed + " file(s) of the copy already in that folder are in use.");
            }
        }

        // the new version's files
        int done = 0;
        int lastPercent = -1;
        foreach (ZipArchive archive in archives)
        {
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
                int percent = from + clearing + (int)(done * (long)(span - clearing) / Math.Max(1, count));
                if (percent != lastPercent)
                {
                    lastPercent = percent;
                    report(percent, null);
                }
            }
        }
    }

    /// <summary>
    /// Downloads `part` into `file`, telling `received` how many of its bytes have arrived, and checks it is exactly the
    /// part the release names (its size and SHA-256). Tries three times before it gives up.
    /// </summary>
    private static void Download(ReleasePart part, string file, Action<long> received)
    {
        for (int attempt = 1; ; attempt++)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(part.Url);
                request.UserAgent = "SWU-Desktop-Setup";
                request.Timeout = 30000;
                request.ReadWriteTimeout = 60000;
                request.AllowAutoRedirect = true;
                using (WebResponse response = request.GetResponse())
                using (Stream body = response.GetResponseStream())
                using (FileStream output = new FileStream(file, FileMode.Create, FileAccess.Write, FileShare.None))
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] buffer = new byte[1024 * 1024];
                    long got = 0;
                    int read;
                    while ((read = body.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        got += read;
                        if (got > part.Size)
                        {
                            break;
                        }
                        output.Write(buffer, 0, read);
                        sha.TransformBlock(buffer, 0, read, null, 0);
                        received(got);
                    }
                    sha.TransformFinalBlock(buffer, 0, 0);
                    if (got != part.Size || Hex(sha.Hash) != part.Sha256)
                    {
                        throw new DownloadException("the " + part.Name + " part that arrived is not the one this release names");
                    }
                }
                return;
            }
            catch (Exception error)
            {
                received(0);
                if (attempt == 3)
                {
                    throw new DownloadException("The app could not be downloaded from GitHub (" + error.Message + ").\n\n"
                        + "Check the internet connection and try again. To install without downloading, use SWU-Desktop-Setup-Offline.exe from the same release page.");
                }
                Thread.Sleep(2000 * attempt);
            }
        }
    }

    private static string Hex(byte[] bytes)
    {
        StringBuilder text = new StringBuilder(bytes.Length * 2);
        foreach (byte b in bytes)
        {
            text.Append(b.ToString("x2"));
        }
        return text.ToString();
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
            if (e.Error is DownloadException)
            {
                this.status.Text = "Not installed: the app could not be downloaded.";
                MessageBox.Show(this, e.Error.Message, this.Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                this.folderBox.Enabled = true;
                this.browseButton.Enabled = true;
                this.desktopBox.Enabled = true;
                this.startMenuBox.Enabled = true;
                this.installButton.Enabled = true;
                return;
            }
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
        string exe = Path.Combine(this.folderBox.Text, AppName + ".exe");
        string desktopShortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk");
        string startMenuShortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk");
        try
        {
            if (this.desktopBox.Checked)
            {
                MakeShortcut(desktopShortcut, exe);
            }
            if (this.startMenuBox.Checked)
            {
                MakeShortcut(startMenuShortcut, exe);
            }
        }
        catch (Exception error)
        {
            problem = (problem == null ? "" : problem + "; ") + "a shortcut could not be made (" + error.Message + ")";
        }
        AppFolder.RefreshIcons(exe, desktopShortcut, startMenuShortcut);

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
                SetupForm.Install(args[1], delegate(int percent, string text) { });
                if (args.Length == 3)
                {
                    SetupForm.RegisterApp(args[1]);
                    AppFolder.RefreshIcons(Path.Combine(Path.GetFullPath(args[1]), AppFolder.AppName + ".exe"));
                }
                return 0;
            }
            catch (Exception error)
            {
                // seen only when the caller collects it (this program has no console of its own)
                Console.Error.WriteLine(error.Message);
                return 1;
            }
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new SetupForm());
        return 0;
    }
}
