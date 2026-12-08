/* eslint-disable no-console */
// Brings Karabast's latest engine and client into SWU Desktop through a "vendor branch".
//
//     tools\karabast-update.cmd             take Karabast's latest and merge it, in a folder of its own
//     tools\karabast-update.cmd --status    only say how far Karabast is ahead
//
// 1. The branch `karabast` holds Karabast's files and nothing else; nothing is ever changed on it here. Each update
//    adds one commit "Karabast @ <date>" with their latest engine (SWU-Karabast/forceteki) and client
//    (SWU-Karabast/forceteki-client), naming the commits they came from. Its first commit is the repository's first
//    commit (Karabast as SWU Desktop started from it).
// 2. That commit is merged into the branch `karabast-update` (made from main) in a folder of its own,
//    %USERPROFILE%\.swu-desktop\karabast-merge. This project folder, the work in it and the running app are never
//    touched. git compares three versions of each file: Karabast's previous one, Karabast's new one and ours. What only
//    one side changed is taken as it is; what both changed is merged, and lines that clash are left marked in that
//    folder ("conflicts") to be resolved there.
// 3. The outcome goes to %USERPROFILE%\.swu-desktop\karabast-update-report.md.
//
// main is never changed here: karabast-update is merged into main once it is built and tested. Nothing is pushed.
// Exit code: 0 up to date or merged cleanly, 2 merged with conflicts (or earlier conflicts still open), 1 failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const home = path.join(os.homedir(), '.swu-desktop');
const mergeDir = path.join(home, 'karabast-merge');
const reportFile = path.join(home, 'karabast-update-report.md');
const vendorBranch = 'karabast';
const updateBranch = 'karabast-update';
const parts = [
    { folder: 'engine', repo: 'SWU-Karabast/forceteki', branch: 'main' },
    { folder: 'client', repo: 'SWU-Karabast/forceteki-client', branch: 'main' },
];
const statusOnly = process.argv.includes('--status');

function git(args, { cwd = root, env = {}, allowFail = false } = {}) {
    const result = spawnSync('git', args, {
        cwd, env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024,
    });
    if (result.error) {
        throw new Error(`git could not be run (${result.error.message})`);
    }
    if (result.status !== 0 && !allowFail) {
        throw new Error(`git ${args.join(' ')}: ${(result.stderr || result.stdout).trim()}`);
    }
    return allowFail ? result : result.stdout.trim();
}

const succeeds = (args, options) => git(args, { ...options, allowFail: true }).status === 0;
const short = (sha) => sha.slice(0, 7);
/** Today on this computer, as 2026-12-09. */
const localDate = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };

/** The Karabast commits a commit on the vendor branch holds: { engine: sha, client: sha }. */
function recordedCommits(commit) {
    const message = git(['log', '-1', '--format=%B', commit]);
    const found = {};
    for (const match of message.matchAll(/^(engine|client)\/?: \S+ @ ([0-9a-f]{40})$/gm)) {
        found[match[1]] = match[2];
    }
    return found;
}

/** The commit Karabast's branch is at now. */
function latestCommit(part) {
    const output = git(['ls-remote', `https://github.com/${part.repo}.git`, `refs/heads/${part.branch}`]);
    const sha = output.split(/\s+/)[0];
    if (!/^[0-9a-f]{40}$/.test(sha ?? '')) {
        throw new Error(`could not read where ${part.repo} is`);
    }
    return sha;
}

/** Karabast's commit titles between two commits, from GitHub (best effort: the GitHub command line may be missing). */
function changesBetween(part, from, to) {
    const result = spawnSync('gh', ['api', `repos/${part.repo}/compare/${from}...${to}`, '--jq', '.commits[] | .commit.message | split("\n")[0]'],
        { encoding: 'utf8', windowsHide: true });
    return result.status === 0 ? result.stdout.trim().split('\n').filter(Boolean) : null;
}

/** Adds a commit to the vendor branch with Karabast's files at `latest`, without touching any working folder. */
function snapshot(previousTip, latest, changed) {
    const gitDir = path.resolve(root, git(['rev-parse', '--git-common-dir']));
    const env = { GIT_INDEX_FILE: path.join(gitDir, 'karabast-update-index') };
    try {
        // the tree is put together from stored objects only (a private index, no working folder): each part is
        // Karabast's new tree if it changed, else the one the branch had
        git(['read-tree', '--empty'], { env });
        for (const part of parts) {
            let tree = `${previousTip}:${part.folder}`;
            if (changed.includes(part)) {
                git(['fetch', '--quiet', '--no-tags', '--depth=1', `https://github.com/${part.repo}.git`, latest[part.folder]]);
                tree = `${latest[part.folder]}^{tree}`;
            }
            git(['read-tree', `--prefix=${part.folder}/`, tree], { env });
        }
        const tree = git(['write-tree'], { env });
        const date = localDate();
        const message = [`Karabast @ ${date}`, '',
            ...parts.map((part) => `${part.folder}/: ${part.repo} @ ${latest[part.folder]}`), '',
            'Karabast\'s files only, unchanged (MIT licensed). Merged into SWU Desktop through the branch karabast-update.'].join('\n');
        const commit = git(['commit-tree', tree, '-p', previousTip, '-m', message]);
        git(['update-ref', `refs/heads/${vendorBranch}`, commit, previousTip]);
        return commit;
    } finally {
        fs.rmSync(env.GIT_INDEX_FILE, { force: true });
        // the fetched Karabast commits are only read for their files: forget them, so this repository never holds
        // Karabast's history (they are pruned in time like any unreferenced object)
        fs.rmSync(path.join(gitDir, 'FETCH_HEAD'), { force: true });
        fs.rmSync(path.join(gitDir, 'shallow'), { force: true });
    }
}

