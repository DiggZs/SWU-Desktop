const { Contract } = require('../../server/game/core/utils/Contract');
const { SwuGameFormat, SwuGameMode, DeployType } = require('../../server/game/core/Constants.js');
const Util = require('./Util.js');
const DeckBuilder = require('./DeckBuilder.js');
const GameFlowWrapper = require('./GameFlowWrapper.js');
const fs = require('fs');
const { UnitTestCardDataGetter } = require('../../server/utils/cardData/UnitTestCardDataGetter');
const { UndoMode } = require('../../server/game/core/snapshot/SnapshotManager');
const { StateWatcherLibrary } = require('../../server/game/stateWatchers/StateWatcherLibrary');

class GameStateBuilder {
    constructor() {
        // SWU Desktop: the app reads the card data it downloaded from FFG (tools/card-data.js); tests read test/json
        const directory = process.env.SWU_CARD_DATA_DIR || 'test/json';
        if (!fs.existsSync(directory)) {
            throw new TestSetupError(`Json card definitions folder ${directory} not found, please run 'npm run generate-cards'`);
        }

        this.proxiedGameFlowWrapperMethods = [
            'advancePhases',
            'allPlayersInInitiativeOrder',
            'getAllNonLeaderCardTitles',
            'getPlayableCardTitles',
            'getTraitNames',
            'getChatLog',
            'getChatLogs',
            'getAnimationRecords',
            'getPromptedPlayer',
            'keepStartingHand',
            'moveToNextActionPhase',
            'moveToRegroupPhase',
            'nextPhase',
            'selectInitiativePlayer',
            'setDamage',
            'readyCard',
            'exhaustCard',
            'skipSetupPhase',
            'startGameAsync'
        ];

        this.cardDataGetter = new UnitTestCardDataGetter(directory);
        this.deckBuilder = new DeckBuilder(this.cardDataGetter);
    }

    /**
     * @param {SwuSetupTestOptions} setupTestOptions
     * @param {import('../../server/utils/cardData/CardDataGetter').CardDataGetter} cardDataGetter
     * @param {any} router
     * @param {PlayerInfo} player1Info
     * @param {PlayerInfo} player2Info
     * @param {UndoMode} undoMode
     * @param {ReadonlySet<string>} [legalCardTitles] restricts "name a card" options; all titles when omitted
     * @returns {Game}
     */
    async setUpTestGameAsync(setupTestOptions, cardDataGetter, router, player1Info, player2Info, undoMode, legalCardTitles = undefined, liveGameOptions = undefined) {
        const gameFlowWrapper = new GameFlowWrapper(
            cardDataGetter,
            router,
            { id: player1Info.id, username: player1Info.username },
            { id: player2Info.id, username: player2Info.username },
            undoMode,
            legalCardTitles,
            liveGameOptions
        );

        const testContext = {};
        this.attachTestInfoToObj(testContext, gameFlowWrapper, player1Info.username, player2Info.username);
        await this.setupGameStateAsync(testContext, setupTestOptions);

        return gameFlowWrapper.game;
    }

