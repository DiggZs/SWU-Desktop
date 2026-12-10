// The updater of an installed copy, run by tools\launcher.js before it starts anything. It looks at the release
// source (.app-data\update-source.txt: a folder, or later a web address), and if there is a release later than the copy
// it is, with both signatures good (see signing.js), it fetches the parts that changed, checks each one's hash, and
// unpacks them into .update\new. "SWU Desktop.exe --apply-update" then swaps them in once nothing of the app runs
// (tools\package\Launcher.cs; on a Mac, tools/mac/starter.js), keeping what it replaced in .update\old until the new copy has started; if it does not
// start, the starter puts the old parts back and that release is not taken again.
//
// Nothing happens in the development copy: only an installed copy has version.json.
//
// The files in .update, shared with Launcher.cs, are plain lines so the starter needs no JSON:
//   ready.txt     a release unpacked in .update\new, waiting to be swapped in: "version <v>", "sequence <n>", "unit <path>"...
//   applied.txt   a release swapped in that has not started yet: the same lines, and "attempts <n>"
//   refused.txt   the sequence numbers of releases that were put back, one per line

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const components = require('./components');
const signing = require('./signing');

const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';

/**
 * The signed manifest of the latest release for this copy: latest.json for Windows, latest-<platform>.json for the
 * others (a Mac copy's version.json says "mac-arm64" or "mac-x64", see tools/package/build-mac-package.js).
 */
function manifestName(installed) {
    return installed.platform ? `latest-${installed.platform}.json` : 'latest.json';
}

function paths(root) {
    const updateDir = path.join(root, '.update');
    return {
        updateDir,
        newDir: path.join(updateDir, 'new'),
        oldDir: path.join(updateDir, 'old'),
        downloadDir: path.join(updateDir, 'download'),
        ready: path.join(updateDir, 'ready.txt'),
        applied: path.join(updateDir, 'applied.txt'),
        refused: path.join(updateDir, 'refused.txt'),
        source: path.join(root, '.app-data', 'update-source.txt'),
        defaultSource: path.join(__dirname, 'source.txt'),
    };
}

function readText(file) {
    try {
        return fs.readFileSync(file, 'utf8').trim();
    } catch {
        return '';
    }
}

/** Where releases come from: the copy's own setting, else the one it was packaged with, else nowhere. */
function releaseSource(files) {
    return readText(files.source) || readText(files.defaultSource) || null;
}

function isWebAddress(source) {
    return /^https?:\/\//i.test(source);
}

async function fetchText(source, name) {
    if (isWebAddress(source)) {
        const response = await fetch(new URL(name, source.endsWith('/') ? source : `${source}/`), { signal: AbortSignal.timeout(10000) });
        if (!response.ok) {
            throw new Error(`${name}: HTTP ${response.status}`);
        }
        return response.text();
    }
    return fs.readFileSync(path.join(source, ...name.split('/')), 'utf8');
}

/**
 * A file of a release, from the source; from a web source, at `url` if the release gives one (a release on GitHub keeps
 * each part in the release that first had it). The address needs no trust: the part's hash is in the signed manifest.
 * `received(bytes)` is told each piece as it arrives, for the loading page's progress bar.
 */
async function fetchFile(source, name, target, url, received) {
    if (isWebAddress(source)) {
        const address = typeof url === 'string' && isWebAddress(url) ? url : new URL(name, source.endsWith('/') ? source : `${source}/`);
        const response = await fetch(address, { signal: AbortSignal.timeout(15 * 60 * 1000) });
        if (!response.ok || !response.body) {
            throw new Error(`${name}: HTTP ${response.status}`);
        }
        const body = Readable.fromWeb(response.body);
        body.on('data', (chunk) => received(chunk.length));
        await pipeline(body, fs.createWriteStream(target));
        return;
    }
    await fs.promises.copyFile(path.join(source, ...name.split('/')), target);
    received(fs.statSync(target).size);
}

/**
 * The parts of a release that was put back are moved to .update\discarded-<time>; the starter cannot remove the one
 * it was itself started from, so they go on a later start.
 */
function removeLeftovers(files, log) {
    let entries = [];
    try {
        entries = fs.readdirSync(files.updateDir).filter((name) => name.startsWith('discarded-'));
    } catch {
        return;
    }
    for (const name of entries) {
        try {
            fs.rmSync(path.join(files.updateDir, name), { recursive: true, force: true });
        } catch (error) {
            log(`update: could not remove .update\\${name} yet (${error.message})`);
        }
    }
}

function writeLines(file, lines) {
    fs.writeFileSync(`${file}.partial`, lines.join('\r\n') + '\r\n');
    fs.renameSync(`${file}.partial`, file);
}

/**
 * Looks for a release and unpacks it if there is one to take. Returns true when a release is waiting in .update\new
 * to be swapped in (found now, or on an earlier start while the app was already open). While it downloads one,
 * `progress({ value, total })` is told how many bytes of the changed parts have arrived; it is not called when there
 * is nothing to download.
 */