/** The merge folder on karabast-update, made from main when the last update has been merged into main. */
function prepareMergeFolder() {
    if (!succeeds(['rev-parse', '--verify', '-q', `refs/heads/${updateBranch}`])) {
        git(['branch', updateBranch, 'main']);
    }
    if (!fs.existsSync(path.join(mergeDir, '.git'))) {
        git(['worktree', 'prune']);
        fs.mkdirSync(home, { recursive: true });
        git(['worktree', 'add', '--quiet', mergeDir, updateBranch]);
    }
    if (fs.existsSync(path.join(path.resolve(mergeDir, git(['rev-parse', '--git-dir'], { cwd: mergeDir })), 'MERGE_HEAD'))) {
        return 'conflicts';
    }
    if (git(['status', '--porcelain', '--untracked-files=no'], { cwd: mergeDir }) !== '') {
        return 'changed';
    }
    if (succeeds(['merge-base', '--is-ancestor', updateBranch, 'main'])) {
        // the last update is in main (or there was none): start again from main
        git(['merge', '--quiet', '--ff-only', 'main'], { cwd: mergeDir });
    }
    return 'ready';
}

function writeReport(lines) {
    fs.mkdirSync(home, { recursive: true });
    const text = [`# Karabast update, ${new Date().toLocaleString()}`, '', ...lines, ''].join('\n');
    fs.writeFileSync(reportFile, text);
    console.log(`\n${text}\nReport: ${reportFile}`);
}

function main() {
    if (!succeeds(['rev-parse', '--verify', '-q', 'refs/heads/main'])) {
        throw new Error('this folder has no main branch');
    }
    if (!succeeds(['rev-parse', '--verify', '-q', `refs/heads/${vendorBranch}`])) {
        const first = git(['rev-list', '--max-parents=0', 'main']).split('\n');
        if (first.length !== 1 || !recordedCommits(first[0]).engine) {
            throw new Error('the repository\'s first commit is not Karabast\'s files: cannot start the karabast branch');
        }
        git(['branch', vendorBranch, first[0]]);
        console.log(`Started the branch ${vendorBranch} at the repository's first commit (${short(first[0])})`);
    }

    const tip = git(['rev-parse', `refs/heads/${vendorBranch}`]);
    const recorded = recordedCommits(tip);
    const latest = Object.fromEntries(parts.map((part) => [part.folder, latestCommit(part)]));
    const changed = parts.filter((part) => recorded[part.folder] !== latest[part.folder]);
    const lines = [];
    for (const part of parts) {
        const titles = changed.includes(part) ? changesBetween(part, recorded[part.folder], latest[part.folder]) : [];
        lines.push(`## ${part.folder}/ (${part.repo})`, '',
            changed.includes(part)
                ? `${short(recorded[part.folder])} -> ${short(latest[part.folder])}${titles ? `, ${titles.length} commits:` : ''}`
                : `Up to date at ${short(latest[part.folder])}.`);
        for (const title of titles ?? []) {
            lines.push(`- ${title}`);
        }
        lines.push('');
    }
    if (statusOnly) {
        writeReport([...lines, changed.length ? 'Not merged (--status).' : 'Nothing to take.']);
        return 0;
    }

    let vendorTip = tip;
    if (changed.length > 0) {
        vendorTip = snapshot(tip, latest, changed);
        lines.push(`Karabast's new files are on the branch ${vendorBranch} (${short(vendorTip)}).`, '');
    }
    if (succeeds(['merge-base', '--is-ancestor', vendorTip, 'main'])) {
        writeReport([...lines, 'SWU Desktop already has these: nothing to merge.']);
        return 0;
    }

    const state = prepareMergeFolder();
    if (state === 'conflicts' || state === 'changed') {
        const open = git(['diff', '--name-only', '--diff-filter=U'], { cwd: mergeDir }).split('\n').filter(Boolean);
        writeReport([...lines, `Not merged: the merge folder (${mergeDir}) still has ${state === 'conflicts'
            ? `the last update's conflicts open (${open.length} files)` : 'changes that are not committed'}. Finish those first.`,
        ...open.map((file) => `- ${file}`)]);
        return 2;
    }
    if (succeeds(['merge-base', '--is-ancestor', vendorTip, updateBranch])) {
        writeReport([...lines, `Already merged on ${updateBranch}, waiting to be built, tested and merged into main.`]);
        return 0;
    }

    const merged = git(['merge', '--no-ff', '--no-edit', '-m', `Merge Karabast @ ${localDate()}`, vendorTip],
        { cwd: mergeDir, allowFail: true });
    const conflicts = git(['diff', '--name-only', '--diff-filter=U'], { cwd: mergeDir }).split('\n').filter(Boolean);
    if (merged.status === 0) {
        const stat = git(['diff', '--shortstat', 'HEAD~1', 'HEAD'], { cwd: mergeDir });
        writeReport([...lines, `Merged cleanly on ${updateBranch} in ${mergeDir} (${stat}).`,
            'Next: build the engine and the interface there, run the tests, then merge karabast-update into main.']);
        return 0;
    }
    if (conflicts.length === 0) {
        throw new Error(`the merge failed: ${(merged.stderr || merged.stdout).trim()}`);
    }
    writeReport([...lines, `Merged on ${updateBranch} in ${mergeDir} with ${conflicts.length} files to resolve (both sides changed the same lines):`,
        ...conflicts.map((file) => `- ${file}`), '',
        'Resolve them there (keep SWU Desktop\'s changes and take Karabast\'s), `git add` each, then `git commit`.']);
    return 2;
}

try {
    process.exitCode = main();
} catch (error) {
    writeReport([`Failed: ${error.message}`]);
    process.exitCode = 1;
}
