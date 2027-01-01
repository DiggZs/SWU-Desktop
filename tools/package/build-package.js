/* eslint-disable no-console */
// Packages SWU Desktop for another Windows computer. Everything stays on this computer: nothing is uploaded.
//
//     tools\node26\node.exe tools\package\build-package.js                     (the app with your decks and history)
//     tools\node26\node.exe tools\package\build-package.js --no-personal-data  (a clean copy, to give to someone else)
//     tools\node26\node.exe tools\package\build-package.js --folder-only       (no setup file, only the folder)
//
// It makes, in dist\:
//   - "SWU Desktop\": the whole app as one folder that runs from wherever it is put ("SWU Desktop.exe" starts it);
//   - "SWU-Desktop-Setup.exe": that folder as a single file, which installs it on the other computer and makes the
//     shortcuts.
// The other computer needs nothing installed besides Windows 10 or 11: Node, the app window (Electron), the game
// server and the interface travel in the package. The card data and card images never do: the app downloads the card
// data from FFG when it first starts (tools\card-data.js) and loads the images from Karabast's image store.
//
// The .exe files are compiled here from Launcher.cs, Uninstall.cs and Setup.cs (with AppFolder.cs) by the C# compiler
// that is part of Windows (.NET Framework 4), so no tool has to be downloaded. Each carries app.manifest (runs without
// administrator rights, high-DPI aware) and its name, version and description, shown in its Properties. They are not
// code-signed.
//
// Only what the app runs is packaged: the game server's built code and the packages it needs at run time (not its
// TypeScript source, tests, source maps or build tools, but for what Karabast's card script runs from: the card data
// is downloaded with it), Node without npm, and the app window as a program of its own
// (tools\app-window\runtime\SWU Desktop Window.exe, Electron with the window's code built in, English only, with the
// switches that would let it run as a plain Node turned off).

const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const components = require('../update/components');

function argumentAfter(flag) {
    const at = process.argv.indexOf(flag);
    return at >= 0 ? process.argv[at + 1] : undefined;
}

const root = path.resolve(__dirname, '..', '..');
const distDir = path.join(root, 'dist');
// --stage-dir: where the folder is made instead of dist\SWU Desktop (the release command, tools\update\release.js,
// uses its own, so a release and a package can be made side by side)
const stageDir = path.resolve(argumentAfter('--stage-dir') ?? path.join(distDir, 'SWU Desktop'));
const workDir = path.dirname(stageDir);
// --setup <file>: with --stage-dir, also make the setup file, there (a release published for others carries one)
const setupFile = path.resolve(argumentAfter('--setup') ?? path.join(distDir, 'SWU-Desktop-Setup.exe'));
// --setup-stub <file>: also make the setup program without the app's files, there (the release command makes the small
// setup of a release from it: tools\update\web-setup.js); with --stage-dir and no --setup, nothing is compressed
const setupStub = argumentAfter('--setup-stub') ? path.resolve(argumentAfter('--setup-stub')) : null;
const clientBuild = path.join(root, 'client', '.next-prod');
const withPersonalData = !process.argv.includes('--no-personal-data');
const folderOnly = process.argv.includes('--folder-only') || (argumentAfter('--stage-dir') !== undefined && argumentAfter('--setup') === undefined);

// the version shown under Settings > Apps and in each .exe's Properties: the day the package was built, or the one a
// release gives (--version, up to four numbers)
const now = new Date();
const version = argumentAfter('--version') ?? `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`;
if (!/^\d{1,5}(\.\d{1,5}){1,3}$/.test(version)) {
    console.error(`\nNot packaged: the version must be two to four numbers separated by dots, not "${version}"`);
    process.exit(1);
}
const assemblyVersion = [...version.split('.'), '0', '0'].slice(0, 4).join('.');
// a release's place in the order of releases: an installed copy takes only a release later than its own
const sequence = Number(argumentAfter('--sequence') ?? now.getTime());

