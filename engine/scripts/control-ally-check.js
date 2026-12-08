/* eslint-disable no-console */
// Development aid: a Doubles game in which this client plays both seats of its team (controlAlly), answering every
// prompt with the first thing the server offers. Checks that the server shows whichever seat has to act and applies
// the client's commands to it. Run against a server WITHOUT BOT_AUTOPLAY_HUMANS:
//     node scripts/control-ally-check.js --url http://localhost:9511 [--states 600]

const { io } = require('socket.io-client');
const { randomUUID } = require('crypto');

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const url = arg('url', 'http://localhost:9511');
const maxStates = Number(arg('states', 600));

async function getDeckAsync() {
    for (let attempt = 0; attempt < 20; attempt++) {
        const body = await (await fetch(`${url}/api/test-deck?format=premier&cardPool=current&shuffle=true`)).json();
        if (body.success) {
            return body.deck;
        }
    }
    throw new Error('no test deck');
}

function selectableCards(node, found = []) {
    if (Array.isArray(node)) {
        node.forEach((item) => selectableCards(item, found));
    } else if (node && typeof node === 'object') {
        if (node.selectable === true && typeof node.uuid === 'string') {
            found.push(node);
        }
        Object.values(node).forEach((value) => selectableCards(value, found));
    }
    return found;
}

async function mainAsync() {
    const user = { id: randomUUID(), username: 'both-seats' };
    const aiOpponents = [];
    for (let i = 0; i < 3; i++) {
        aiOpponents.push({ difficulty: 'medium', deck: await getDeckAsync() });
    }
    const created = await (await fetch(`${url}/api/create-lobby`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user, deck: await getDeckAsync(), isPrivate: true, format: 'premier', cardPool: 'current', gamesToWinMode: 'bestOfOne', lobbyName: 'both seats', playerCount: 4, aiOpponents, gameMode: 'doubles', controlAlly: true }),
    })).json();
    if (!created.success) {
        throw new Error(`create failed: ${JSON.stringify(created).slice(0, 400)}`);
    }

    const socket = io(url, { path: '/ws', query: { user: JSON.stringify(user), lobby: JSON.stringify({ lobbyId: null }), spectator: 'false' }, transports: ['websocket'] });
    const stats = { states: 0, viewSeats: {}, commandsBySeat: {}, rejections: 0, seatSwitches: 0, handoffs: 0, prompts: {} };
    let lastView = null;
    let lastKey = null;
    let repeat = 0;
    let started = false;
    let readySent = false;
    let stall = null;
    let lobbyUsers = [];

    const finish = (outcome, state) => {
        clearTimeout(stall);
        socket.disconnect();
        const names = Object.fromEntries(Object.entries(state?.players ?? {}).map(([id, player]) => [id, player.user?.username ?? player.name]));
        const byName = (record) => Object.fromEntries(Object.entries(record).map(([id, count]) => [names[id] ?? id, count]));
        if (outcome === 'stalled') {
            for (const [id, player] of Object.entries(state?.players ?? {})) {
                const prompt = player.promptState ?? {};
                console.log(`  ${names[id]}${id === state.viewAsPlayerId ? ' (shown)' : ''}: '${prompt.menuTitle}' / '${prompt.promptTitle}' type ${prompt.promptType} buttons [${(prompt.buttons ?? []).map((b) => b.text + (b.disabled ? ' (disabled)' : '')).join(' | ')}] selectable ${selectableCards(state.players).length} dropdown ${JSON.stringify(prompt.dropdownListOptions ?? prompt.perCardButtons ?? null)?.slice(0, 200)} distribute ${JSON.stringify(prompt.distributeAmongTargets ?? null)?.slice(0, 200)} active ${player.isActionPhaseActivePlayer}`);
            }
        }
        console.log(JSON.stringify({ outcome, states: stats.states, phase: state?.phase, round: state?.roundNumber, winners: state?.winners, viewSeats: byName(stats.viewSeats), commandsBySeat: byName(stats.commandsBySeat), seatSwitches: stats.seatSwitches, handoffs: stats.handoffs, rejections: stats.rejections, lobbyUsers, bases: Object.values(state?.players ?? {}).map((player) => `${player.user?.username}: ${player.base?.damage}/${player.base?.hp}`), prompts: stats.prompts }, null, 1));
        process.exit(outcome === 'stalled' || stats.rejections > 0 ? 1 : 0);
    };

    socket.on('commandRejected', () => stats.rejections++);
    socket.on('lobbystate', (lobby) => {
        lobbyUsers = (lobby.users ?? []).map((lobbyUser) => `${lobbyUser.username}${lobbyUser.isBot ? ' [bot]' : ''}${lobbyUser.controlledByUserId ? ' [played by creator]' : ''}${lobbyUser.ready ? ' ready' : ''}`);
        if (started) {
            return;
        }
        const me = (lobby.users ?? []).find((lobbyUser) => lobbyUser.id === user.id);
        if (me && !me.ready && !readySent) {
            readySent = true;
            socket.emit('lobby', 'setReadyStatus', true);
        } else if (me?.ready && lobby.users.length === 4 && lobby.users.every((lobbyUser) => lobbyUser.ready)) {
            started = true;
            socket.emit('lobby', 'startGameAsync');
        }
    });

    socket.on('gamestate', (state) => {
        stats.states++;
        clearTimeout(stall);
        if (state.winners?.length || stats.states >= maxStates) {
            return finish(state.winners?.length ? 'finished' : 'state-limit', state);
        }
        stall = setTimeout(() => finish('stalled', state), 15000);

        const view = state.viewAsPlayerId;
        if (!view) {
            return finish('no-viewAsPlayerId', state);
        }
        stats.viewSeats[view] = (stats.viewSeats[view] ?? 0) + 1;
        if (lastView && lastView !== view) {
            stats.seatSwitches++;
        }
        lastView = view;

        const prompt = state.players[view]?.promptState;
        const buttons = (prompt?.buttons ?? []).filter((button) => !button.disabled);
        const cards = selectableCards(state.players).concat(selectableCards(state.spaceArena ?? []), selectableCards(state.groundArena ?? []));
        if (!prompt || (buttons.length === 0 && cards.length === 0)) {
            return; // waiting for someone else
        }
        stats.prompts[prompt.promptType ?? '?'] = (stats.prompts[prompt.promptType ?? '?'] ?? 0) + 1;

        // the same prompt again means the last answer did nothing: try the next option
        const key = `${view}|${prompt.promptUuid}|${buttons.map((button) => button.text).join(',')}|${cards.length}`;
        repeat = key === lastKey ? repeat + 1 : 0;
        lastKey = key;

        const send = (...message) => {
            stats.commandsBySeat[view] = (stats.commandsBySeat[view] ?? 0) + 1;
            socket.emit('game', ...message);
        };
        const button = (text) => buttons.find((candidate) => candidate.text === text);
        const click = (candidate) => send(candidate.command, candidate.arg, candidate.uuid);

        const handoff = button('Teammate Acts');
        if (handoff && stats.states % 5 === 0) {
            stats.handoffs++;
            return click(handoff);
        }
        const options = [...cards.map((card) => () => send('cardClicked', card.uuid)), ...buttons.filter((candidate) => candidate !== handoff).map((candidate) => () => click(candidate))];
        if (options.length === 0) {
            return click(handoff);
        }

        // prefer finishing a selection once something is chosen
        const done = button('Done');
        if (done && repeat === 0 && cards.some((card) => card.selected)) {
            return click(done);
        }
        return options[repeat % options.length]();
    });
}

mainAsync().catch((error) => {
    console.error(error);
    process.exit(1);
});
