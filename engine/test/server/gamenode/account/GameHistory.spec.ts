import fs from 'fs';
import os from 'os';
import path from 'path';
import { GameHistoryResult, GameHistoryStore, getGameHistoryStore, maxHistoryEntries } from '../../../../server/gamenode/history/GameHistoryStore';
import type { IGameHistoryEntry } from '../../../../server/gamenode/history/GameHistoryStore';
import { UndoMode } from '../../../../server/game/core/snapshot/SnapshotManager';
import { serverIntegration } from '../../../helpers/server/ServerIntegrationHelper';

const historyDir = path.join(os.tmpdir(), `swu-game-history-spec-${process.pid}`);

function entry(gameId: string, result = GameHistoryResult.Win): IGameHistoryEntry {
    return {
        gameId,
        finishedAt: '2026-12-06T10:00:00.000Z',
        format: 'premier',
        players: 2,
        doubles: false,
        result,
        rounds: 6,
        durationSeconds: 600,
        deck: { name: 'My deck', leaders: ['Leader'], base: 'Base' },
        others: [],
    };
}

describe('Game history', function() {
    describe('the store', function() {
        let dir: string;
        let store: GameHistoryStore;

        beforeEach(function() {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swu-game-history-store-'));
            store = new GameHistoryStore(dir);
        });

        afterEach(function() {
            fs.rmSync(dir, { recursive: true, force: true });
        });

        it('keeps each player\'s games apart, newest first, and a replayed game once', function() {
            store.record('user-1', entry('game-1'));
            store.record('user-1', entry('game-2'));
            store.record('user-2', entry('game-3'));
            store.record('user-1', entry('game-1', GameHistoryResult.Loss));

            expect(store.list('user-1').map((game) => [game.gameId, game.result])).toEqual([['game-1', 'loss'], ['game-2', 'win']]);
            expect(store.list('user-2').map((game) => game.gameId)).toEqual(['game-3']);
            expect(store.list('nobody')).toEqual([]);
        });

        it('removes one game, or all of a player\'s games', function() {
            store.record('user-1', entry('game-1'));
            store.record('user-1', entry('game-2'));

            expect(store.remove('user-1', 'game-1')).toBeTrue();
            expect(store.remove('user-1', 'game-1')).toBeFalse();
            expect(store.list('user-1').map((game) => game.gameId)).toEqual(['game-2']);

            store.clear('user-1');
            expect(store.list('user-1')).toEqual([]);
        });

        it('drops the oldest games past the most it keeps', function() {
            fs.writeFileSync(path.join(dir, 'user-1.json'), JSON.stringify(Array.from({ length: maxHistoryEntries }, (_, i) => entry(`old-${i}`))));
            store.record('user-1', entry('new'));

            const games = store.list('user-1');
            expect(games.length).toBe(maxHistoryEntries);
            expect(games[0].gameId).toBe('new');
            expect(games.some((game) => game.gameId === `old-${maxHistoryEntries - 1}`)).toBeFalse();
        });

        it('is off in tests and on engines whose AI plays every seat, unless asked for', function() {
            const saved = { GAME_HISTORY: process.env.GAME_HISTORY, BOT_AUTOPLAY_HUMANS: process.env.BOT_AUTOPLAY_HUMANS, NODE_ENV: process.env.NODE_ENV };
            try {
                delete process.env.GAME_HISTORY;
                expect(getGameHistoryStore()).withContext('in tests')
                    .toBeNull();

                process.env.NODE_ENV = 'development';
                process.env.BOT_AUTOPLAY_HUMANS = 'true';
                expect(getGameHistoryStore()).withContext('AI playing every seat')
                    .toBeNull();

                delete process.env.BOT_AUTOPLAY_HUMANS;
                expect(getGameHistoryStore()).withContext('the app').not.toBeNull();

                process.env.GAME_HISTORY = 'false';
                expect(getGameHistoryStore()).withContext('turned off')
                    .toBeNull();
            } finally {
                // assigning undefined to process.env would store the string 'undefined'
                for (const [name, value] of Object.entries(saved)) {
                    if (value === undefined) {
                        Reflect.deleteProperty(process.env, name);
                    } else {
                        process.env[name] = value;
                    }
                }
            }
        });

        it('makes any player id safe as a file name', function() {
            store.record('../../escape', entry('game-1'));
            expect(fs.readdirSync(dir)).toEqual(['______escape.json']);
            expect(store.list('../../escape').length).toBe(1);
        });
    });

    describe('recorded by the server', function() {
        serverIntegration(function(contextRef) {
            afterAll(function() {
                fs.rmSync(historyDir, { recursive: true, force: true });
            });

            it('records a finished game for each player, from their own side, and takes it back when undone', async function() {
                const { harness } = contextRef;
                const { player1, player2 } = await harness.startScriptedGameAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'], leader: 'darth-vader#dark-lord-of-the-sith', base: 'kestro-city' },
                    player2: { base: { card: 'administrators-tower', damage: 27 }, leader: 'luke-skywalker#faithful-friend' },
                }, { undoMode: UndoMode.Free });

                const attackAsync = async () => {
                    await player1.clickCardAsync(player1.cardNamed('Wampa').uuid);
                    await player1.clickCardAsync(player1.cardNamed('Administrator\'s Tower', player2).uuid);
                };
                const listAsync = async (client: typeof player1) => (await client.requestAsync('post', '/api/game-history/list')).body.games;

                await attackAsync();
                expect((await listAsync(player1)).length).toBe(1);

                // undone past its end: the game is being played again, so it is not in anyone's history
                await player1.quickUndoAsync();
                expect(await listAsync(player1)).toEqual([]);
                expect(await listAsync(player2)).toEqual([]);

                // finished again: recorded once
                await attackAsync();
                const winnerGames = await listAsync(player1);
                const loserGames = await listAsync(player2);
                expect(winnerGames.length).toBe(1);
                expect(winnerGames[0]).toEqual(jasmine.objectContaining({ result: 'win', players: 2, doubles: false }));
                expect(winnerGames[0].deck.leaders).toEqual(['Darth Vader, Dark Lord of the Sith']);
                expect(winnerGames[0].deck.base).toBe('Kestro City');
                expect(winnerGames[0].others).toEqual([jasmine.objectContaining({
                    leaders: ['Luke Skywalker, Faithful Friend'], base: 'Administrator\'s Tower', ally: false,
                })]);
                expect('difficulty' in winnerGames[0].others[0]).withContext('a person has no AI level')
                    .toBeFalse();
                expect(loserGames.map((game) => game.result)).toEqual(['loss']);
                expect(loserGames[0].gameId).toBe(winnerGames[0].gameId);

                // a person's games are their own
                const deletedByOther = await player2.requestAsync('post', '/api/game-history/delete', { gameId: 'no-such-game' });
                expect(deletedByOther.status).toBe(404);

                const deleted = await player1.requestAsync('post', '/api/game-history/delete', { gameId: winnerGames[0].gameId });
                expect(deleted.body).toEqual({ success: true });
                expect(await listAsync(player1)).toEqual([]);
                expect((await listAsync(player2)).length).toBe(1);

                await player2.requestAsync('post', '/api/game-history/clear');
                expect(await listAsync(player2)).toEqual([]);
            });

            it('records the game of a player who leaves it, which concedes it', async function() {
                const { player1, player2 } = await contextRef.harness.startScriptedGameAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'] },
                    player2: { groundArena: ['battlefield-marine'] },
                });

                await player2.manualDisconnectAsync();

                const leaverGames = (await player2.requestAsync('post', '/api/game-history/list')).body.games;
                const stayerGames = (await player1.requestAsync('post', '/api/game-history/list')).body.games;
                expect(leaverGames.map((game) => game.result)).toEqual(['loss']);
                expect(stayerGames.map((game) => game.result)).toEqual(['win']);
            });
        }, { env: { GAME_HISTORY: 'true', GAME_HISTORY_DIR: historyDir } });
    });
});