    /**
     * Builds a private copy of a game for an AI player to try its moves on (see `BotSandbox` in the server). The board
     * comes from `setupOptions`, as for a test game; `position` then puts the copy at the same point of the round as the
     * game it was made from, which a board description does not record.
     * @param {SwuSetupTestOptions} setupOptions
     * @param {import('../../server/utils/cardData/CardDataGetter').CardDataGetter} cardDataGetter
     * @param {any} router
     * @param {PlayerInfo[]} playerInfos the players in seat order
     * @param {{ activePlayerId: string, roundNumber: number, isInitiativeClaimed: boolean, initiativePlayerId: string | null,
     *   passedPlayerIds: string[], prevPlayerPassed: boolean, consecutivePassCount: number,
     *   planCounterPlayerId?: string | null, blastCounterPlayerId?: string | null, eliminatedPlayerIds?: string[],
     *   endsAtEndOfPhase?: boolean, teammateHandoffs?: number,
     *   pilotLeaders?: { playerId: string, leader: string, arena: string, vehicle: string, nth: number }[] }} position
     * @returns {Game}
     */
    async setUpSimulationGameAsync(setupOptions, cardDataGetter, router, playerInfos, position) {
        const [player1Info, player2Info, ...additionalPlayerInfos] = playerInfos;
        const gameFlowWrapper = new GameFlowWrapper(cardDataGetter, router, player1Info, player2Info, UndoMode.Free, undefined, undefined, additionalPlayerInfos);
        const game = gameFlowWrapper.game;
        game.isSimulation = true;

        // A unit's damage is put on it once everything is on the table. A unit that is only alive thanks to another card
        // (its upgrade, a leader, another player's unit) would otherwise be found defeated half-way through the setup.
        const deferredDamage = [];
        playerInfos.forEach((playerInfo, index) => {
            const playerOptions = setupOptions[`player${index + 1}`];
            for (const arena of ['groundArena', 'spaceArena']) {
                const countByName = {};
                for (const entry of playerOptions?.[arena] ?? []) {
                    const name = typeof entry === 'string' ? entry : entry.card;
                    countByName[name] = (countByName[name] ?? 0) + 1;
                    if (typeof entry !== 'string' && entry.damage) {
                        deferredDamage.push({ playerId: playerInfo.id, arena, name, nth: countByName[name], damage: entry.damage });
                        delete entry.damage;
                    }
                }
            }
        });

        // The same goes for a unit that a constant ability leaves without HP until the card that makes up for it is on
        // the table too: while the board is laid out no unit is defeated for having no HP (there is no event window to
        // defeat it in either).
        const addSubwindowEvents = game.addSubwindowEvents;
        game.addSubwindowEvents = function (events) {
            if (this.currentEventWindow) {
                addSubwindowEvents.call(this, events);
            }
        };
        const stopDefeatsOfSetup = () => {
            game.addSubwindowEvents = addSubwindowEvents;
            for (const unit of [...game.groundArena.getCards(), ...game.spaceArena.getCards()]) {
                if (unit._pendingDefeat === true) {
                    unit._pendingDefeat = false;
                }
            }
        };

        const context = {};
        this.attachTestInfoToObj(context, gameFlowWrapper, ...playerInfos.map((playerInfo) => playerInfo.username));
        for (const playerWrapper of context.allPlayers ?? []) {
            // a unit of the game being copied may have been moved to the other arena
            playerWrapper.allowUnitsInEitherArena = true;
        }
        await this.setupGameStateAsync(context, setupOptions);

        /**
         * The nth unit called `name` that `playerId` controls in `arena`, in the order they were set up. The player's own
         * leaders are not among them; a unit that an upgrade has made a leader unit (The Darksaber, a leader as its
         * Pilot) is.
         */
        const unitInPlay = (playerId, arena, name, nth) => {
            const player = game.getPlayerById(playerId);
            const deckLeaders = player.getAllDeckLeaders();
            return game[arena]
                .getCards({ controller: player })
                .filter((card) => card.internalName === name && card.isUnit() && !deckLeaders.includes(card))[nth - 1];
        };

        // leaders that are in play as the Pilot of a vehicle (a board description has no way of saying that)
        for (const pilot of position.pilotLeaders ?? []) {
            const player = game.getPlayerById(pilot.playerId);
            const leader = player.getAllDeckLeaders().find((card) => card.internalName === pilot.leader);
            const vehicle = unitInPlay(pilot.playerId, pilot.arena, pilot.vehicle, pilot.nth);
            Contract.assertTrue(!!leader && !!vehicle, `No vehicle ${pilot.vehicle} for the leader ${pilot.leader} to be the Pilot of`);
            leader.deploy({ type: DeployType.LeaderUpgrade, parentCard: vehicle });
            for (const ability of leader.getActionAbilities().filter((candidate) => candidate.getTitle().includes('Deploy'))) {
                ability.limit?.increment(player);
            }
        }

        // Every unit of the game being copied is alive. One that would not be in the copy owes its HP to an effect that
        // lasts for the phase or the round, which a board description does not record: it is left with 1 HP.
        Util.refreshGameState(game);
        for (const item of deferredDamage) {
            const unit = unitInPlay(item.playerId, item.arena, item.name, item.nth);
            if (unit) {
                unit.damage = Math.max(0, Math.min(item.damage, unit.getHp() - 1));
            }
        }

        const activePlayer = game.getPlayerById(position.activePlayerId);
        game.state.roundNumber = position.roundNumber;
        game.isInitiativeClaimed = position.isInitiativeClaimed;
        if (position.initiativePlayerId) {
            game.initiativePlayer = game.getPlayerById(position.initiativePlayerId);
        }
        for (const player of game.getPlayers()) {
            player.passedActionPhase = position.passedPlayerIds.includes(player.id);
        }
        game.prevActionPhasePlayerPassed = position.prevPlayerPassed;
        game.consecutivePassCount = position.consecutivePassCount;

        // Twin Suns: the counters already taken this round, and the players already out of the game
        if (game.isCounterFormat) {
            const planPlayer = position.planCounterPlayerId ? game.getPlayerById(position.planCounterPlayerId) : null;
            const blastPlayer = position.blastCounterPlayerId ? game.getPlayerById(position.blastCounterPlayerId) : null;
            game.isPlanCounterClaimed = !!planPlayer;
            game.planCounterClaimedByPlayer = planPlayer;
            game.isBlastCounterClaimed = !!blastPlayer;
            game.blastCounterClaimedByPlayer = blastPlayer;
        }
        for (const playerId of position.eliminatedPlayerIds ?? []) {
            const player = game.getPlayerById(playerId);
            player.eliminated = true;
            player.passedActionPhase = true;
        }
        if (position.endsAtEndOfPhase != null) {
            game.endsAtEndOfPhase = position.endsAtEndOfPhase;
        }

        // Doubles: how often the acting team has already handed its action over
        if (game.isDoubles) {
            game.state.teammateHandoffs = position.teammateHandoffs ?? 0;
            game.state.teammateHandoffPending = false;
        }

        game.actionPhaseActivePlayer = activePlayer;
        if (game.currentActionWindow) {
            game.currentActionWindow.activePlayer = activePlayer;
            game.currentActionWindow.prevPlayerPassed = position.prevPlayerPassed;
        }
        Util.refreshGameState(game);

        // a unit that is still without HP (what kept it alive is not in the copy) is defeated by the copy's first step
        stopDefeatsOfSetup();

        // the snapshots the copy is rolled back to must hold the position set above
        game.snapshotManager.clearAllSnapshots();
        game.snapshotManager.moveToNextTimepoint('startOfPhase');
        game.snapshotManager.takeSnapshot({ type: 'phase', phaseName: game.currentPhase });
        game.snapshotManager.moveToNextTimepoint('action');
        game.snapshotManager.takeSnapshot({ type: 'action', playerId: activePlayer.id });

        // the action window in the pipeline was opened for whoever the board description gave the initiative: going
        // back to the snapshot just taken opens a new one, with its prompts, for the position set above
        const snapshotId = game.takeManualSnapshot(activePlayer);
        Contract.assertTrue(
            game.rollbackForSimulation({ type: 'manual', playerId: activePlayer.id, snapshotId }),
            'The simulation game could not be put at the start of the action of its active player'
        );

        return game;
    }

