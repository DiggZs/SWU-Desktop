/* eslint-disable no-console */
// Packages SWU Desktop for a Mac, for Apple silicon (arm64) and Intel (x64). It runs on Windows, like
// build-package.js (on this computer, or on a GitHub Actions Windows runner: .github/workflows/mac-package.yml), and
// uploads nothing.
//
//     tools\node26\node.exe tools\package\build-mac-package.js                     (both: dist\SWU-Desktop-mac-arm64.zip and dist\SWU-Desktop-mac-x64.zip)
//     tools\node26\node.exe tools\package\build-mac-package.js --arch x64          (one of them)
//     tools\node26\node.exe tools\package\build-mac-package.js --no-personal-data  (a clean copy, to give to someone else)
//
// For a release (tools\update\release-mac.js): --from <a folder build-package.js staged> --stage-dir <folder>
// --version <v> --sequence <n> [--package <zip>] makes one Mac folder (one --arch) from that folder, and the zip only
// with --package.
//
// The app is the one build-package.js stages for Windows (the same game server, interface, launcher and data), with
// the Mac's own Node and app window in place of Windows' and no .exe files. Node and Electron are their official Mac
// builds, downloaded once (from nodejs.org, and by Electron's own downloader, each checked against its published
// SHA-256) and kept in dist\downloads and Electron's cache.
//
// What a Mac gets is "SWU Desktop.app", zipped: a starter whose Contents/Resources/payload holds the app. Opened, it puts
// the app in ~/Library/Application Support/SWU Desktop (where it can update itself, keeping decks and history there)
// and starts it from there; the first start also makes the app window from Electron's build (tools/mac/starter.js and
// tools/mac/window-app.js), because only a Mac can sign it. The starter is not signed or notarised by Apple, so the
// first time it is opened the Mac asks: System Settings > Privacy & Security > Open Anyway.

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const components = require('../update/components');
const { ZipFile } = require('./zip-file');

function argumentAfter(flag) {
    const at = process.argv.indexOf(flag);
    return at >= 0 ? process.argv[at + 1] : undefined;
}

function fail(message) {
    console.error(`\nNot packaged for the Mac: ${message}`);
    process.exit(1);
}

function megabytes(bytes) {
    return `${Math.round(bytes / (1024 * 1024))} MB`;
}

const root = path.resolve(__dirname, '..', '..');
const distDir = path.join(root, 'dist');
const downloadsDir = path.join(distDir, 'downloads');
const workDir = path.join(distDir, 'mac-build');
const architectures = argumentAfter('--arch') ? [argumentAfter('--arch')] : ['arm64', 'x64'];
if (!architectures.every((arch) => arch === 'arm64' || arch === 'x64')) {
    fail(`--arch is arm64 (Apple silicon) or x64 (Intel), not "${argumentAfter('--arch')}"`);
}
const withPersonalData = !process.argv.includes('--no-personal-data');
const fromStage = argumentAfter('--from') ? path.resolve(argumentAfter('--from')) : null;
const releaseStage = argumentAfter('--stage-dir') ? path.resolve(argumentAfter('--stage-dir')) : null;
if (releaseStage && (architectures.length !== 1 || !fromStage)) {
    fail('--stage-dir makes one Mac folder: give it one --arch and the --from folder');
}

const now = new Date();
const version = argumentAfter('--version') ?? `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`;
if (!/^\d{1,5}(\.\d{1,5}){1,3}$/.test(version)) {
    fail(`the version must be two to four numbers separated by dots, not "${version}"`);
}
const sequence = Number(argumentAfter('--sequence') ?? now.getTime());

/** The Mac's start script: runs the starter on the Node inside the app (Contents/Resources/payload). */
const startScript = [
    '#!/bin/sh',
    '# SWU Desktop: runs tools/mac/starter.js on the Node that comes with the app. It puts the app in',
    '# ~/Library/Application Support/SWU Desktop (the first time, and after a new download) and starts it from there.',
    'payload="$(cd "$(dirname "$0")/../Resources/payload" && pwd)"',
    'exec "$payload/tools/node26/node" "$payload/tools/mac/starter.js" "$@"',
    '',
].join('\n');

