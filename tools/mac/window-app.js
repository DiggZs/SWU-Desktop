// The app window on a Mac: "SWU Desktop.app" in tools/app-window/runtime, made on the Mac itself from the Electron
// build the package carries (tools/app-window/electron-v<version>-darwin-<arch>.zip, Electron's own download, untouched).
// A package can be made on any computer this way: only a Mac can unpack Electron's app with its links intact and sign
// it, so tools/mac/starter.js does it here the first time and again whenever a release brings another Electron.
//
// The window gets the app's name and icon, Electron's switches that would let it run as a plain Node or take Node
// options or a debugger from outside are turned off (as in the Windows package), and its code is a two-line start file
// that runs tools/app-window/main.js, so a release that changes only main.js changes nothing here. It is then signed
// for this Mac alone ("ad-hoc", which every program on Apple silicon needs; no Apple account is involved).

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/** Changes when the way the window is made changes, so copies made the old way are made again. */
const recipe = 'window-app-1';
const appName = 'SWU Desktop';
const bundleId = 'io.github.diggzs.swu-desktop.window';

function paths(root) {
    const dir = path.join(root, 'tools', 'app-window');
    const runtime = path.join(dir, 'runtime');
    const app = path.join(runtime, `${appName}.app`);
    return {
        dir,
        runtime,
        app,
        executable: path.join(app, 'Contents', 'MacOS', 'Electron'),
        icon: path.join(dir, 'icon.icns'),
        marker: path.join(runtime, 'made-from.txt'),
    };
}

/** The Electron build the package carries, or null (the development copy has none). */
function electronArchive(dir) {
    try {
        const name = fs.readdirSync(dir).find((entry) => /^electron-v[\d.]+-darwin-(arm64|x64)\.zip$/.test(entry));
        return name ? path.join(dir, name) : null;
    } catch {
        return null;
    }
}

function run(command, args) {
    const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.status !== 0) {
        throw new Error(`${path.basename(command)} ${args[0]}: ${(result.stderr || result.stdout || result.error?.message || '').trim()}`);
    }
    return result.stdout;
}

/**
 * Turns off Electron's switches ("fuses", fixed in the program file) for running as a plain Node, NODE_OPTIONS and
 * the inspector. They are a run of bytes after a known marker: a version, their count, then one byte each ('0' off,
 * '1' on), in Electron's order. The same as tools/package/build-package.js does for Windows.
 */
function turnOffElectronFuses(file) {
    const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'ascii');
    const fuses = { runAsNode: 0, nodeOptionsEnvironmentVariable: 2, nodeCliInspectArguments: 3 };
    const program = fs.readFileSync(file);
    const at = program.indexOf(sentinel);
    if (at < 0 || program.indexOf(sentinel, at + 1) >= 0) {
        throw new Error(`could not find the switches in ${file}`);
    }
    const version = program[at + sentinel.length];
    const count = program[at + sentinel.length + 1];
    if (version !== 1 || count <= fuses.nodeCliInspectArguments) {
        throw new Error(`the switches in ${file} are of a kind this script does not know (version ${version}, ${count} switches)`);
    }
    for (const index of Object.values(fuses)) {
        const offset = at + sentinel.length + 2 + index;
        if (program[offset] === 0x31) {
            program[offset] = 0x30;
        }
    }
    fs.writeFileSync(file, program);
}

function fingerprint(archive, icon) {
    const iconHash = fs.existsSync(icon) ? crypto.createHash('sha256').update(fs.readFileSync(icon)).digest('hex').slice(0, 16) : 'no-icon';
    return `${recipe} ${path.basename(archive)} ${fs.statSync(archive).size} ${iconHash}`;
}

/** Whether the window is there and made from the Electron build and icon the copy has now. */
function isReady(root) {
    const files = paths(root);
    const archive = electronArchive(files.dir);
    if (!archive) {
        return true;
    }
    try {
        return fs.readFileSync(files.marker, 'utf8').trim() === fingerprint(archive, files.icon) && fs.existsSync(files.executable);
    } catch {
        return false;
    }
}

/** Makes the window if it is missing or out of date. Throws if it cannot be made. */
function prepare(root, log) {
    if (isReady(root)) {
        return;
    }
    const files = paths(root);
    const archive = electronArchive(files.dir);
    log(`window: making ${appName}.app from ${path.basename(archive)}`);
    const unpacked = path.join(files.runtime, 'unpacking');
    fs.rmSync(files.runtime, { recursive: true, force: true });
    fs.mkdirSync(unpacked, { recursive: true });
    // ditto keeps the links inside Electron's frameworks, which the app needs
    run('/usr/bin/ditto', ['-x', '-k', archive, unpacked]);
    fs.renameSync(path.join(unpacked, 'Electron.app'), files.app);
    fs.rmSync(unpacked, { recursive: true, force: true });

    const contents = path.join(files.app, 'Contents');
    const resources = path.join(contents, 'Resources');
    turnOffElectronFuses(path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Electron Framework'));
    fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
    const code = path.join(resources, 'app');
    fs.mkdirSync(code, { recursive: true });
    fs.writeFileSync(path.join(code, 'package.json'), JSON.stringify({ name: 'swu-desktop-window', productName: appName, version: '1.0.0', private: true, main: 'start.js' }, null, 2));
    fs.writeFileSync(path.join(code, 'start.js'), [
        '// runs the window\'s code from the app\'s folder (tools/app-window/main.js), so updates to it need no new window',
        'require(require(\'path\').resolve(__dirname, \'..\', \'..\', \'..\', \'..\', \'..\', \'main.js\'));',
        '',
    ].join('\n'));
    if (fs.existsSync(files.icon)) {
        fs.copyFileSync(files.icon, path.join(resources, 'electron.icns'));
    }
    const plist = path.join(contents, 'Info.plist');
    for (const [key, value] of [['CFBundleName', appName], ['CFBundleDisplayName', appName], ['CFBundleIdentifier', bundleId]]) {
        run('/usr/bin/plutil', ['-replace', key, '-string', value, plist]);
    }
    run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', files.app]);
    // made here from the package's own files: nothing in it came from the internet on its own
    spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', files.app], { stdio: 'ignore' });
    fs.writeFileSync(files.marker, fingerprint(archive, files.icon) + '\n');
    log(`window: ${appName}.app is ready`);
}

module.exports = { prepare, isReady, paths, electronArchive, turnOffElectronFuses };
