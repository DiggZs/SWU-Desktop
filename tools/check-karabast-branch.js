/* eslint-disable no-console */
// Checks that the branch `karabast` still holds Karabast's files and nothing else, and measures how far SWU Desktop
// has moved away from them. Used by tools\karabast-update.js before each update and by the GitHub checks
// (.github\workflows\checks.yml) on every push.
//
//     tools\node26\node.exe tools\check-karabast-branch.js                (the branch's shape, and the divergence)
//     tools\node26\node.exe tools\check-karabast-branch.js --upstream     (also compare its newest commit with Karabast's)
//     tools\node26\node.exe tools\check-karabast-branch.js --upstream-all (compare every commit on it with Karabast's)
//     tools\node26\node.exe tools\check-karabast-branch.js --summary <file>   (also write the divergence as Markdown)
//
// What is checked on every commit of the branch:
//   - it has at most one parent (nothing is ever merged into the branch) and the branch starts at the repository's
//     first commit, so git's three-way merges see Karabast's previous version of each file;
//   - its top level is exactly engine/ and client/;
//   - it holds none of the folders left out (leftOut below: FFG's card data, which Karabast keeps in its repository
//     and SWU Desktop never does);
//   - its message names the Karabast commit each folder came from, in the repositories below.
// --upstream fetches those Karabast commits from GitHub and checks that each folder is byte for byte that commit's
// files, but for the folders left out: nobody changed the branch by hand.
//
// The divergence is measured from the newest Karabast commit that the commit checked (HEAD) is built on: the Karabast
// files SWU Desktop changes, and how many of them are card files. Each such file is one Karabast may change too, which
// is where updates conflict. Exit code: 0 all good, 1 a problem found.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const vendorBranch = 'karabast';
/** The folders the branch holds and the only repositories they may come from. */
const parts = [
    { folder: 'engine', repo: 'SWU-Karabast/forceteki', branch: 'main' },
    { folder: 'client', repo: 'SWU-Karabast/forceteki-client', branch: 'main' },
];
/**
 * Karabast's folders the branch never takes. engine/card-data/official is FFG's card data (every card's text and
 * stats, written by Karabast's `npm run fetch-cards`): SWU Desktop never holds or ships it, each copy downloads its
 * own from FFG (tools\card-data.js).
 */
const leftOut = ['engine/card-data/official'];
const cardFolder = 'engine/server/game/cards/';

function git(args, { env = {}, allowFail = false } = {}) {
    const result = spawnSync('git', args, {
        cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024,
    });
    if (result.error) {
        throw new Error(`git could not be run (${result.error.message})`);
    }
    if (result.status !== 0 && !allowFail) {
        throw new Error(`git ${args.join(' ')}: ${(result.stderr || result.stdout).trim()}`);
    }
    return allowFail ? result : result.stdout.trim();
}

const succeeds = (args) => git(args, { allowFail: true }).status === 0;
const short = (sha) => sha.slice(0, 7);
const lines = (text) => text.split('\n').filter(Boolean);

/** The branch here, or the one on GitHub when this folder has none (as in the GitHub checks). */
function vendorRef() {
    for (const ref of [`refs/heads/${vendorBranch}`, `refs/remotes/origin/${vendorBranch}`]) {
        if (succeeds(['rev-parse', '--verify', '-q', ref])) {
            return ref;
        }
    }
    throw new Error(`there is no branch ${vendorBranch} (nor origin/${vendorBranch})`);
}

/** The Karabast commits a commit on the branch names: { engine: { repo, sha }, client: { repo, sha } }. */
function recordedCommits(commit) {
    const message = git(['log', '-1', '--format=%B', commit]);
    const found = {};
    for (const match of message.matchAll(/^(engine|client)\/?: (\S+) @ ([0-9a-f]{40})$/gm)) {
        found[match[1]] = { repo: match[2], sha: match[3] };
    }
    return found;
}

