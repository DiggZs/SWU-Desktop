/* eslint-disable no-console */
// The Mac builds (Apple silicon and Intel) of a release on GitHub. tools\update\release.js --publish adds them to each
// release it publishes (unless --no-mac), through the functions below. On its own, this adds them to a release that
// was published without them:
//
//     tools\node26\node.exe tools\update\release-mac.js                          (the latest release)
//     tools\node26\node.exe tools\update\release-mac.js --tag v2026.12.10.1530   (another one)
//
// On its own, this copy must be at the release's commit with everything committed, so the Mac builds hold what the
// Windows one does. For each Mac it packages the app (tools\package\build-mac-package.js), archives each part that
// changed since the last Mac release, signs the part list with the release keys (latest-mac-arm64.json,
// latest-mac-x64.json: they are made and signed here, never by a GitHub workflow, as for Windows) and uploads it all
// to the release: the parts and the zips people download first, the signed lists last, so a Mac copy never reads a
// list whose parts are not there yet. Then it adds the Mac downloads to the release's notes. Like release.js, it needs
// the GitHub command line (gh) signed in to an account that can make releases there.
//
// A Mac copy looks for latest-mac-<arch>.json in the latest release (tools\update\source.txt): a release without them
// leaves every Mac copy on the one it has, and the Mac downloads of the latest release missing.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const components = require('./components');
const signing = require('./signing');
const { ZipFile } = require('../package/zip-file');

const root = path.resolve(__dirname, '..', '..');
const githubRepo = 'DiggZs/SWU-Desktop';
const workDir = path.join(root, 'dist', 'release-stage-mac');
const architectures = ['arm64', 'x64'];

/** Why the Mac builds could not be made; release.js and this script each say it in their own words. */
class MacReleaseError extends Error {}

function fail(message) {
    throw new MacReleaseError(message);
}

function megabytes(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function gh(args, { quiet = false } = {}) {
    const result = spawnSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0 && !quiet) {
        fail(`gh ${args[0]} ${args[1] ?? ''}: ${(result.stderr || result.stdout || result.error?.message || '').trim()}`);
    }
    return result;
}

/** Whether a file of an earlier published release can still be downloaded. */
async function stillPublished(url) {
    try {
        const response = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(20000) });
        await response.body?.cancel();
        return response.ok;
    } catch {
        return false;
    }
}

function run(script, args) {
    const result = spawnSync(process.execPath, [path.join(root, 'tools', 'package', script), ...args], { stdio: 'inherit', windowsHide: true });
    if (result.status !== 0) {
        fail(`${script} failed (see above)`);
    }
}

/** A part's archive: its units from the folder `stage`, with the permissions the Mac needs (Node runs). */
function archivePart(stage, units, file) {
    const zip = new ZipFile(`${file}.partial`);
    const visit = (relative) => {
        const full = path.join(stage, ...relative.split('/'));
        if (fs.statSync(full).isDirectory()) {
            zip.addFolder(relative);
            for (const name of fs.readdirSync(full)) {
                visit(`${relative}/${name}`);
            }
        } else {
            zip.addFile(relative, full, relative === 'tools/node26/node' ? 0o755 : 0o644);
        }
    };
    for (const unit of units) {
        visit(unit);
    }
    zip.close();
    fs.renameSync(`${file}.partial`, file);
}

/** The bullet of a release's notes with the Mac downloads. */
function macDownloadLine(tag) {
    const link = (arch) => `[SWU-Desktop-mac-${arch}.zip](https://github.com/${githubRepo}/releases/download/${tag}/SWU-Desktop-mac-${arch}.zip)`;
    return `**Mac:** download ${link('arm64')} (Apple silicon) or ${link('x64')} (Intel), unzip it and move SWU Desktop to Applications. `
        + 'The first time, open it from System Settings > Privacy & Security > Open Anyway.';
}

/** The release notes with the Mac downloads added after the Windows one (once). */
function notesWithMac(body, tag) {
    if (body.includes('**Mac:**')) {
        return body;
    }
    const lines = body.split('\n');
    const windows = lines.findIndex((text) => text.includes('**Windows:**'));
    lines.splice(windows >= 0 ? windows + 1 : lines.length, 0, `- ${macDownloadLine(tag)}`);
    return lines.join('\n');
}