/** Files in the Windows folder that a Mac has no use for: Windows programs, and what the Mac's own replace. */
function isWindowsOnly(relative) {
    return ['SWU Desktop.exe', 'Uninstall.exe', components.versionFile, 'tools/node26', 'tools/app-window/runtime', 'tools/app-window/icon.ico',
        // a build tool's Windows program, which the interface does not run
        'client/node_modules/@esbuild/win32-x64'].includes(relative)
        || /^tools\/[^/]+\.(cmd|vbs)$/.test(relative)
        // npm's command shims for Windows; the app runs no package's command line
        || /(^|\/)node_modules\/\.bin$/.test(relative);
}

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** The body of `url`, trying three times (a network that drops one request should not end a build of many minutes). */
async function fetchBody(url) {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return Buffer.from(await response.arrayBuffer());
        } catch (error) {
            if (attempt === 3) {
                throw new Error(`${url}: ${error.message}`);
            }
            await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
        }
    }
}

async function download(url, target) {
    fs.writeFileSync(`${target}.partial`, await fetchBody(url));
    fs.renameSync(`${target}.partial`, target);
}

/** The Mac build of the Node this script runs on (the app's own version), checked against nodejs.org's SHA-256. */
async function macNode(arch) {
    const nodeVersion = process.versions.node;
    const name = `node-v${nodeVersion}-darwin-${arch}`;
    const archive = path.join(downloadsDir, `${name}.tar.gz`);
    fs.mkdirSync(downloadsDir, { recursive: true });
    if (!fs.existsSync(archive)) {
        console.log(`  downloading Node ${nodeVersion} for the Mac (${arch})`);
        await download(`https://nodejs.org/dist/v${nodeVersion}/${name}.tar.gz`, archive);
    }
    const sums = (await fetchBody(`https://nodejs.org/dist/v${nodeVersion}/SHASUMS256.txt`)).toString('utf8');
    const expected = new RegExp(`^([0-9a-f]{64})\\s+${name}\\.tar\\.gz$`, 'm').exec(sums)?.[1];
    if (!expected || sha256(archive) !== expected) {
        fs.rmSync(archive, { force: true });
        throw new Error(`${name}.tar.gz is not the one nodejs.org publishes (removed: run again to download it again)`);
    }
    const unpacked = path.join(downloadsDir, name);
    if (!fs.existsSync(path.join(unpacked, 'bin', 'node'))) {
        const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
        const result = spawnSync(tar, ['-x', '-z', '-f', archive, '-C', downloadsDir, `${name}/bin/node`, `${name}/LICENSE`],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        if (result.status !== 0) {
            throw new Error(`could not unpack ${name}.tar.gz: ${result.stderr}`);
        }
    }
    return { node: path.join(unpacked, 'bin', 'node'), license: path.join(unpacked, 'LICENSE'), version: nodeVersion };
}

/** Electron's own Mac build of the app window's Electron, as Electron's downloader keeps it (checked by its SHA-256). */
async function macElectron(arch) {
    const electronDir = path.join(root, 'tools', 'app-window', 'node_modules', 'electron');
    if (!fs.existsSync(path.join(electronDir, 'checksums.json'))) {
        throw new Error('the app window (Electron) is not installed in tools\\app-window. Run there: npm install');
    }
    const { version: electronVersion } = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8'));
    const downloader = path.join(root, 'tools', 'app-window', 'node_modules', '@electron', 'get', 'dist', 'index.js');
    const { downloadArtifact } = await import(require('url').pathToFileURL(downloader).href);
    const zip = await downloadArtifact({
        version: electronVersion, platform: 'darwin', arch, artifactName: 'electron',
        checksums: JSON.parse(fs.readFileSync(path.join(electronDir, 'checksums.json'), 'utf8')),
    });
    return { zip, name: `electron-v${electronVersion}-darwin-${arch}.zip`, version: electronVersion };
}

/** A Mac icon (.icns) from the app's Windows icon, whose images are PNGs (16, 32, 48 and 256 pixels). */
function icnsFromIco(icoFile) {
    const ico = fs.readFileSync(icoFile);
    const pngs = {};
    for (let i = 0; i < ico.readUInt16LE(4); i++) {
        const entry = 6 + 16 * i;
        const width = ico[entry] || 256;
        const data = ico.subarray(ico.readUInt32LE(entry + 12), ico.readUInt32LE(entry + 12) + ico.readUInt32LE(entry + 8));
        if (data.subarray(1, 4).toString('latin1') === 'PNG') {
            pngs[width] = data;
        }
    }
    if (!pngs[256]) {
        throw new Error(`${path.relative(root, icoFile)} has no 256-pixel PNG image`);
    }
    // the icon types that take a PNG: 16, 32, 16@2x, 256 and 128@2x
    const parts = [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic08', 256], ['ic13', 256]]
        .filter(([, size]) => pngs[size])
        .map(([type, size]) => {
            const header = Buffer.alloc(8);
            header.write(type, 0, 'latin1');
            header.writeUInt32BE(8 + pngs[size].length, 4);
            return Buffer.concat([header, pngs[size]]);
        });
    const header = Buffer.alloc(8);
    header.write('icns', 0, 'latin1');
    header.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0), 4);
    return Buffer.concat([header, ...parts]);
}

