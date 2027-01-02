/* eslint-disable no-console */
// Makes a release of SWU Desktop from this development copy and puts it where installed copies look for updates.
// An installed copy takes it the next time it starts: it fetches only the parts that changed, checks the release's
// signatures and each part's hash, swaps the parts in, and goes back to the copy it had if the new one does not start.
//
//     tools\node26\node.exe tools\update\release.js             (release to dist\updates; the installed copy takes it at its next start)
//     tools\node26\node.exe tools\update\release.js --restart   (and restart the installed copy now, so it updates at once)
//     tools\node26\node.exe tools\update\release.js --to <folder>        (release somewhere else than dist\updates)
//     tools\node26\node.exe tools\update\release.js --install <folder>   (point that installed copy at the release, not the registered one)
//     tools\node26\node.exe tools\update\release.js --no-install         (leave every installed copy alone)
//     tools\node26\node.exe tools\update\release.js --publish --notes "<one sentence>" [--point "<detail>" ...]   (also publish it on GitHub, for everyone)
//     tools\node26\node.exe tools\update\release.js --publish --no-mac ...   (publish it without the Mac builds)
//
// Without --publish a release stays on this computer: only the installed copies pointed at dist\updates take it.
// --publish also makes SWU-Desktop-Setup.exe and puts the release on GitHub (githubRepo below), where every copy
// installed from a published setup looks (tools\update\source.txt). That setup is a small file that opens at once and
// downloads this release's parts (tools\update\web-setup.js); there is no setup with the whole app inside on GitHub,
// as the app needs the internet anyway (card data and images). It needs the GitHub command line (gh) signed in
// to an account that may make releases there. Each release on GitHub carries only the parts that changed: a part that
// did not change stays in the release that first had it, and the signed manifest says where each part is (so those
// older releases must not be deleted while a later one still refers to them). It is put up as a draft and made the
// latest only once every file is there, so no copy ever sees half a release. It publishes only when everything is
// committed and this copy is at main on GitHub, and tags that commit, so each release matches a commit. It also waits
// for GitHub's checks of that commit (.github\workflows\checks.yml, and mac-package.yml unless --no-mac) and publishes
// only once they have passed, so a release is never found broken after it is out. Releases are made and signed here,
// never by a GitHub workflow: the signing keys stay on this computer.
//
// A published release also carries the Mac builds (Apple silicon and Intel: tools\update\release-mac.js), made from the
// same folder, in the same draft, so the latest release always has them: Mac copies look for their updates there, and
// the Mac downloads people are pointed at are there. --no-mac publishes without them, which leaves every Mac copy on the
// release it has until tools\release-mac.cmd adds them to a later one.
//
// What is released is what tools\package\build-package.js would package, without personal data: so build the engine
// (npm run build in engine) and the interface (tools\build-client.cmd) first, as for a package.
//
// The first release makes the release keys (in %USERPROFILE%\.swu-desktop\release-keys) and writes their public halves
// to tools\update\trusted-keys.json, which every package from then on carries. A copy installed before that has no
// keys and takes no updates: install it once more with SWU-Desktop-Setup.exe.
//
// The installed copy registered with Windows (Settings > Apps) is told where to look the first time: its
// .app-data\update-source.txt is set to the release folder. Its data (decks, history, settings) is never touched.

const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const components = require('./components');
const signing = require('./signing');
const { makeWebSetup } = require('./web-setup');
const macRelease = require('./release-mac');

const root = path.resolve(__dirname, '..', '..');
const nodeExe = process.execPath;
const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

function argumentAfter(flag) {
    const at = process.argv.indexOf(flag);
    return at >= 0 ? process.argv[at + 1] : undefined;
}

/** Every value given after a flag that may be given more than once. */
function argumentsAfter(flag) {
    return process.argv.flatMap((arg, at) => (arg === flag && at + 1 < process.argv.length ? [process.argv[at + 1]] : []));
}

function fail(message) {
    console.error(`\nNot released: ${message}`);
    process.exit(1);
}

function megabytes(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const releaseDir = path.resolve(argumentAfter('--to') ?? path.join(root, 'dist', 'updates'));
const archivesDir = path.join(releaseDir, 'archives');
const stageDir = path.join(root, 'dist', 'release-stage', 'SWU Desktop');
const latestFile = path.join(releaseDir, 'latest.json');

// publishing on GitHub (--publish)
const githubRepo = 'DiggZs/SWU-Desktop';
const publish = process.argv.includes('--publish');
const withMac = publish && !process.argv.includes('--no-mac');
const publishedFile = path.join(releaseDir, 'published.json');
const setupName = 'SWU-Desktop-Setup.exe';
const stagedSetup = path.join(path.dirname(stageDir), setupName);
const stagedSetupStub = path.join(path.dirname(stageDir), 'setup-program.exe');

/** Runs the GitHub command line; its output, or the reason it failed. */
function gh(args, { quiet = false } = {}) {
    const result = spawnSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0 && !quiet) {
        fail(`gh ${args[0]} ${args[1] ?? ''}: ${(result.stderr || result.stdout || result.error?.message || '').trim()}`);
    }
    return result;
}