/**
 * Packages both Macs from `windowsStage` (a folder build-package.js staged for this release), archives their parts and
 * signs their part lists, uploading nothing: what to upload comes back. `published` is the record of archives already
 * on GitHub (published.json); a part is taken from there only if it is this archive to the byte. The signed lists
 * stay .partial until placeManifests.
 */
async function prepareMacRelease({ windowsStage, tag, version, sequence, keys, published, releaseDir }) {
    const archivesDir = path.join(releaseDir, 'archives');
    fs.rmSync(path.join(workDir, 'mac-arm64'), { recursive: true, force: true });
    fs.rmSync(path.join(workDir, 'mac-x64'), { recursive: true, force: true });
    fs.mkdirSync(archivesDir, { recursive: true });
    const prepared = { tag, archivesDir, downloads: [], archives: [], manifests: [], kept: new Set() };
    for (const arch of architectures) {
        const platform = `mac-${arch}`;
        const stage = path.join(workDir, platform, 'SWU Desktop');
        const download = path.join(workDir, `SWU-Desktop-${platform}.zip`);
        run('build-mac-package.js', ['--from', windowsStage, '--arch', arch, '--stage-dir', stage, '--version', version, '--sequence', String(sequence), '--package', download]);
        prepared.downloads.push(download);
        const staged = components.readVersionFile(stage) ?? fail(`the ${platform} folder has no version.json`);

        const latestFile = path.join(releaseDir, `latest-${platform}.json`);
        let previous = null;
        try {
            previous = signing.verify(JSON.parse(fs.readFileSync(latestFile, 'utf8')));
        } catch {
            // the first Mac release, or one made with other keys: every part is archived
        }
        const manifest = { app: components.appName, format: 1, platform, version, sequence, components: {} };
        console.log(`\nParts (${platform}):`);
        for (const [name, part] of Object.entries(staged.components)) {
            const archive = `${platform}-${name}-${part.hash.slice(0, 16)}.zip`;
            const archivePath = path.join(archivesDir, archive);
            const unchanged = previous?.components?.[name]?.hash === part.hash && fs.existsSync(archivePath);
            if (!unchanged) {
                archivePart(stage, part.units, archivePath);
            }
            const entry = { hash: part.hash, units: part.units, archive, size: fs.statSync(archivePath).size, sha256: components.hashFile(archivePath) };
            let where;
            // reused only if it is this archive to the byte (see release.js)
            const known = published[archive];
            if (known?.sha256 === entry.sha256 && await stillPublished(known.url)) {
                entry.url = known.url;
                where = '(on GitHub already)';
            } else {
                entry.url = `https://github.com/${githubRepo}/releases/download/${tag}/${archive}`;
                prepared.archives.push(archivePath);
                where = '(uploading)';
            }
            manifest.components[name] = entry;
            prepared.kept.add(archive);
            console.log(`  ${name.padEnd(7)} ${unchanged ? 'unchanged' : 'new      '} ${megabytes(entry.size).padStart(9)}  ${archive}  ${where}`);
        }
        for (const part of Object.values(previous?.components ?? {})) {
            prepared.kept.add(part.archive);
        }
        const signedText = JSON.stringify(signing.sign(JSON.stringify(manifest, null, 2), keys), null, 2);
        fs.writeFileSync(`${latestFile}.partial`, signedText);
        prepared.manifests.push({ file: latestFile, partial: `${latestFile}.partial`, text: signedText });
    }
    return prepared;
}

/** Puts the signed Mac part lists in place, once their parts are on GitHub or go up with them in a draft. */
function placeManifests(prepared) {
    for (const { file, partial } of prepared.manifests) {
        fs.renameSync(partial, file);
    }
    return prepared.manifests.map(({ file }) => file);
}

/** After the upload: records the archives now on GitHub in `published`, and removes what no Mac release needs. */
function finishMacRelease(prepared, published) {
    for (const file of prepared.archives) {
        published[path.basename(file)] = {
            url: `https://github.com/${githubRepo}/releases/download/${prepared.tag}/${path.basename(file)}`,
            sha256: components.hashFile(file),
        };
    }
    // Mac archives no Mac release refers to any more (the one before stays, for a copy that is fetching it right now)
    for (const file of fs.readdirSync(prepared.archivesDir)) {
        if (file.startsWith('mac-') && !prepared.kept.has(file)) {
            fs.rmSync(path.join(prepared.archivesDir, file), { force: true });
        }
    }
    fs.rmSync(workDir, { recursive: true, force: true });
}