    /**
     * @param {any} toObj
     * @param {GameFlowWrapper} gameFlowWrapper
     * @param {string} player1Name
     * @param {string} player2Name
     * @param {string[]} additionalPlayerNames the names of players 3 and 4 of a multiplayer game, in seat order
     */
    attachTestInfoToObj(toObj, gameFlowWrapper, player1Name, player2Name, ...additionalPlayerNames) {
        const game = gameFlowWrapper.game;
        const playerNames = [player1Name, player2Name, ...additionalPlayerNames];

        toObj.game = game;
        toObj.allPlayers = gameFlowWrapper.allPlayers;
        for (let seat = 1; seat <= 4; seat++) {
            const playerName = playerNames[seat - 1];
            toObj[`player${seat}Object`] = playerName ? game.getPlayerByName(playerName) : null;
            toObj[`player${seat}`] = playerName ? gameFlowWrapper.allPlayers[seat - 1] : null;
            toObj[`player${seat}Name`] = playerName ?? null;
        }

        // attach the game flow wrapper methods directly to the object so they can be called like e.g. 'toObj.setDamage()`
        this.proxiedGameFlowWrapperMethods.forEach((method) => {
            toObj[method] = (...args) => gameFlowWrapper[method].apply(gameFlowWrapper, args);
        });
    }

