/* eslint-disable no-console */
// Development aid: plays whole games in which every seat is run by the AI, to shake out engine and AI problems.
//
// Start the game server first with the AI also playing the connected client's seat and no pause between moves:
//     BOT_AUTOPLAY_HUMANS=true BOT_ACTION_DELAY_MS=0 npm run dev
// then:
//     node scripts/bot-selfplay.js --games 20 --format twinSuns --players 4
//
// Options: --doubles (2v2: the client and the first AI against the other two), --games N (default 5), --format premier|eternal|twinSuns|... (default premier), --players N (default 2,
// or 4 for twinSuns), --cardPool current|nextSet|unlimited (default by format), --url (default http://localhost:9500),
// --stall seconds without a new game state before a game counts as stuck (default 20), --fixed (same test deck for all),
// --mirror (every AI plays a copy of the client's deck), --difficulty normal|hard (for every AI seat; default: they
// take turns), --maxSeconds per game (default 90), --decks <folder> (play real decklists instead of generated ones:
// every *.json decklist in the folder, or in its <format> subfolder, e.g. ..\tools\bench-decks; game 1 uses the
// first deck, game 2 the second, and so on round; without --mirror the AI seats get the decks that follow it),
// --team <text> (with --decks: only decks whose team or author contains the text).
//
// To set one kind of AI against another, start the server with BOT_AUTOPLAY_DIFFICULTY (and BOT_AUTOPLAY_SEARCH=false for
// an AI without look-ahead) for the client's seat, and pass --difficulty for the AI seats; the summary counts the wins
// of the client's seat ("client") and of the AI seats ("ai").

const { io } = require('socket.io-client');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');

function readArgs() {
    const args = {};
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i++) {
        if (argv[i].startsWith('--')) {
            const key = argv[i].slice(2);
            const next = argv[i + 1];
            if (next == null || next.startsWith('--')) {
                args[key] = true;
            } else {
                args[key] = next;
                i++;
            }
        }
    }
    return args;
}

const args = readArgs();
const format = args.format ?? 'premier';
const url = args.url ?? 'http://localhost:9500';
const games = Number(args.games ?? 5);
// --firstGame N numbers the games from N, which is also where the run starts in the decklists
const firstGame = Number(args.firstGame ?? 1);
const gameMode = args.doubles ? 'doubles' : 'standard';
const players = Number(args.players ?? (format === 'twinSuns' || args.doubles ? 4 : 2));
const cardPool = args.cardPool ?? (format === 'twinSuns' || format === 'fauxSuns' ? 'unlimited' : 'current');
const stallMs = Number(args.stall ?? 20) * 1000;
const maxSeconds = Number(args.maxSeconds ?? 90);
const maxStates = Number(args.maxStates ?? 8000);
const difficulties = ['normal', 'hard'];

/** The decklists of --decks, in file-name order; null without that option. */
function loadDeckPool() {
    if (!args.decks) {
        return null;
    }
    let folder = path.resolve(String(args.decks));
    if (fs.existsSync(path.join(folder, format))) {
        folder = path.join(folder, format);
    }
    const wanted = args.team ? String(args.team).toLowerCase() : null;
    const decks = fs.readdirSync(folder)
        .filter((file) => file.endsWith('.json'))
        .sort()
        .map((file) => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')))
        .filter((deck) => deck?.leader && deck?.base && Array.isArray(deck.deck))
        .filter((deck) => !wanted || `${deck.metadata?.team ?? ''} ${deck.metadata?.author ?? ''}`.toLowerCase().includes(wanted));
    if (decks.length === 0) {
        throw new Error(`No decklists${wanted ? ` for '${args.team}'` : ''} in ${folder}`);
    }
    return decks;
}

const deckPool = loadDeckPool();

/** The deck a seat plays in a game: the client's seat is seat 0. */
async function deckForAsync(gameNumber, seat) {
    if (!deckPool) {
        return await getDeckAsync();
    }
    // each lap through the pool pairs every deck with a different one
    const lap = Math.floor((gameNumber - 1) / deckPool.length);
    return deckPool[(gameNumber - 1 + (seat * (lap + 1))) % deckPool.length];
}

async function getDeckAsync() {
    for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(`${url}/api/test-deck?format=${format}&cardPool=${cardPool}&shuffle=${args.fixed ? 'false' : 'true'}&playable=${args.fixed || args.pile ? 'false' : 'true'}`);
        const body = await response.json();
        if (body.success) {
            return body.deck;
        }
        if (args.fixed) {
            throw new Error(`No test deck: ${body.message}`);
        }
    }
    throw new Error('No legal random test deck after 20 attempts');
}

function flattenMessage(part) {
    if (part == null) {
        return '';
    }
    if (typeof part === 'string' || typeof part === 'number') {
        return String(part);
    }
    if (Array.isArray(part)) {
        return part.map(flattenMessage).join('');
    }
    if (part.message != null) {
        return flattenMessage(part.message);
    }
    return part.name ?? part.text ?? part.label ?? '';
}

function describePrompt(state, playerId) {
    const prompt = state?.players?.[playerId]?.promptState;
    if (!prompt) {
        return 'no prompt';
    }
    const buttons = (prompt.buttons ?? []).map((button) => `${button.text}${button.disabled ? ' (disabled)' : ''}`).join(' | ');
    return `'${prompt.menuTitle}' / '${prompt.promptTitle}' (${prompt.promptType}) buttons: [${buttons}]`;
}