/** The longest path inside the package the setup can still unpack into the longest install folder it accepts. */
const longestPathAllowed = 165;

function fail(message) {
    console.error(`\nNot packaged: ${message}`);
    process.exit(1);
}

function megabytes(bytes) {
    return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** Copies a folder with robocopy (which copes with long paths and many small files). Missing folders are skipped. */
function copyFolder(from, to, { excludeFolders = [], excludeFiles = [] } = {}) {
    if (!fs.existsSync(from)) {
        return;
    }
    const args = [from, to, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1', '/MT:4'];
    if (excludeFolders.length > 0) {
        args.push('/XD', ...excludeFolders);
    }
    if (excludeFiles.length > 0) {
        args.push('/XF', ...excludeFiles);
    }
    const result = spawnSync('robocopy', args, { stdio: 'ignore', windowsHide: true });

    // robocopy: 0-7 are kinds of success, 8 and above mean something was not copied
    if (result.status == null || result.status >= 8) {
        fail(`could not copy ${from} (robocopy code ${result.status})`);
    }
}

/**
 * Copies the packages `names` (as `sourceRoot` resolves them) and every package they need into the same places under
 * `stagedRoot`, where they are not there already.
 */
function keepPackages(names, sourceRoot, stagedRoot) {
    const pending = names.map((name) => ({ name, from: sourceRoot }));
    const seen = new Set();
    while (pending.length > 0) {
        const { name, from } = pending.pop();
        let found = null;
        for (let dir = from; ; dir = path.dirname(dir)) {
            const candidate = path.join(dir, 'node_modules', name);
            if (fs.existsSync(path.join(candidate, 'package.json'))) {
                found = candidate;
                break;
            }
            if (path.relative(sourceRoot, dir) === '' || path.dirname(dir) === dir) {
                break;
            }
        }
        if (!found) {
            fail(`the package ${name} is missing from ${path.relative(root, sourceRoot)}\\node_modules: run npm ci there`);
        }
        if (seen.has(found)) {
            continue;
        }
        seen.add(found);
        const staged = path.join(stagedRoot, path.relative(sourceRoot, found));
        if (!fs.existsSync(staged)) {
            copyFolder(found, staged);
        }
        const manifest = JSON.parse(fs.readFileSync(path.join(found, 'package.json'), 'utf8'));
        for (const dependency of Object.keys(manifest.dependencies ?? {})) {
            pending.push({ name: dependency, from: found });
        }
    }
}

function copyFile(from, to) {
    if (fs.existsSync(from)) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
    }
}

/**
 * The TypeScript files Karabast's card script runs from: every one in `engineDir`\scripts\cardData, each file of
 * card-data\ and of the game server's source they import, with what that imports, and the mocks. Imports of types alone are left out: nothing of them
 * is left when the script runs.
 */
function cardScriptSources(engineDir) {
    const folder = path.join(engineDir, 'scripts', 'cardData');
    const pending = fs.readdirSync(folder, { recursive: true }).map((entry) => path.join(folder, entry)).filter((file) => file.endsWith('.ts'));
    const sources = new Set();
    while (pending.length > 0) {
        const file = pending.pop();
        if (sources.has(file)) {
            continue;
        }
        sources.add(file);
        for (const [, imported] of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"](\.[^'"]+)['"]/gm)) {
            const target = path.resolve(path.dirname(file), imported);
            // an imported .js file (cardDataHash.js) is in the package already
            const source = [`${target}.ts`, path.join(target, 'index.ts')].find((candidate) => fs.existsSync(candidate));
            if (source) {
                pending.push(source);
            }
        }
    }
    // what the script reads without importing it: the mocks of cards FFG has not published yet. card-data\official
    // (FFG's records, if this folder has downloaded them for the tests) is never among them.
    const mocks = path.join(engineDir, 'card-data', 'mocks');
    for (const entry of fs.readdirSync(mocks, { recursive: true })) {
        if (entry.endsWith('.ts')) {
            sources.add(path.join(mocks, entry));
        }
    }
    return [...sources];
}