/** `tree` (Karabast's files for `part`) as the branch holds it: without the folders left out. */
function vendorTree(part, tree) {
    const inside = leftOut.filter((folder) => folder.startsWith(`${part.folder}/`)).map((folder) => folder.slice(part.folder.length + 1));
    if (inside.length === 0) {
        return git(['rev-parse', tree]);
    }
    // put together in a private index, from stored objects only: no working folder is touched
    const gitDir = path.resolve(root, git(['rev-parse', '--git-common-dir']));
    const env = { GIT_INDEX_FILE: path.join(gitDir, 'karabast-tree-index') };
    try {
        git(['read-tree', '--empty'], { env });
        git(['read-tree', tree], { env });
        git(['rm', '-r', '-f', '--cached', '--quiet', '--ignore-unmatch', '--', ...inside.map((folder) => `:(top)${folder}`)], { env });
        return git(['write-tree'], { env });
    } finally {
        fs.rmSync(env.GIT_INDEX_FILE, { force: true });
    }
}

/** Whether `folder` of `commit` is exactly the files of Karabast's commit `sha` (fetched from GitHub to see), but for the folders left out. */
function matchesUpstream(commit, part, sha) {
    const gitDir = path.resolve(root, git(['rev-parse', '--git-common-dir']));
    const shallowFile = path.join(gitDir, 'shallow');
    const wasShallow = fs.existsSync(shallowFile);
    try {
        git(['fetch', '--quiet', '--no-tags', '--depth=1', `https://github.com/${part.repo}.git`, sha]);
        return vendorTree(part, `${sha}^{tree}`) === git(['rev-parse', `${commit}:${part.folder}`]);
    } finally {
        // Karabast's commits are only read for their files: forget them again, as tools\karabast-update.js does
        fs.rmSync(path.join(gitDir, 'FETCH_HEAD'), { force: true });
        if (!wasShallow) {
            fs.rmSync(shallowFile, { force: true });
        }
    }
}

/** What is wrong with the branch: an empty list when nothing is. */
function checkBranch({ upstream = 'none', head = 'HEAD' } = {}) {
    const ref = vendorRef();
    const problems = [];
    const commits = lines(git(['rev-list', '--parents', ref])).map((line) => line.split(' '));
    const roots = commits.filter((entry) => entry.length === 1).map((entry) => entry[0]);
    if (roots.length !== 1) {
        problems.push(`${ref} has ${roots.length} first commits; it must have one`);
    } else if (!lines(git(['rev-list', '--max-parents=0', head])).includes(roots[0])) {
        problems.push(`${ref} does not start at the repository's first commit (${short(roots[0])})`);
    }
    for (const [commit, ...parents] of commits) {
        const name = `${ref.replace(/^refs\/(heads|remotes)\//, '')} ${short(commit)}`;
        if (parents.length > 1) {
            problems.push(`${name} is a merge: nothing may be merged into the branch`);
        }
        const top = lines(git(['ls-tree', commit])).map((line) => {
            const [info, entryName] = line.split('\t');
            return `${info.split(' ')[1]} ${entryName}`;
        }).sort();
        if (top.join(',') !== 'tree client,tree engine') {
            problems.push(`${name} holds ${top.map((entry) => entry.split(' ')[1]).join(', ')}; it may hold only engine/ and client/`);
        }
        for (const folder of leftOut.filter((folder) => succeeds(['rev-parse', '--verify', '-q', `${commit}:${folder}`]))) {
            problems.push(`${name} holds ${folder}, which the branch never takes`);
        }
        const recorded = recordedCommits(commit);
        for (const part of parts) {
            if (!recorded[part.folder]) {
                problems.push(`${name} does not name the Karabast commit its ${part.folder}/ came from`);
            } else if (recorded[part.folder].repo !== part.repo) {
                problems.push(`${name} says its ${part.folder}/ came from ${recorded[part.folder].repo}, not ${part.repo}`);
            }
        }
    }
    if (problems.length === 0 && upstream !== 'none') {
        const toCompare = upstream === 'all' ? commits.map(([commit]) => commit) : [commits[0][0]];
        for (const commit of toCompare) {
            const recorded = recordedCommits(commit);
            for (const part of parts) {
                if (!matchesUpstream(commit, part, recorded[part.folder].sha)) {
                    problems.push(`${short(commit)}: ${part.folder}/ is not ${part.repo} @ ${short(recorded[part.folder].sha)}; the branch was changed by hand`);
                }
            }
        }
    }
    return problems;
}