    /**
     * @param {SwuTestContext} context
     * @param {SwuSetupTestOptions} options
     */
    async setupGameStateAsync(context, options = {}) {
        // the game has as many seats as the test harness was built with: 2 by default, 3 or 4 when the options name a player3 / player4
        const playerCount = context.allPlayers?.length ?? 2;
        const seats = [];
        for (let seat = 1; seat <= playerCount; seat++) {
            seats.push(seat);
        }
        for (const seat of [3, 4]) {
            if (options[`player${seat}`] && seat > playerCount) {
                throw new Error(`test setup options name a player${seat} but the game only has ${playerCount} players`);
            }
        }

        // Set defaults
        for (const seat of seats) {
            if (!options[`player${seat}`]) {
                options[`player${seat}`] = {};
            }
        }

        // validate supplied parameters
        this.validateTopLevelOptions(options);
        for (const seat of seats) {
            this.validatePlayerOptions(options[`player${seat}`], `player${seat}`, options.phase);
        }

        context.game.format = options.format ?? SwuGameFormat.Premier;
        context.game.gameMode = options.gameMode ?? SwuGameMode.Standard;

        if (options.hasOwnProperty('enableConfirmationToUndo')) {
            context.game.setUndoConfirmationRequired(!!options.enableConfirmationToUndo);
        }

        for (const seat of seats) {
            if (options[`player${seat}`].hasInitiative) {
                context.game.initiativePlayer = context[`player${seat}Object`];
                break;
            }
        }

        // players 1 and 2 may own cards in each other's play areas; players 3 and 4 own only their own, apart from
        // captured units, which may be held by any seat when their owner is named
        const otherSeats = (seat, ...skip) => seats.filter((s) => s !== seat && !skip.includes(s)).map((s) => options[`player${s}`]);
        const ownedCardsBySeat = {
            1: this.deckBuilder.getOwnedCards(1, options.player1, options.player2, 'anyArena', otherSeats(1, 2)),
            2: this.deckBuilder.getOwnedCards(2, options.player2, options.player1, 'anyArena', otherSeats(2, 1)),
        };
        for (const seat of seats.filter((s) => s > 2)) {
            ownedCardsBySeat[seat] = this.deckBuilder.getOwnedCards(seat, options[`player${seat}`], {}, 'anyArena', otherSeats(seat));
        }
        const player1OwnedCards = ownedCardsBySeat[1];
        const player2OwnedCards = ownedCardsBySeat[2];

        // Game-level autoSingleTarget sets every player (kept for backwards compatibility of existing tests).
        if (options.hasOwnProperty('autoSingleTarget')) {
            const autoSingleTarget = !!options.autoSingleTarget; // Ensures a boolean value
            for (const seat of seats) {
                context[`player${seat}Object`].user.settings.optionSettings.autoSingleTarget = autoSingleTarget;
            }
        }

        // Per-player autoSingleTarget overrides the game-level value, so each player can be set independently.
        for (const seat of seats) {
            if (options[`player${seat}`].hasOwnProperty('autoSingleTarget')) {
                context[`player${seat}Object`].user.settings.optionSettings.autoSingleTarget = !!options[`player${seat}`].autoSingleTarget;
            }
        }

        // pass decklists to players. they are initialized into real card objects in the startGame() call
        const decksBySeat = {};
        for (const seat of seats) {
            const [deck, namedCards, resources, drawDeck] = this.deckBuilder.customDeck(seat, ownedCardsBySeat[seat], options.phase);
            decksBySeat[seat] = { deck, namedCards, resources, drawDeck };
            context[`player${seat}`].selectDeck(deck);
        }

        // pass the data for token cards to the game so it can generate them
        context.game.initialiseTokens(this.deckBuilder.tokenData);

        // each player object will convert the card names to real cards on start
        await context.startGameAsync();

        if (options.phase !== 'setup') {
            for (const seat of seats) {
                context[`player${seat}`].player.promptedActionWindows[options.phase] = true;
            }

            // Advance the phases to the specified
            context.advancePhases(options.phase, options.phaseTransitionHandler);
        } else {
            // Set action window prompt
            for (const seat of seats) {
                context[`player${seat}`].player.promptedActionWindows['action'] = true;
            }
        }

        // return all zone cards to deck and then set them below
        for (const seat of seats) {
            context[`player${seat}`].moveAllNonBaseZonesToRemoved();
        }

        if (options.phase !== 'setup') {
            for (const seat of seats) {
                const playerWrapper = context[`player${seat}`];
                const playerOptions = options[`player${seat}`];

                // Resources
                playerWrapper.setResourceCards(decksBySeat[seat].resources, ['outsideTheGame']);

                // Arenas
                playerWrapper.setGroundArenaUnits(playerOptions.groundArena, ['outsideTheGame']);
                playerWrapper.setSpaceArenaUnits(playerOptions.spaceArena, ['outsideTheGame']);

                // Hand + discard
                playerWrapper.setHand(playerOptions.hand, ['outsideTheGame']);
                playerWrapper.setDiscard(playerOptions.discard, ['outsideTheGame']);
            }

            // Set Leader state (deployed, exhausted, etc.) only once every player's arenas are filled, so that deployed
            // leaders come after all set-up units in arena order (some specs check chat messages that list units in that order)
            for (const seat of seats) {
                const playerWrapper = context[`player${seat}`];
                const playerOptions = options[`player${seat}`];

                playerWrapper.setLeaderStatus(playerOptions.leader);
                playerWrapper.setSecondLeaderStatus(playerOptions.secondLeader);
            }

            context.player1.attachOpponentOwnedUpgrades(player2OwnedCards.opponentAttachedUpgrades);
            context.player2.attachOpponentOwnedUpgrades(player1OwnedCards.opponentAttachedUpgrades);
        }

        for (const seat of seats) {
            const playerWrapper = context[`player${seat}`];
            const playerOptions = options[`player${seat}`];

            // Set Base damage
            playerWrapper.setBaseStatus(playerOptions.base);

            // Deck
            playerWrapper.setDeck(decksBySeat[seat].drawDeck, ['outsideTheGame']);

            // Force Token
            if (playerOptions.hasForceToken) {
                playerWrapper.setHasTheForce(true);
            }

            // Credit Tokens
            if (playerOptions.credits && playerOptions.credits > 0) {
                playerWrapper.setCreditTokenCount(playerOptions.credits);
            }
        }

        // add named cards to context for easy reference (allows us to do "context.<cardName>")
        // note that if cards map to the same property name (i.e., same title), then they won't be added
        const cardNamesAsProperties = this.convertNonDuplicateCardNamesToProperties(
            seats.map((seat) => context[`player${seat}`]),
            seats.map((seat) => decksBySeat[seat].namedCards),
            player1OwnedCards.opponentAttachedUpgrades.concat(player2OwnedCards.opponentAttachedUpgrades)
        );

        context.cardPropertyNames = [];
        cardNamesAsProperties.forEach((card) => {
            context[card.propertyName] = card.cardObj;
            context.cardPropertyNames.push(card.propertyName);
        });

        this.registerAllStateWatchers(context.game);

        Util.refreshGameState(context.game);

        if (options.phase !== 'setup') {
            // reset snapshot history after setup so that the history doesn't hold any snapshots of the game state before setup
            context.game.snapshotManager.clearAllSnapshots();
            context.game.state.actionNumber = 0;

            context.game.snapshotManager.moveToNextTimepoint('startOfPhase');
            context.game.snapshotManager.takeSnapshot({
                type: 'phase',
                phaseName: context.game.currentPhase
            });

            context.game.snapshotManager.moveToNextTimepoint('action');
            context.game.snapshotManager.takeSnapshot({
                type: 'action',
                playerId: context.game.getActivePlayer().id,
            });
        }

        this.attachAbbreviatedContextInfo(context, context);
    }