// ------------------------------------------------------------ on its own: add the Mac builds to a published release

function argumentAfter(flag) {
    const at = process.argv.indexOf(flag);
    return at >= 0 ? process.argv[at + 1] : undefined;
}

/** The release to add to, checked to be published and to be the commit this copy is at, with nothing uncommitted. */
function releaseToAddTo() {
    const view = gh(['release', 'view', ...(argumentAfter('--tag') ? [argumentAfter('--tag')] : []), '--repo', githubRepo, '--json', 'tagName,body,isDraft']);
    const release = JSON.parse(view.stdout);
    if (release.isDraft) {
        fail(`${release.tagName} is still a draft: publish it with release.js first`);
    }
    const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    const changed = git(['status', '--porcelain', '--untracked-files=all']).stdout.split('\n').filter((line) => line.trim());
    if (changed.length > 0) {
        fail(`${changed.length} file${changed.length === 1 ? ' is' : 's are'} not committed: the Mac builds must hold what ${release.tagName} holds\n`
            + changed.slice(0, 15).join('\n'));
    }
    const head = git(['rev-parse', 'HEAD']).stdout.trim();
    const tagged = gh(['api', `repos/${githubRepo}/commits/${release.tagName}`, '--jq', '.sha']).stdout.trim();
    if (tagged !== head) {
        fail(`this copy is at ${head.slice(0, 7)}, but ${release.tagName} was made from ${tagged.slice(0, 7)}: check that commit out first`);
    }
    return release;
}

async function main() {
    const releaseDir = path.join(root, 'dist', 'updates');
    const publishedFile = path.join(releaseDir, 'published.json');
    const keys = signing.loadOrCreatePrivateKeys(console.log);
    const access = gh(['api', `repos/${githubRepo}`, '--jq', '.permissions.push'], { quiet: true });
    if (access.status !== 0 || access.stdout.trim() !== 'true') {
        fail(`the GitHub command line (gh) cannot make releases in ${githubRepo}: sign in with "gh auth login" to an account that can`);
    }
    const release = releaseToAddTo();
    const tag = release.tagName;
    const version = tag.replace(/^v/, '');
    const sequence = Date.now();
    console.log(`Adding the Mac builds to ${tag}\n`);

    fs.rmSync(workDir, { recursive: true, force: true });
    const windowsStage = path.join(workDir, 'windows', 'SWU Desktop');
    run('build-package.js', ['--folder-only', '--no-personal-data', '--stage-dir', windowsStage, '--version', version, '--sequence', String(sequence)]);

    const published = fs.existsSync(publishedFile) ? JSON.parse(fs.readFileSync(publishedFile, 'utf8')) : {};
    const prepared = await prepareMacRelease({ windowsStage, tag, version, sequence, keys, published, releaseDir });
    const uploads = [...prepared.archives, ...prepared.downloads];
    const total = uploads.reduce((sum, file) => sum + fs.statSync(file).size, 0);
    console.log(`\nUploading to ${tag}: ${uploads.length} files, ${megabytes(total)} (this takes a while)`);
    gh(['release', 'upload', tag, '--repo', githubRepo, '--clobber', ...uploads]);

    // the signed lists last: a Mac copy that reads one finds every part it names
    const manifests = placeManifests(prepared);
    gh(['release', 'upload', tag, '--repo', githubRepo, '--clobber', ...manifests]);
    gh(['release', 'edit', tag, '--repo', githubRepo, '--notes', notesWithMac(release.body ?? '', tag)]);

    finishMacRelease(prepared, published);
    fs.writeFileSync(`${publishedFile}.partial`, JSON.stringify(published, null, 2));
    fs.renameSync(`${publishedFile}.partial`, publishedFile);
    console.log(`\nThe Mac builds are on https://github.com/${githubRepo}/releases/tag/${tag}`);
}

if (require.main === module) {
    main().catch((error) => {
        console.error(`\nNot released for the Mac: ${error instanceof MacReleaseError ? error.message : error.stack ?? String(error)}`);
        process.exit(1);
    });
}

module.exports = { MacReleaseError, macDownloadLine, prepareMacRelease, placeManifests, finishMacRelease };