function findCompiler() {
    const windows = process.env.WINDIR ?? 'C:\\Windows';
    const candidates = [
        path.join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
        path.join(windows, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
    ];
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? fail('the C# compiler of .NET Framework 4 (csc.exe) is not on this computer');
}

/** Compiles a Windows program from C# `sources`, with app.manifest and its name and description in its Properties. */
function compile(compiler, sources, output, references, icon, title, description) {
    const buildInfo = path.join(workDir, `BuildInfo-${path.basename(output, '.exe').replace(/\W/g, '')}.cs`);
    fs.writeFileSync(buildInfo, [
        '// written by build-package.js',
        'using System.Reflection;',
        `[assembly: AssemblyTitle("${title}")]`,
        `[assembly: AssemblyDescription("${description}")]`,
        '[assembly: AssemblyProduct("SWU Desktop")]',
        '[assembly: AssemblyCompany("SWU Desktop (local build)")]',
        `[assembly: AssemblyVersion("${assemblyVersion}")]`,
        `[assembly: AssemblyFileVersion("${assemblyVersion}")]`,
        `[assembly: AssemblyInformationalVersion("${version}")]`,
        'internal static class BuildInfo',
        '{',
        `    public const string Version = "${version}";`,
        '}',
        '',
    ].join('\r\n'));
    const sourceList = [...(Array.isArray(sources) ? sources : [sources]), buildInfo];
    const args = ['/nologo', '/target:winexe', '/optimize+', '/platform:anycpu', `/out:${output}`, `/win32manifest:${path.join(__dirname, 'app.manifest')}`,
        ...references.map((reference) => `/r:${reference}`)];
    if (icon && fs.existsSync(icon)) {
        args.push(`/win32icon:${icon}`);
    }
    args.push(...sourceList);
    try {
        execFileSync(compiler, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
        fail(`${sourceList.map((source) => path.basename(source)).join(', ')} did not compile:\n${error.stdout ?? ''}${error.stderr ?? ''}`);
    } finally {
        fs.rmSync(buildInfo, { force: true });
    }
}

/**
 * Turns off Electron's switches ("fuses", fixed in the program file) that would let SWU Desktop Window.exe be run as a
 * plain Node or be given Node options or a debugger from outside. The fuses are a run of bytes after a known marker:
 * a version, their count, then one byte each ('0' off, '1' on, 'r' removed), in Electron's order.
 */
function turnOffElectronFuses(exe) {
    const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'ascii');
    const fuses = { runAsNode: 0, nodeOptionsEnvironmentVariable: 2, nodeCliInspectArguments: 3 };
    const program = fs.readFileSync(exe);
    const at = program.indexOf(sentinel);
    if (at < 0 || program.indexOf(sentinel, at + 1) >= 0) {
        fail(`could not find the switches in ${exe}`);
    }
    const version = program[at + sentinel.length];
    const count = program[at + sentinel.length + 1];
    if (version !== 1 || count <= fuses.nodeCliInspectArguments) {
        fail(`the switches in ${exe} are of a kind this script does not know (version ${version}, ${count} switches)`);
    }
    for (const index of Object.values(fuses)) {
        const offset = at + sentinel.length + 2 + index;
        if (program[offset] === 0x31) {
            program[offset] = 0x30;
        }
    }
    fs.writeFileSync(exe, program);
}

function walk(dir, relative, visit) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const next = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            walk(path.join(dir, entry.name), next, visit);
        } else {
            visit(next, path.join(dir, entry.name));
        }
    }
}