/**
 * The commit a published release is made from. Everything must be committed, and that commit must be main on GitHub,
 * so each release on GitHub matches a commit anyone can look at. A release on this computer only (without --publish)
 * may hold changes that are not committed yet.
 */
function publishedCommit() {
    const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    const status = git(['status', '--porcelain', '--untracked-files=all']);
    if (status.status !== 0) {
        fail(`git could not read this copy: ${(status.stderr || status.error?.message || '').trim()}`);
    }
    const changed = status.stdout.split('\n').filter((line) => line.trim());
    if (changed.length > 0) {
        fail(`not published: ${changed.length} file${changed.length === 1 ? ' is' : 's are'} not committed, and a published release must match a commit on GitHub. Commit and push first:\n`
            + changed.slice(0, 15).join('\n') + (changed.length > 15 ? `\n... and ${changed.length - 15} more` : ''));
    }
    const head = git(['rev-parse', 'HEAD']).stdout.trim();
    const onGitHub = gh(['api', `repos/${githubRepo}/commits/main`, '--jq', '.sha'], { quiet: true });
    if (onGitHub.status !== 0) {
        fail(`could not read main on GitHub: ${(onGitHub.stderr || onGitHub.stdout).trim()}`);
    }
    if (onGitHub.stdout.trim() !== head) {
        fail(`not published: this copy is at ${head.slice(0, 7)}, but main on GitHub is at ${onGitHub.stdout.trim().slice(0, 7)}. Push main (or bring this copy up to it) first`);
    }
    return head;
}

/** The workflows a commit must have passed before it is published: the file of each, and what to call it. */
const requiredWorkflows = [
    { file: 'checks.yml', name: 'checks' },
    ...(withMac ? [{ file: 'mac-package.yml', name: 'Mac packages check' }] : []),
];
const checksPollMs = 30 * 1000;
// a run GitHub has not listed yet, just after a push, is waited for this long before it counts as missing
const checksAppearMs = 3 * 60 * 1000;
const checksTimeoutMs = 90 * 60 * 1000;

/** How a workflow's runs on `commit` stand: { state: 'passed' | 'failed' | 'running' | 'none', url }. */
function workflowOn(workflow, commit) {
    const listed = gh(['run', 'list', '--repo', githubRepo, '--workflow', workflow, '--commit', commit, '--json', 'status,conclusion,url,createdAt', '--limit', '20']);
    const runs = JSON.parse(listed.stdout).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // a run that passed stands, whatever another run of the same commit did (one stopped by GitHub, then run again)
    const passed = runs.find((run) => run.status === 'completed' && run.conclusion === 'success');
    if (passed) {
        return { state: 'passed', url: passed.url };
    }
    if (runs.length === 0) {
        return { state: 'none' };
    }
    return runs[0].status === 'completed' ? { state: 'failed', url: runs[0].url } : { state: 'running', url: runs[0].url };
}

/** Waits until GitHub's checks have passed on `commit`; does not publish a commit they failed on, or never ran on. */
async function waitForChecks(commit) {
    const startedAt = Date.now();
    let said = '';
    for (;;) {
        const states = requiredWorkflows.map((workflow) => ({ ...workflow, ...workflowOn(workflow.file, commit) }));
        const failed = states.find((workflow) => workflow.state === 'failed');
        if (failed) {
            fail(`not published: GitHub's ${failed.name} did not pass on ${commit.slice(0, 7)} (${failed.url}). Fix what it found and push, or run it again\n`
                + 'there if the failure was GitHub\'s own, then release again');
        }
        const missing = states.find((workflow) => workflow.state === 'none');
        if (missing && Date.now() - startedAt > checksAppearMs) {
            fail(`not published: GitHub has not run its ${missing.name} on ${commit.slice(0, 7)} (.github\\workflows\\${missing.file} runs on a push to main)`);
        }
        const waitingFor = states.filter((workflow) => workflow.state !== 'passed');
        if (waitingFor.length === 0) {
            console.log(`GitHub's ${states.map((workflow) => workflow.name).join(' and ')} passed on ${commit.slice(0, 7)}`);
            return;
        }
        if (Date.now() - startedAt > checksTimeoutMs) {
            fail(`not published: GitHub's ${waitingFor[0].name} on ${commit.slice(0, 7)} had not finished after ${checksTimeoutMs / 60000} minutes (${waitingFor[0].url ?? 'no run listed'})`);
        }
        const saying = `Waiting for GitHub's ${waitingFor.map((workflow) => workflow.name).join(' and ')} on ${commit.slice(0, 7)} to pass before publishing`;
        if (saying !== said) {
            console.log(saying);
            said = saying;
        }
        await new Promise((resolve) => setTimeout(resolve, checksPollMs));
    }
}