async function playGameAsync(gameNumber) {
    const user = { id: randomUUID(), username: `selfplay ${gameNumber}` };
    const deck = await deckForAsync(gameNumber, 0);
    const deckNames = [deck.metadata?.name];
    const aiOpponents = [];
    for (let i = 0; i < players - 1; i++) {
        const seat = { difficulty: args.difficulty ?? difficulties[(gameNumber + i) % difficulties.length] };
        if (!args.mirror) {
            seat.deck = await deckForAsync(gameNumber, i + 1);
            deckNames.push(seat.deck.metadata?.name);
        }
        aiOpponents.push(seat);
    }
    const deckSummary = deckPool ? ` decks: ${deckNames.join(' v ')}${args.mirror ? ' (mirror)' : ''}` : '';

    const response = await fetch(`${url}/api/create-lobby`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user, deck, isPrivate: true, format, cardPool, gamesToWinMode: 'bestOfOne', lobbyName: `selfplay ${gameNumber}`, playerCount: players, aiOpponents, gameMode }),
    });
    const created = await response.json();
    if (!response.ok || !created.success) {
        return { outcome: 'create-failed', detail: JSON.stringify(created).slice(0, 600) };
    }

    return await new Promise((resolve) => {
        const socket = io(url, {
            path: '/ws',
            query: { user: JSON.stringify(user), lobby: JSON.stringify({ lobbyId: null }), spectator: 'false' },
            transports: ['websocket'],
        });

        let lastState = null;
        const recentMessages = [];
        let stateCount = 0;
        let started = false;
        let readySent = false;
        let stallTimer = null;
        const startedAt = Date.now();

        const finish = (result) => {
            clearTimeout(stallTimer);
            socket.disconnect();
            resolve({ ...result, states: stateCount, seconds: Math.round((Date.now() - startedAt) / 1000), leaders: leaderSummary() + deckSummary });
        };
        const leaderSummary = () => Object.values(lastState?.players ?? {})
            .map((player) => `${player.user?.username ?? player.name}: ${(player.leaders ?? []).map((leader) => leader.name).join(' + ')} (base ${player.base?.damage ?? '?'}/${player.base?.hp ?? '?'} dmg${player.eliminated ? ', eliminated' : ''})`)
            .join('; ');
        const armStallTimer = () => {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(() => {
                finish({
                    outcome: 'stalled',
                    detail: `phase ${lastState?.phase}, round ${lastState?.roundNumber ?? lastState?.round ?? '?'}; my prompt: ${describePrompt(lastState, user.id)}` + '\n    ' + recentMessages.slice(-25).join('\n    '),
                });
            }, stallMs);
        };

        socket.on('connect_error', (error) => finish({ outcome: 'connect-error', detail: String(error) }));
        socket.on('connection_error', (error) => finish({ outcome: 'connection-error', detail: JSON.stringify(error) }));
        socket.on('lobbystate', (lobby) => {
            if (started) {
                return;
            }
            const me = (lobby.users ?? []).find((lobbyUser) => lobbyUser.id === user.id);
            if (me && !me.ready && !readySent) {
                readySent = true;
                socket.emit('lobby', 'setReadyStatus', true);
            } else if (me?.ready && lobby.users.length === players && lobby.users.every((lobbyUser) => lobbyUser.ready)) {
                started = true;
                socket.emit('lobby', 'startGameAsync');
                armStallTimer();
            }
        });
        socket.on('gamestate', (state) => {
            lastState = state;
            stateCount++;
            for (const message of state.newMessages ?? []) {
                recentMessages.push(flattenMessage(message));
            }
            recentMessages.splice(0, Math.max(0, recentMessages.length - 40));
            if (state.winners?.length) {
                // the client's side has won when the client is among the winners: alone, with its Doubles ally, or (Twin Suns)
                // sharing the win with another player it tied with; everybody winning is a draw
                const everybodyWon = state.winners.length >= players;
                const clientWon = !everybodyWon && state.winners.some((winner) => !(/^AI /).test(winner));
                finish({ outcome: 'finished', clientWon, draw: everybodyWon, shared: clientWon && state.winners.length > 1 && gameMode !== 'doubles', detail: `winner(s): ${state.winners.join(', ')} in round ${state.roundNumber ?? state.round ?? '?'}` + (args.verbose ? ['', ...recentMessages.slice(-14)].join(String.fromCharCode(10) + '    ') : '') });
                return;
            }
            if (stateCount > maxStates || Date.now() - startedAt > maxSeconds * 1000) {
                finish({
                    outcome: 'runaway',
                    detail: `phase ${state.phase}; my prompt: ${describePrompt(state, user.id)}` + '\n    ' + recentMessages.join('\n    '),
                });
                return;
            }
            armStallTimer();
        });

        // a lobby that never starts
        stallTimer = setTimeout(() => finish({ outcome: 'never-started', detail: 'the lobby did not start a game' }), stallMs);
    });
}

(async () => {
    const tally = {};
    const wins = {};
    for (let gameNumber = firstGame; gameNumber < firstGame + games; gameNumber++) {
        let result;
        try {
            result = await playGameAsync(gameNumber);
        } catch (error) {
            result = { outcome: 'script-error', detail: error.stack };
        }
        tally[result.outcome] = (tally[result.outcome] ?? 0) + 1;
        if (result.outcome === 'finished') {
            const winner = result.draw ? 'draws' : (result.clientWon ? 'client' : 'ai');
            wins[winner] = (wins[winner] ?? 0) + 1;
            if (result.shared) {
                wins.clientShared = (wins.clientShared ?? 0) + 1;
            }
        }
        console.log(`game ${gameNumber}: ${result.outcome} - ${result.detail} [${result.states ?? 0} states, ${result.seconds ?? 0}s] {${result.leaders ?? ''}}`);
    }
    console.log(`summary (${format}${args.doubles ? ' doubles' : ''}, ${players} players${deckPool ? `, ${deckPool.length} decklists` : ''}): ${JSON.stringify(tally)} wins: ${JSON.stringify(wins)}`);
    process.exit(0);
})();