// ---------------------------------------------------------------- what must be there first
if (!fs.existsSync(path.join(clientBuild, 'standalone', 'server.js'))) {
    fail('the interface has not been built for everyday use yet. Run tools\\build-client.cmd first.');
}
// the game server's address is built into the interface: it must be the app's own (tools\app-ports.js), not the
// development one an ordinary next build takes from the .env files
{
    const { gameServerUrl } = require(path.join(root, 'tools', 'app-ports.js'));
    const chunks = path.join(clientBuild, 'static', 'chunks');
    const holdsIt = (dir) => fs.readdirSync(dir, { withFileTypes: true }).some((entry) => (entry.isDirectory()
        ? holdsIt(path.join(dir, entry.name))
        : entry.name.endsWith('.js') && fs.readFileSync(path.join(dir, entry.name), 'utf8').includes(gameServerUrl)));
    if (!fs.existsSync(chunks) || !holdsIt(chunks)) {
        fail(`the interface was built for another game server than the app's (${gameServerUrl}). Run tools\\build-client.cmd again.`);
    }
}
if (!fs.existsSync(path.join(root, 'engine', 'build', 'server', 'gamenode'))) {
    fail('the game server has not been built (engine\\build is missing).');
}
const compiler = findCompiler();

// ---------------------------------------------------------------- the folder
console.log(`Packaging SWU Desktop ${version} into ${workDir}`);
if (path.basename(stageDir) !== 'SWU Desktop' || !path.dirname(stageDir).startsWith(distDir + path.sep) && path.dirname(stageDir) !== distDir) {
    fail('unexpected output folder: it must be a folder named "SWU Desktop" inside dist');
}
fs.rmSync(stageDir, { recursive: true, force: true });
if (argumentAfter('--stage-dir') === undefined) {
    fs.rmSync(setupFile, { force: true });
}
fs.mkdirSync(stageDir, { recursive: true });

console.log('  the launcher, Node and the benchmark decks');
const node26 = path.join(root, 'tools', 'node26');
copyFolder(path.join(root, 'tools'), path.join(stageDir, 'tools'), {
    excludeFolders: [
        path.join(root, 'tools', 'package'),
        // the app window is packaged below as a program of its own
        path.join(root, 'tools', 'app-window', 'node_modules'),
        path.join(root, 'tools', 'app-window', 'runtime'),
        // the app needs only node.exe: npm and corepack are for development
        path.join(node26, 'node_modules'),
    ],
    excludeFiles: ['asset-problems.txt', path.join(root, 'tools', 'app-window', 'package-lock.json'),
        ...['npm', 'npm.cmd', 'npm.ps1', 'npx', 'npx.cmd', 'npx.ps1', 'corepack', 'corepack.cmd', 'install_tools.bat', 'nodevars.bat'].map((name) => path.join(node26, name))],
});

console.log('  the app window');
const electronDist = path.join(root, 'tools', 'app-window', 'node_modules', 'electron', 'dist');
if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) {
    fail('the app window (Electron) is not installed in tools\\app-window. Run there: npm install, then node node_modules\\electron\\install.js');
}
const runtimeDir = path.join(stageDir, 'tools', 'app-window', 'runtime');
copyFolder(electronDist, runtimeDir, { excludeFolders: [path.join(electronDist, 'locales')], excludeFiles: ['default_app.asar'] });
copyFile(path.join(electronDist, 'locales', 'en-US.pak'), path.join(runtimeDir, 'locales', 'en-US.pak'));
fs.renameSync(path.join(runtimeDir, 'electron.exe'), path.join(runtimeDir, 'SWU Desktop Window.exe'));
turnOffElectronFuses(path.join(runtimeDir, 'SWU Desktop Window.exe'));
const windowApp = path.join(runtimeDir, 'resources', 'app');
fs.mkdirSync(windowApp, { recursive: true });
copyFile(path.join(root, 'tools', 'app-window', 'main.js'), path.join(windowApp, 'main.js'));
const windowPackage = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'app-window', 'package.json'), 'utf8'));
delete windowPackage.dependencies;
delete windowPackage.devDependencies;
delete windowPackage.scripts;
fs.writeFileSync(path.join(windowApp, 'package.json'), JSON.stringify(windowPackage, null, 2));
fs.rmSync(path.join(stageDir, 'tools', 'app-window', 'main.js'), { force: true });
fs.rmSync(path.join(stageDir, 'tools', 'app-window', 'package.json'), { force: true });
copyFile(path.join(root, 'README.md'), path.join(stageDir, 'README.md'));
// the licences every copy must carry: SWU Desktop's, and the notices of what it is built on (Karabast's own LICENSE
// files go with engine\ and client\ below, Node's and Electron's with their runtimes)
for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    copyFile(path.join(root, file), path.join(stageDir, file));
}
for (const required of [path.join(root, 'engine', 'LICENSE'), path.join(root, 'client', 'LICENSE')]) {
    if (!fs.existsSync(required)) {
        fail(`${path.relative(root, required)} is missing: Karabast's licence must ship with every copy`);
    }
}
// the rules documents are FFG's and are never shipped: the Rules menu opens FFG's rules pages in the browser