    /**
     * Registers all state watchers from the StateWatcherLibrary to stress test them
     * @param {Game} game
     */
    registerAllStateWatchers(game) {
        const watcherLibrary = new StateWatcherLibrary(game);

        const prototypeMethods = Object.getOwnPropertyNames(StateWatcherLibrary.prototype)
            .filter((prop) => typeof StateWatcherLibrary.prototype[prop] === 'function' && prop !== 'constructor');

        for (const methodName of prototypeMethods) {
            watcherLibrary[methodName]();
        }
    }

    /**
     *
     * @param {SwuTestContext} fromContext
     * @param {any} toObj
     */
    attachAbbreviatedContextInfo(fromContext, toObj) {
        toObj.p1Base = fromContext.player1.base;
        toObj.p1Leader = fromContext.player1.leader;
        toObj.p1SecondLeader = fromContext.player1.secondLeader;
        toObj.p2Base = fromContext.player2.base;
        toObj.p2Leader = fromContext.player2.leader;
        toObj.p2SecondLeader = fromContext.player2.secondLeader;
        toObj.p3Base = fromContext.player3?.base ?? null;
        toObj.p3Leader = fromContext.player3?.leader ?? null;
        toObj.p3SecondLeader = fromContext.player3?.secondLeader ?? null;
        toObj.p4Base = fromContext.player4?.base ?? null;
        toObj.p4Leader = fromContext.player4?.leader ?? null;
        toObj.p4SecondLeader = fromContext.player4?.secondLeader ?? null;

        if ('cardPropertyNames' in toObj) {
            return;
        }

        for (const cardName of fromContext.cardPropertyNames) {
            toObj[cardName] = fromContext[cardName];
        }
        toObj.cardPropertyNames = [...fromContext.cardPropertyNames];
    }

