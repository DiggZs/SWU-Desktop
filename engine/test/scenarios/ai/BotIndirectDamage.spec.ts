import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';

// Indirect damage is assigned by the player it is dealt to, unless a card says otherwise: Devastator, Hunting the
// Rebellion lets its controller assign what they deal to opponents. Game 6a79de34, round 7: the AI player's Devastator
// put all 4 on the base while Mace Windu, deployed, had 3 HP left; it had assigned the damage as if it were its own to
// take (the base soaks it while it safely can).
describe('AI player assigns indirect damage', function () {
    integration(function (contextRef) {
        /** The rules of thumb answer every prompt in front of `player` until it is back at an action, or its turn is over. */
        const answerPrompts = (context: any, player: any) => {
            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);
            for (let i = 0; i < 6 && !context.game.isEnded && BotBrain.needsToAct(context.game, player) && player.promptState.promptType !== 'actionWindow'; i++) {
                const [name, ...args] = brain.chooseCommand(context.game, player) as string[];
                context.game[name](player.id, ...args);
                context.game.continue();
            }
        };

        /** Player 1 plays Devastator and assigns its 4 indirect damage to player 2 by the rules of thumb. */
        const devastatorIsPlayed = async (opponent: any) => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['devastator#hunting-the-rebellion'] },
                player2: opponent,
            });
            const { context } = contextRef;
            context.player1.clickCard(context.devastator);
            answerPrompts(context, context.player1Object);
            return context;
        };

        it('to an opponent: defeats a deployed leader it has the damage for, and puts the rest on their base', async function () {
            const context = await devastatorIsPlayed({
                leader: { card: 'mace-windu#here-with-backup', deployed: true, damage: 4 },
                base: { card: 'kachirho', damage: 12 },
                groundArena: ['kelleran-beq#the-sabered-hand'],
            });
            expect(context.maceWindu.deployed).toBeFalse();
            expect(context.kelleranBeq.damage).toBe(0);
            expect(context.p2Base.damage).toBe(13);
        });

        it('to an opponent: defeats their base when the damage is enough for it, whatever units they have', async function () {
            const context = await devastatorIsPlayed({
                base: { card: 'kachirho', damage: 26 },
                groundArena: ['battlefield-marine', { card: 'wampa', damage: 4 }],
            });
            expect(context.p2Base.damage).toBe(30);
            expect(context.battlefieldMarine.damage).toBe(0);
            // (the game is over: the prompt left open is the one that says who won)
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        it('to an opponent: goes for a base that is nearly down rather than a small unit', async function () {
            const context = await devastatorIsPlayed({
                base: { card: 'kachirho', damage: 24 },
                groundArena: ['battlefield-marine'],
            });
            expect(context.p2Base.damage).toBe(28);
            expect(context.battlefieldMarine).toBeInZone('groundArena');
        });

        it('to an opponent: puts it all on the base when it defeats no unit', async function () {
            const context = await devastatorIsPlayed({ groundArena: ['kelleran-beq#the-sabered-hand'] });
            expect(context.p2Base.damage).toBe(4);
            expect(context.kelleranBeq.damage).toBe(0);
        });

        it('dealt to itself: lets a healthy base take it, as before', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['planetary-bombardment'] },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;
            context.player1.clickCard(context.planetaryBombardment);
            context.player1.clickPrompt('Deal indirect damage to opponent');
            answerPrompts(context, context.player2Object);
            expect(context.p2Base.damage).toBe(8);
            expect(context.battlefieldMarine.damage).toBe(0);
        });
    });
});