console.log('  the game server');
const engine = path.join(root, 'engine');
// the game server accepts only card data made by the card script, mocks and patches it was built with: a build older
// than those would refuse every download the installed copy makes
{
    const built = path.join(engine, 'build', 'server', 'card-data-hash.txt');
    const { computeCardDataHash } = require(path.join(engine, 'scripts', 'cardDataHash.js'));
    if (!fs.existsSync(built) || fs.readFileSync(built, 'utf8').trim() !== computeCardDataHash()) {
        fail('the game server was built before its card script or card data last changed (a file in engine\\scripts\\cardData or engine\\card-data): run npm run build in engine');
    }
}
const stagedEngine = path.join(stageDir, 'engine');
copyFolder(engine, stagedEngine, {
    excludeFolders: [
        '.git', '.claude', '.github', '.vscode', 'docs', 'long-term-project-docs', 'logs', '.cache', 'eslint-rules',
        // the TypeScript source and the tests: the server runs from build\, and needs of the test folders only the
        // test game setups and the helpers that build games from a board
        'server', 'test\\server', 'test\\scenarios', 'test\\stateCaptures', 'test\\helpers',
        'build\\test\\server', 'build\\test\\scenarios', 'build\\test\\stateCaptures', 'build\\test\\helpers\\server',
        // the card data is FFG's and is never shipped: each copy downloads its own (tools\card-data.js). That goes for
        // the records this folder may have downloaded for the tests (`npm run fetch-cards`) and the response kept
        // with them (.cache, above) as much as for the card data generated from them
        'test\\json', 'build\\test\\json', 'card-data\\official',
        // private builds for AI tests (build-counters, build-shadow, ...): the app runs only from build\
        ...fs.readdirSync(engine, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && /^build-/.test(entry.name)).map((entry) => entry.name),
    ].map((name) => path.join(engine, name)),
    excludeFiles: ['*.map', '*.ts', '*.tsbuildinfo', '.env.example', 'Dockerfile', 'docker-compose.yml', '.dockerignore', 'DOCKER.md',
        ...['CLAUDE.md', 'CODEOWNERS', 'OLD_README.md', 'eslint.config.mjs', 'jasmine.json', 'jasmine-game.json', 'jasmine-nongame.json',
            'jasmine-capture.json', 'jasmine-typescript-helper.js', '.gitattributes', '.gitignore', '.npmrc', '.tool-versions'].map((name) => path.join(engine, name))],
});
console.log('  the game server\'s packages for run time only');
const npmCli = path.join(node26, 'node_modules', 'npm', 'bin', 'npm-cli.js');
const prune = spawnSync(process.execPath, [npmCli, 'prune', '--omit=dev', '--offline', '--no-audit', '--no-fund', '--ignore-scripts'],
    { cwd: stagedEngine, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, encoding: 'utf8' });