/** Whether a file of an earlier published release can still be downloaded. */
async function stillPublished(url) {
    try {
        // its first byte (GitHub's download links are signed for GET only)
        const response = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(20000) });
        await response.body?.cancel();
        return response.ok;
    } catch {
        return false;
    }
}

/** The line each release on GitHub opens with: which of its files a person downloads (the others are for updates). */
function downloadLine(tag) {
    return `**Windows:** download [${setupName}](https://github.com/${githubRepo}/releases/download/${tag}/${setupName}) and run it to install.`;
}

/** A release's notes on GitHub: a one-sentence summary (--notes), then every detail as a bullet (--point), the download first. */
function releaseNotes(tag, version) {
    const summary = argumentAfter('--notes') ?? `SWU Desktop ${version}.`;
    const points = [downloadLine(tag), ...(withMac ? [macRelease.macDownloadLine(tag)] : []), ...argumentsAfter('--point')];
    return [summary, '', ...points.map((point) => `- ${point.replace(/^-\s*/, '')}`)].join('\n');
}

/** The installed copy registered with Windows, if there is one. */
function registeredInstall() {
    try {
        const output = execFileSync('reg', ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${components.appName}`, '/v', 'InstallLocation'],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        const match = /InstallLocation\s+REG_SZ\s+(.+)/.exec(output);
        const folder = match?.[1].trim();
        return folder && fs.existsSync(path.join(folder, `${components.appName}.exe`)) ? folder : null;
    } catch {
        return null;
    }
}

/** The ids of the programs running from `folder` (the app's servers, window and starter). */
function processesRunningFrom(folder) {
    const script = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${folder.replace(/'/g, '\'\'').replace(/\\$/, '')}\\', 'OrdinalIgnoreCase') } | ForEach-Object { $_.ProcessId }`;
    const output = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
    return output.split(/\s+/).filter(Boolean).map(Number).filter((id) => id !== process.pid);
}

async function main() {
    // ------------------------------------------------------------ keys, and GitHub before any work if publishing
    const keys = signing.loadOrCreatePrivateKeys(console.log);
    let commit = null;
    if (publish) {
        const access = gh(['api', `repos/${githubRepo}`, '--jq', '.permissions.push'], { quiet: true });
        if (access.status !== 0 || access.stdout.trim() !== 'true') {
            fail(`the GitHub command line (gh) cannot make releases in ${githubRepo}: sign in with "gh auth login" to an account that can`);
        }
        commit = publishedCommit();
        await waitForChecks(commit);
    }

    // ------------------------------------------------------------ the app as it would be packaged
    const now = new Date();
    const two = (number) => String(number).padStart(2, '0');
    const version = `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}.${now.getHours()}${two(now.getMinutes())}`;
    const sequence = now.getTime();
    const tag = `v${version}`;
    console.log(`Releasing SWU Desktop ${version} to ${releaseDir}${publish ? ` and to GitHub (${githubRepo})` : ''}\n`);

    const packaged = spawnSync(nodeExe, [path.join(root, 'tools', 'package', 'build-package.js'), '--no-personal-data', '--stage-dir', stageDir,
        '--version', version, '--sequence', String(sequence), ...(publish ? ['--setup-stub', stagedSetupStub] : [])], { stdio: 'inherit', windowsHide: true });
    if (packaged.status !== 0) {
        fail('the app could not be packaged (see above)');
    }
    const staged = components.readVersionFile(stageDir) ?? fail('the packaged folder has no version.json');

    // ------------------------------------------------------------ the parts that changed since the last release
    let previous = null;
    try {
        previous = signing.verify(JSON.parse(fs.readFileSync(latestFile, 'utf8')));
    } catch {
        // no release yet, or one made with other keys: every part is archived
    }
    const published = publish && fs.existsSync(publishedFile) ? JSON.parse(fs.readFileSync(publishedFile, 'utf8')) : {};
    const uploads = [];
    fs.mkdirSync(archivesDir, { recursive: true });
    const manifest = { app: components.appName, format: 1, version, sequence, components: {} };
    console.log('\nParts:');
    for (const [name, part] of Object.entries(staged.components)) {
        const archive = `${name}-${part.hash.slice(0, 16)}.zip`;
        const archivePath = path.join(archivesDir, archive);
        const unchanged = previous?.components?.[name]?.hash === part.hash && fs.existsSync(archivePath);
        if (!unchanged) {
            fs.rmSync(`${archivePath}.partial`, { force: true });
            if (part.units.length > 0) {
                const result = spawnSync(tar, ['-a', '-c', '-f', `${archivePath}.partial`, '--format', 'zip', '-C', stageDir, ...part.units],
                    { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', windowsHide: true });
                if (result.status !== 0) {
                    fail(`could not archive ${name}: ${result.stderr}`);
                }
            } else {
                // an empty part: an archive with nothing in it
                fs.writeFileSync(`${archivePath}.partial`, Buffer.from('504b0506000000000000000000000000000000000000', 'hex'));
            }
            fs.renameSync(`${archivePath}.partial`, archivePath);
        }
        const size = fs.statSync(archivePath).size;
        const entry = { hash: part.hash, units: part.units, archive, size, sha256: components.hashFile(archivePath) };
        let where = '';
        if (publish) {
            // a part already on GitHub is fetched from the release that has it, if that archive is this one to the byte (an
            // archive made again from the same files is not: zip keeps the time it was made); any other goes up with this
            // release. An entry from before the checksums were kept is only a link, and is not trusted
            const known = published[archive];
            if (known?.sha256 === entry.sha256 && await stillPublished(known.url)) {
                entry.url = known.url;
                where = '  (on GitHub already)';
            } else {
                entry.url = `https://github.com/${githubRepo}/releases/download/${tag}/${archive}`;
                uploads.push(archivePath);
                where = '  (uploading)';
            }
        }
        manifest.components[name] = entry;
        console.log(`  ${name.padEnd(7)} ${unchanged ? 'unchanged' : 'new      '} ${megabytes(size).padStart(9)}  ${archive}${where}`);
    }

    // the Mac builds, from the same folder, before anything is written: if they cannot be made, nothing is released
    let mac = null;
    if (withMac) {
        console.log('\nThe Mac builds (--no-mac publishes without them):');
        try {
            mac = await macRelease.prepareMacRelease({ windowsStage: stageDir, tag, version, sequence, keys, published, releaseDir });
        } catch (error) {
            fail(`the Mac builds could not be made: ${error instanceof macRelease.MacReleaseError ? error.message : error.stack ?? String(error)}\n`
                + 'Nothing is published. Run it again, or publish without them with --no-mac and add them later with tools\\release-mac.cmd');
        }
    } else if (publish) {
        console.log('\nPublished without the Mac builds (--no-mac): the latest release will have no Mac downloads, and Mac copies get no update.\n'
            + 'Add them afterwards with tools\\release-mac.cmd, from a copy at the release\'s commit.');
    }

    // the signed manifest, written in one step so an installed copy never reads half a release
    const signed = signing.sign(JSON.stringify(manifest, null, 2), keys);
    const signedText = JSON.stringify(signed, null, 2);
    fs.writeFileSync(`${latestFile}.partial`, signedText);
    fs.renameSync(`${latestFile}.partial`, latestFile);

    // archives no release refers to any more (the one before stays, for a copy that is fetching it right now); the Mac
    // ones are the Mac release's to keep or remove
    const kept = new Set([...Object.values(manifest.components), ...Object.values(previous?.components ?? {})].map((part) => part.archive));
    for (const file of fs.readdirSync(archivesDir)) {
        if (!file.startsWith('mac-') && !kept.has(file)) {
            fs.rmSync(path.join(archivesDir, file), { force: true });
        }
    }
    console.log(`\nReleased ${version}: ${latestFile}`);
    if (publish) {
        // the small setup, which downloads the parts the manifest names from GitHub
        makeWebSetup(stagedSetupStub, manifest, stagedSetup);
        const download = Object.values(manifest.components).reduce((sum, part) => sum + part.size, 0);
        console.log(`${setupName}: ${megabytes(fs.statSync(stagedSetup).size)}, downloads ${megabytes(download)} when it installs`);
    }

    // ------------------------------------------------------------ on GitHub: a draft with every file, then the latest
    if (publish) {
        const notes = releaseNotes(tag, version);
        // the Mac files go up in the same draft: nobody sees any of them before the release is the latest
        const macFiles = mac ? [...mac.archives, ...mac.downloads, ...macRelease.placeManifests(mac)] : [];
        const files = [...uploads, latestFile, stagedSetup, ...macFiles];
        const total = files.reduce((sum, file) => sum + fs.statSync(file).size, 0);
        console.log(`\nPublishing ${tag} on GitHub: ${files.length} files, ${megabytes(total)} (this takes a while)`);
        const created = gh(['release', 'create', tag, '--repo', githubRepo, '--target', commit, '--draft',
            '--title', `SWU Desktop ${version}`, '--notes', notes, ...files], { quiet: true });
        if (created.status !== 0) {
            gh(['release', 'delete', tag, '--repo', githubRepo, '--yes'], { quiet: true });
            fail(`the release could not be put on GitHub (${(created.stderr || created.stdout).trim()}). It is released on this computer only; run with --publish again later`);
        }
        gh(['release', 'edit', tag, '--repo', githubRepo, '--draft=false', '--latest']);
        for (const file of uploads) {
            published[path.basename(file)] = {
                url: `https://github.com/${githubRepo}/releases/download/${tag}/${path.basename(file)}`,
                sha256: components.hashFile(file),
            };
        }
        if (mac) {
            macRelease.finishMacRelease(mac, published);
        }
        fs.writeFileSync(`${publishedFile}.partial`, JSON.stringify(published, null, 2));
        fs.renameSync(`${publishedFile}.partial`, publishedFile);

        // what a copy installed from GitHub now reads: the Windows part list, and each Mac one
        const lists = [{ name: 'latest.json', text: signedText }, ...(mac?.manifests ?? []).map(({ file, text }) => ({ name: path.basename(file), text }))];
        const notLive = [];
        for (const { name, text } of lists) {
            const url = `https://github.com/${githubRepo}/releases/latest/download/${name}`;
            let live = false;
            for (let tries = 0; tries < 10 && !live; tries++) {
                try {
                    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
                    live = response.ok && (await response.text()) === text;
                } catch {
                    // not there yet
                }
                if (!live) {
                    await new Promise((resolve) => setTimeout(resolve, 3000));
                }
            }
            if (!live) {
                notLive.push(url);
            }
        }
        console.log(notLive.length === 0
            ? `Published: https://github.com/${githubRepo}/releases/tag/${tag}\nNew players install with https://github.com/${githubRepo}/releases/latest/download/${setupName}`
            : `Published ${tag}, but ${notLive.join(' and ')} ${notLive.length === 1 ? 'does' : 'do'} not show it yet: check https://github.com/${githubRepo}/releases`);
    }
    fs.rmSync(path.dirname(stageDir), { recursive: true, force: true });

    // ------------------------------------------------------------ the installed copy
    if (process.argv.includes('--no-install')) {
        return;
    }
    const install = argumentAfter('--install') ? path.resolve(argumentAfter('--install')) : registeredInstall();
    if (!install) {
        console.log('No installed copy is registered with Windows: install one with dist\\SWU-Desktop-Setup.exe, then release again.');
        return;
    }
    const sourceFile = path.join(install, '.app-data', 'update-source.txt');
    const currentSource = fs.existsSync(sourceFile) ? fs.readFileSync(sourceFile, 'utf8').trim() : '';
    if (currentSource !== releaseDir) {
        fs.mkdirSync(path.dirname(sourceFile), { recursive: true });
        fs.writeFileSync(sourceFile, releaseDir);
        console.log(`The installed copy in ${install} now takes its updates from ${releaseDir}`);
    }
    if (!fs.existsSync(path.join(install, 'tools', 'update', 'trusted-keys.json'))) {
        console.log(`The installed copy in ${install} cannot take updates yet (it has no updater or no release keys): install it once more with a\n`
            + 'package made after this release (tools\\package\\build-package.js, then SWU-Desktop-Setup.exe).');
        return;
    }

    if (!process.argv.includes('--restart')) {
        console.log(`The installed copy in ${install} updates the next time it starts (or release with --restart).`);
        return;
    }
    const running = processesRunningFrom(install);
    if (running.length > 0) {
        console.log(`Closing the installed copy (${running.length} programs)`);
        for (const id of running) {
            spawnSync('taskkill', ['/PID', String(id), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        }
    }
    console.log('Starting the installed copy: it updates before it opens');
    spawn(path.join(install, `${components.appName}.exe`), [], { cwd: install, detached: true, stdio: 'ignore' }).unref();
}

main().catch((error) => fail(error.stack ?? String(error)));