function escapeXml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The starter app's Info.plist: no Dock icon of its own (the window has one), macOS 13.5 or later (Node's minimum). */
function infoPlist() {
    const entries = {
        CFBundleDevelopmentRegion: 'en',
        CFBundleDisplayName: 'SWU Desktop',
        CFBundleExecutable: 'SWU Desktop',
        CFBundleIconFile: 'icon.icns',
        CFBundleIdentifier: 'io.github.diggzs.swu-desktop',
        CFBundleInfoDictionaryVersion: '6.0',
        CFBundleName: 'SWU Desktop',
        CFBundlePackageType: 'APPL',
        CFBundleShortVersionString: version.split('.').slice(0, 3).join('.'),
        CFBundleVersion: version,
        LSApplicationCategoryType: 'public.app-category.card-games',
        LSMinimumSystemVersion: '13.5',
        LSUIElement: true,
        NSHighResolutionCapable: true,
    };
    const value = (item) => {
        if (item === true) {
            return '<true/>';
        }
        return `<string>${escapeXml(item)}</string>`;
    };
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        ...Object.entries(entries).map(([key, item]) => `\t<key>${key}</key>\n\t${value(item)}`),
        '</dict>',
        '</plist>',
        '',
    ].join('\n');
}

/** The permissions a file of the app gets on the Mac: Node runs, everything else is read. */
function modeOf(relative) {
    return relative === 'tools/node26/node' ? 0o755 : 0o644;
}

function walk(dir, relative, visit) {
    for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
        const next = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            visit(next, true);
            walk(dir, next, visit);
        } else if (entry.isFile()) {
            visit(next, false);
        } else {
            throw new Error(`${next} is neither a file nor a folder`);
        }
    }
}

/** The Windows folder build-package.js stages, without personal data unless this package has it. */
function stageWindowsFolder() {
    if (fromStage) {
        return fromStage;
    }
    const stage = path.join(workDir, 'windows', 'SWU Desktop');
    console.log('The app as build-package.js stages it:');
    const staged = spawnSync(process.execPath, [path.join(__dirname, 'build-package.js'), '--folder-only', '--stage-dir', stage,
        '--version', version, '--sequence', String(sequence), ...(withPersonalData ? [] : ['--no-personal-data'])], { stdio: 'inherit', windowsHide: true });
    if (staged.status !== 0) {
        fail('build-package.js could not stage the app (see above)');
    }
    return stage;
}