if (prune.status !== 0) {
    fail(`could not leave out the game server's development packages:\n${prune.stdout}${prune.stderr}`);
}
// each copy downloads the card data with Karabast's card script (engine\scripts\cardData\fetchCards.ts), which
// runs from its TypeScript source with ts-node, as `npm run fetch-cards` does. Its packages are development packages
// to Karabast: they go back in, with the packages they need. So do its source files, the only TypeScript in a package.
keepPackages(['axios', 'axios-retry', 'ts-node', 'typescript'], engine, stagedEngine);
for (const source of cardScriptSources(engine)) {
    copyFile(source, path.join(stagedEngine, path.relative(engine, source)));
}
{
    // ts-node reads how to run the script from the engine's tsconfig.json
    if (!fs.existsSync(path.join(stagedEngine, 'tsconfig.json'))) {
        fail('engine\\tsconfig.json is missing from the package: the card script cannot run without it');
    }
    if (fs.existsSync(path.join(stagedEngine, 'card-data', 'official'))) {
        fail('engine\\card-data\\official (FFG\'s card records) is in the package: it must never ship');
    }
    // the script signs each download with the hash of its inputs (its own files, the mocks and the patches, and any
    // records in card-data\official), and the game server accepts only the hash its build recorded. This folder's
    // build recorded the hash with the records downloaded here for the tests; the package has none, so it records
    // the hash of what it holds. The check above has made sure the build is of these files.
    const { computeCardDataHash } = require(path.join(stagedEngine, 'scripts', 'cardDataHash.js'));
    fs.writeFileSync(path.join(stagedEngine, 'build', 'server', 'card-data-hash.txt'), computeCardDataHash(stagedEngine));
}

console.log('  the interface');
copyFolder(path.join(clientBuild, 'standalone'), path.join(stageDir, 'client'));
copyFolder(path.join(clientBuild, 'static'), path.join(stageDir, 'client', '.next-prod', 'static'));
// the card images are never shipped: the window loads them from Karabast's public image store, as Karabast does, and
// keeps them in its cache (.app-data). A local mirror (tools\download-assets.js) is for development only. Nor are the
// rules PDFs (public\rules, kept locally only).
copyFolder(path.join(root, 'client', 'public'), path.join(stageDir, 'client', 'public'), {
    excludeFolders: [path.join(root, 'client', 'public', 'swu-assets'), path.join(root, 'client', 'public', 'rules')],
});
for (const file of ['.env.local', '.env.production', 'LICENSE']) {
    copyFile(path.join(root, 'client', file), path.join(stageDir, 'client', file));
}

if (withPersonalData) {
    console.log('  your decks, settings, game history and simulation reports');
    copyFolder(path.join(root, 'data'), path.join(stageDir, 'data'));

    // decks and settings are kept by the app window in its local storage: the Electron window's in .app-data, or
    // (before that window) Edge's profile in .app-profile, which the launcher carries over on the first start
    const electronStorage = path.join(root, '.app-data', 'Local Storage');
    const profiles = path.join(root, '.app-profile');
    const profile = ['Profile 1', 'Default'].map((name) => path.join(profiles, name, 'Local Storage')).find((candidate) => fs.existsSync(candidate));
    if (fs.existsSync(electronStorage)) {
        copyFolder(electronStorage, path.join(stageDir, '.app-data', 'Local Storage'), { excludeFiles: ['LOCK'] });
    } else if (profile) {
        copyFolder(profile, path.join(stageDir, '.app-profile', 'Default', 'Local Storage'), { excludeFiles: ['LOCK'] });
    } else {
        console.log('    (no saved decks found: the app window has not been used on this computer)');
    }
} else {
    console.log('  no personal data: decks, history and reports are left out');
}

console.log('  SWU Desktop.exe');
const icon = path.join(root, 'client', 'src', 'app', 'favicon.ico');
compile(compiler, [path.join(__dirname, 'Launcher.cs'), path.join(__dirname, 'AppFolder.cs')], path.join(stageDir, 'SWU Desktop.exe'),
    ['System.dll', 'System.Windows.Forms.dll', 'System.Management.dll'], icon,
    'SWU Desktop', 'Starts SWU Desktop: Star Wars: Unlimited against local AI players');