    validatePlayerOptions(playerOptions, playerName, startPhase) {
        // list of approved property names
        const noneSetupPhase = [
            'hasInitiative',
            'resources',
            'groundArena',
            'spaceArena',
            'hand',
            'discard',
            'leader',
            'secondLeader',
            'base',
            'deck',
            'resource',
            'hasForceToken',
            'credits',
            'autoSingleTarget'
        ];
        // list of approved property names for setup phase
        const setupPhase = [
            'leader',
            'secondLeader',
            'deck',
            'base',
            'hand',
            'hasInitiative',
            'autoSingleTarget'
        ];

        // Check for unknown properties
        for (const prop of Object.keys(playerOptions)) {
            if (!noneSetupPhase.includes(prop) && startPhase !== 'setup') {
                throw new Error(`${playerName} has an unknown property '${prop}'`);
            } else if (!setupPhase.includes(prop) && startPhase === 'setup') {
                throw new Error(`${playerName} has an unknown property '${prop}'`);
            }
        }
    }

    validateTopLevelOptions(options) {
        const allowedPropertyNames = [
            'player1',
            'player2',
            'player3',
            'player4',
            'phase',
            'phaseTransitionHandler',
            'autoSingleTarget',
            'testUndo',
            'enableConfirmationToUndo',
            'format',
            'gameMode'
        ];

        // Check for unknown properties
        for (const prop of Object.keys(options)) {
            if (!allowedPropertyNames.includes(prop)) {
                throw new Error(`test setup options has an unknown property '${prop}'`);
            }
        }
    }

    /**
     * helper for generating a list of property names and card objects to add to the test context.
     * this is so that we can access things as "this.<cardName>"
     */
    convertNonDuplicateCardNamesToProperties(players, cardNames, controlSwapped = []) {
        let mapToPropertyNamesWithCards = (cardNames, player) => cardNames.map((cardName) =>
            this.internalNameToPropertyNames(cardName).map((propertyName) => {
                const isControlSwapped = controlSwapped.filter((card) => card.card === cardName && card.ownerAndController !== player.player.name);
                return {
                    propertyName: propertyName,
                    cardObj: (isControlSwapped.length > 0) ? player.findCardByName(cardName, 'any', 'opponent') : player.findCardByName(cardName)
                };
            })
        ).flat();

        let propertyNamesWithCards = players.flatMap((player, index) => mapToPropertyNamesWithCards(cardNames[index], player));

        // remove all instances of any names that are duplicated
        propertyNamesWithCards.sort((a, b) => {
            if (a.propertyName === b.propertyName) {
                return 0;
            }
            return a.propertyName > b.propertyName ? 1 : -1;
        });

        let nonDuplicateCards = [];
        for (let i = 0; i < propertyNamesWithCards.length; i++) {
            if (propertyNamesWithCards[i].propertyName === propertyNamesWithCards[i - 1]?.propertyName ||
              propertyNamesWithCards[i].propertyName === propertyNamesWithCards[i + 1]?.propertyName
            ) {
                continue;
            }
            nonDuplicateCards.push(propertyNamesWithCards[i]);
        }

        return nonDuplicateCards;
    }

    /** Converts an internalName into one or two property names, depending on whether there is a subtitle */
    internalNameToPropertyNames(internalName) {
        const [title, subtitle] = internalName.split('#');

        const internalNames = subtitle ? [title, title + '-' + subtitle] : [title];

        const propertyNames = [];
        for (const internalName of internalNames) {
            const internalNameWords = internalName.split('-');

            let propertyName = internalNameWords[0];
            if (propertyName[0] >= '0' && propertyName[0] <= '9') {
                propertyName = '_' + propertyName;
            }

            for (const word of internalNameWords.slice(1)) {
                const uppercasedWord = word[0].toUpperCase() + word.slice(1);
                propertyName += uppercasedWord;
            }

            propertyNames.push(propertyName);
        }

        return propertyNames;
    }
}

module.exports = GameStateBuilder;