/** The Mac's folder of the app for `arch`, from the Windows folder `windowsStage`. */
async function stageMacFolder(windowsStage, arch, stage) {
    console.log(`\nThe app for the Mac (${arch === 'arm64' ? 'Apple silicon' : 'Intel'}) in ${stage}`);
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    fs.cpSync(windowsStage, stage, {
        recursive: true,
        filter: (source) => !isWindowsOnly(path.relative(windowsStage, source).split(path.sep).join('/')),
    });

    const node = await macNode(arch);
    console.log(`  Node ${node.version}`);
    const nodeDir = path.join(stage, 'tools', 'node26');
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.copyFileSync(node.node, path.join(nodeDir, 'node'));
    fs.copyFileSync(node.license, path.join(nodeDir, 'LICENSE'));

    const electron = await macElectron(arch);
    console.log(`  the app window: Electron ${electron.version} (made into SWU Desktop.app on the Mac at its first start)`);
    const windowDir = path.join(stage, 'tools', 'app-window');
    fs.mkdirSync(windowDir, { recursive: true });
    fs.copyFileSync(electron.zip, path.join(windowDir, electron.name));
    fs.copyFileSync(path.join(root, 'tools', 'app-window', 'main.js'), path.join(windowDir, 'main.js'));
    const windowPackage = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'app-window', 'package.json'), 'utf8'));
    delete windowPackage.dependencies;
    delete windowPackage.devDependencies;
    delete windowPackage.scripts;
    fs.writeFileSync(path.join(windowDir, 'package.json'), JSON.stringify(windowPackage, null, 2));
    fs.writeFileSync(path.join(windowDir, 'icon.icns'), icnsFromIco(path.join(root, 'tools', 'app-window', 'icon.ico')));
    for (const required of ['tools/mac/starter.js', 'tools/mac/window-app.js', 'tools/launcher.js']) {
        if (!fs.existsSync(path.join(stage, required))) {
            throw new Error(`${required} is missing from the staged app`);
        }
    }

    // which release this is, for which Mac, and what each of its updatable parts holds (tools\update\components.js)
    const content = { app: components.appName, format: 1, version, sequence, platform: `mac-${arch}`, components: components.describe(stage) };
    fs.writeFileSync(path.join(stage, components.versionFile), JSON.stringify(content, null, 2));
    return stage;
}

/** "SWU Desktop.app" with the folder `stage` inside it, zipped into `zipFile`. */
function zipApp(stage, arch, zipFile) {
    console.log(`  compressing into ${path.basename(zipFile)} (a few minutes)`);
    fs.mkdirSync(path.dirname(zipFile), { recursive: true });
    fs.rmSync(zipFile, { force: true });
    const zip = new ZipFile(`${zipFile}.partial`);
    const app = 'SWU Desktop.app';
    for (const folder of [app, `${app}/Contents`, `${app}/Contents/MacOS`, `${app}/Contents/Resources`, `${app}/Contents/Resources/payload`]) {
        zip.addFolder(folder);
    }
    zip.add(`${app}/Contents/Info.plist`, Buffer.from(infoPlist(), 'utf8'), 0o644);
    zip.add(`${app}/Contents/PkgInfo`, Buffer.from('APPL????', 'latin1'), 0o644);
    zip.add(`${app}/Contents/MacOS/SWU Desktop`, Buffer.from(startScript, 'utf8'), 0o755);
    zip.addFile(`${app}/Contents/Resources/icon.icns`, path.join(stage, 'tools', 'app-window', 'icon.icns'));
    let files = 0;
    walk(stage, '', (relative, isFolder) => {
        const name = `${app}/Contents/Resources/payload/${relative}`;
        if (isFolder) {
            zip.addFolder(name);
        } else {
            zip.addFile(name, path.join(stage, ...relative.split('/')), modeOf(relative));
            files++;
        }
    });
    zip.close();
    fs.renameSync(`${zipFile}.partial`, zipFile);
    console.log(`  ${path.basename(zipFile)}: ${files} files, ${megabytes(fs.statSync(zipFile).size)}`);
}

async function main() {
    const windowsStage = stageWindowsFolder();
    const made = [];
    for (const arch of architectures) {
        const stage = releaseStage ?? path.join(workDir, `mac-${arch}`, 'SWU Desktop');
        await stageMacFolder(windowsStage, arch, stage);
        const zipFile = releaseStage ? argumentAfter('--package') : path.join(distDir, `SWU-Desktop-mac-${arch}.zip`);
        if (zipFile) {
            zipApp(stage, arch, path.resolve(zipFile));
            made.push(path.resolve(zipFile));
        }
        if (!releaseStage) {
            fs.rmSync(path.dirname(stage), { recursive: true, force: true });
        }
    }
    if (!fromStage) {
        fs.rmSync(workDir, { recursive: true, force: true });
    }
    if (made.length > 0) {
        console.log(`\nDone.\n${made.map((file) => `  ${file}`).join('\n')}`);
        console.log('On the Mac: unzip it, move SWU Desktop to Applications and open it. The first time, the Mac asks first:\n'
            + 'System Settings > Privacy & Security > Open Anyway. The first start then takes about half a minute.');
        if (withPersonalData && !fromStage) {
            console.log('Both hold your decks, game history and simulation reports. For a copy without them: --no-personal-data');
        }
    }
}

main().catch((error) => fail(error.stack ?? String(error)));