/** The Karabast commit `head` is built on (the newest one merged into it). */
function karabastBase(head = 'HEAD') {
    return git(['merge-base', head, vendorRef()]);
}

/** How far `head` has moved away from the Karabast files it is built on. */
function divergence(head = 'HEAD') {
    const base = karabastBase(head);
    const byStatus = { A: 0, M: 0, D: 0 };
    let karabastFilesChanged = 0;
    let cardFilesChanged = 0;
    for (const line of lines(git(['diff', '--no-renames', '--name-status', base, head, '--', ...parts.map((part) => part.folder)]))) {
        const [status, file] = line.split('\t');
        byStatus[status[0]] = (byStatus[status[0]] ?? 0) + 1;
        if (status[0] !== 'A') {
            karabastFilesChanged++;
            if (file.startsWith(cardFolder)) {
                cardFilesChanged++;
            }
        }
    }
    let linesAdded = 0;
    let linesRemoved = 0;
    for (const line of lines(git(['diff', '--no-renames', '--numstat', '--diff-filter=MD', base, head, '--', ...parts.map((part) => part.folder)]))) {
        const [added, removed] = line.split('\t');
        linesAdded += Number(added) || 0;
        linesRemoved += Number(removed) || 0;
    }
    const cardFilesTotal = lines(git(['ls-tree', '-r', '--name-only', base, '--', cardFolder])).length;
    return {
        base,
        karabastFilesChanged,
        karabastFilesDeleted: byStatus.D,
        filesAdded: byStatus.A,
        linesAdded,
        linesRemoved,
        cardFilesChanged,
        cardFilesTotal,
    };
}

/** The files Karabast changed between two of its commits that SWU Desktop has changed too: where an update can clash. */
function sharedChanges(fromKarabast, toKarabast, head = 'HEAD') {
    const theirs = new Set(lines(git(['diff', '--no-renames', '--name-only', fromKarabast, toKarabast])));
    return lines(git(['diff', '--no-renames', '--name-only', '--diff-filter=MD', fromKarabast, head])).filter((file) => theirs.has(file));
}

function divergenceLines(found) {
    return [
        `Built on Karabast commit ${short(found.base)} (${git(['log', '-1', '--format=%s', found.base])}).`,
        '',
        `- Karabast files SWU Desktop changes: ${found.karabastFilesChanged} (+${found.linesAdded} / -${found.linesRemoved} lines)` +
            (found.karabastFilesDeleted ? `, ${found.karabastFilesDeleted} of them deleted` : ''),
        `- of which card files: ${found.cardFilesChanged} of ${found.cardFilesTotal}`,
        `- files SWU Desktop adds in engine/ and client/: ${found.filesAdded}`,
        '',
        'Every Karabast file changed here is one an update can clash on. Offering general changes to Karabast',
        '(and taking them back in through an update) brings the first number down.',
    ];
}

module.exports = { checkBranch, divergence, divergenceLines, karabastBase, sharedChanges, recordedCommits, vendorRef, vendorTree, parts, leftOut };

if (require.main === module) {
    const args = process.argv.slice(2);
    const summaryAt = args.indexOf('--summary');
    try {
        const upstream = args.includes('--upstream-all') ? 'all' : args.includes('--upstream') ? 'tip' : 'none';
        const problems = checkBranch({ upstream });
        const found = divergence();
        const text = [
            '## The karabast branch', '',
            problems.length === 0
                ? `Karabast's files only${upstream === 'none' ? '' : `, the same as Karabast's own commits (${upstream === 'all' ? 'every commit' : 'newest commit'} compared)`}.`
                : 'Problems:',
            ...problems.map((problem) => `- ${problem}`), '',
            '## Divergence from Karabast', '',
            ...divergenceLines(found), '',
        ].join('\n');
        console.log(text);
        if (summaryAt !== -1 && args[summaryAt + 1]) {
            fs.appendFileSync(args[summaryAt + 1], text);
        }
        process.exitCode = problems.length === 0 ? 0 : 1;
    } catch (error) {
        console.error(`Failed: ${error.message}`);
        process.exitCode = 1;
    }
}