console.log('  Uninstall.exe');
compile(compiler, [path.join(__dirname, 'Uninstall.cs'), path.join(__dirname, 'AppFolder.cs')], path.join(stageDir, 'Uninstall.exe'),
    ['System.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Management.dll'], icon, 'Uninstall SWU Desktop', 'Removes SWU Desktop from this computer');

// which release this is and what each of its updatable parts holds (see tools\update\components.js): an installed
// copy compares it with a newer release to fetch only the parts that changed
console.log('  version.json');
components.writeVersionFile(stageDir, version, sequence);

let files = 0;
let bytes = 0;
let longest = '';
walk(stageDir, '', (relative, full) => {
    files++;
    bytes += fs.statSync(full).size;
    if (relative.length > longest.length) {
        longest = relative;
    }
});
if (longest.length > longestPathAllowed) {
    fail(`a file's path is too long to install (${longest.length} characters): ${longest}`);
}
console.log(`  folder ready: ${files} files, ${megabytes(bytes)}`);

/** Compiles the setup program (Setup.cs) to `output`, without any app files at its end. */
function compileSetupProgram(output) {
    compile(compiler, [path.join(__dirname, 'Setup.cs'), path.join(__dirname, 'AppFolder.cs')], output,
        ['System.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Management.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll'], icon,
        'SWU Desktop Setup', 'Installs SWU Desktop: Star Wars: Unlimited against local AI players');
}

if (setupStub) {
    // for the small setup of a release, which downloads the app (tools\update\web-setup.js adds the list of its parts)
    console.log('  the setup program');
    compileSetupProgram(setupStub);
}

if (folderOnly) {
    console.log(`\nDone: ${stageDir}\nCopy that folder to the other computer and start "SWU Desktop.exe" in it.`);
    process.exit(0);
}

// ---------------------------------------------------------------- the single setup file
console.log('  compressing (a few minutes)');
const archive = path.join(workDir, 'payload.zip');
fs.rmSync(archive, { force: true });
const zipScript = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `[System.IO.Compression.ZipFile]::CreateFromDirectory('${stageDir.replace(/'/g, '\'\'')}', '${archive.replace(/'/g, '\'\'')}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
].join('; ');
try {
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', zipScript], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
} catch (error) {
    fail(`could not compress the folder:\n${error.stderr ?? error.message}`);
}

console.log('  SWU-Desktop-Setup.exe');
const stub = path.join(workDir, 'setup-stub.exe');
compileSetupProgram(stub);

// the setup program, then the archive, then the archive's SHA-256, its length and a marker (see Setup.cs)
const archiveLength = fs.statSync(archive).size;
const archiveHash = crypto.createHash('sha256');
const output = fs.openSync(setupFile, 'w');
const buffer = Buffer.alloc(4 * 1024 * 1024);
for (const part of [stub, archive]) {
    const input = fs.openSync(part, 'r');
    let read;
    while ((read = fs.readSync(input, buffer, 0, buffer.length, null)) > 0) {
        fs.writeSync(output, buffer, 0, read);
        if (part === archive) {
            archiveHash.update(buffer.subarray(0, read));
        }
    }
    fs.closeSync(input);
}
const tail = Buffer.alloc(48);
archiveHash.digest().copy(tail, 0);
tail.writeBigInt64LE(BigInt(archiveLength), 32);
tail.write('SWUDPKG2', 40, 'ascii');
fs.writeSync(output, tail);
fs.closeSync(output);
fs.rmSync(stub, { force: true });
fs.rmSync(archive, { force: true });

console.log(`\nDone.\n  ${setupFile} (${megabytes(fs.statSync(setupFile).size)}): copy this one file to the other computer and run it.\n  ${stageDir}: the same app as a folder, if you would rather copy that.`);
if (withPersonalData) {
    console.log('  Both hold your decks, game history and simulation reports. For a copy without them: --no-personal-data');
}