async function prepareUpdate(root, log, progress = () => {}) {
    const installed = components.readVersionFile(root);
    if (!installed || !fs.existsSync(signing.trustedKeysFile)) {
        return false;
    }
    const files = paths(root);
    removeLeftovers(files, log);
    if (fs.existsSync(files.ready)) {
        return true;
    }
    const source = releaseSource(files);
    if (!source) {
        return false;
    }

    let manifest;
    try {
        manifest = signing.verify(JSON.parse(await fetchText(source, manifestName(installed))));
    } catch (error) {
        log(`update: no release taken from ${source} (${error.message})`);
        return false;
    }
    if ((manifest.platform ?? null) !== (installed.platform ?? null)) {
        log(`update: the release at ${source} is for ${manifest.platform ?? 'Windows'}, not this copy (${installed.platform ?? 'Windows'})`);
        return false;
    }
    if (manifest.app !== components.appName || manifest.format !== 1 || !(manifest.sequence > installed.sequence)) {
        log(`update: this copy (${installed.version}) is the latest`);
        return false;
    }
    if (readText(files.refused).split(/\s+/).includes(String(manifest.sequence))) {
        log(`update: release ${manifest.version} did not start here before, so it is not taken again`);
        return false;
    }

    const changed = Object.entries(manifest.components).filter(([name, part]) => installed.components?.[name]?.hash !== part.hash);
    log(`update: taking release ${manifest.version} (this copy is ${installed.version}): ${changed.map(([name]) => name).join(', ') || 'nothing'} changed`);
    try {
        for (const dir of [files.newDir, files.downloadDir]) {
            fs.rmSync(dir, { recursive: true, force: true });
            fs.mkdirSync(dir, { recursive: true });
        }
        const units = new Set();
        const total = changed.reduce((sum, [, part]) => sum + part.size, 0);
        let value = 0;
        progress({ value, total });
        for (const [name, part] of changed) {
            if (!/^[\w.-]+\.zip$/.test(part.archive)) {
                throw new Error(`${name}: unexpected archive name`);
            }
            const archive = path.join(files.downloadDir, part.archive);
            await fetchFile(source, `archives/${part.archive}`, archive, part.url, (bytes) => {
                value += bytes;
                progress({ value, total });
            });
            if (fs.statSync(archive).size !== part.size || components.hashFile(archive) !== part.sha256) {
                throw new Error(`${name}: the archive is not the one the release names`);
            }
            for (const unit of part.units) {
                if (unit.split('/').some((step) => step === '' || step === '.' || step === '..') || path.isAbsolute(unit)) {
                    throw new Error(`${name}: unexpected path ${unit}`);
                }
            }
            const unpacked = spawnSync(tar, ['-x', '-f', archive, '-C', files.newDir], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', windowsHide: true });
            if (unpacked.status !== 0) {
                throw new Error(`${name}: could not unpack (${unpacked.stderr.trim()})`);
            }
            // the archive's hash is signed, so its content is what was released; reading every unpacked file again to
            // hash it would take minutes while the virus scanner checks each new file, so only its layout is checked
            const missing = part.units.filter((unit) => !fs.existsSync(path.join(files.newDir, ...unit.split('/'))));
            if (missing.length > 0) {
                throw new Error(`${name}: the archive lacks ${missing.slice(0, 3).join(', ')}`);
            }
            fs.rmSync(archive, { force: true });
            for (const unit of [...part.units, ...(installed.components?.[name]?.units ?? [])]) {
                units.add(unit);
            }
        }
        const nextVersion = { app: components.appName, format: 1, version: manifest.version, sequence: manifest.sequence,
            ...(manifest.platform ? { platform: manifest.platform } : {}), components: {} };
        for (const [name, part] of Object.entries(manifest.components)) {
            nextVersion.components[name] = { hash: part.hash, units: part.units };
        }
        fs.writeFileSync(path.join(files.newDir, components.versionFile), JSON.stringify(nextVersion, null, 2));
        writeLines(files.ready, [`version ${manifest.version}`, `sequence ${manifest.sequence}`, ...[...units].sort().map((unit) => `unit ${unit}`)]);
        fs.rmSync(files.downloadDir, { recursive: true, force: true });
        log(`update: release ${manifest.version} is ready to be swapped in`);
        return true;
    } catch (error) {
        log(`update: release ${manifest.version} not taken (${error.message})`);
        fs.rmSync(files.newDir, { recursive: true, force: true });
        fs.rmSync(files.downloadDir, { recursive: true, force: true });
        return false;
    }
}

/** Whether this start follows a release that was swapped in and has not yet started. */
function isUnconfirmed(root) {
    return fs.existsSync(paths(root).applied);
}

/** The copy started: the release swapped in is kept, and what it replaced is let go. */
function confirm(root, log) {
    const files = paths(root);
    if (!fs.existsSync(files.applied)) {
        return;
    }
    const version = /^version (.+)$/m.exec(readText(files.applied))?.[1] ?? '?';
    fs.rmSync(files.applied, { force: true });
    try {
        fs.rmSync(files.oldDir, { recursive: true, force: true });
    } catch (error) {
        log(`update: could not remove the replaced files yet (${error.message})`);
    }
    log(`update: release ${version} started; it is kept`);
}

module.exports = { prepareUpdate, isUnconfirmed, confirm };
