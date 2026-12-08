import type { AbilityContext } from '../../core/ability/AbilityContext';
import type { Card } from '../../core/card/Card';
import type { Player } from '../../core/Player';

/** How many of each opponent's resources an ability takes, in the opponents' turn order */
export type EnemyResourceSplit = [Player, number][];

/**
 * For "look at / reveal N enemy resources" at a table of more than two: the ways the ability's controller can take
 * `amount` resources from among all opponents (CR 11.4.2: "enemy" is any opponent's), as many as there are in all
 * when that is fewer. Each is keyed by a label such as "player2: 2, player3: 1".
 */
export function enemyResourceSplits(context: AbilityContext, amount: number): Map<string, EnemyResourceSplit> {
    const opponents = context.player.opponents.filter((opponent) => opponent.resources.length > 0);
    const total = Math.min(amount, opponents.reduce((sum, opponent) => sum + opponent.resources.length, 0));

    const splits: EnemyResourceSplit[] = [];
    const build = (index: number, remaining: number, partial: EnemyResourceSplit) => {
        if (index === opponents.length) {
            if (remaining === 0) {
                splits.push(partial);
            }
            return;
        }
        const opponent = opponents[index];
        for (let count = Math.min(remaining, opponent.resources.length); count >= 0; count--) {
            build(index + 1, remaining - count, count > 0 ? [...partial, [opponent, count]] : partial);
        }
    };
    build(0, total, []);

    return new Map(splits.map((split) => [split.map(([opponent, count]) => `${opponent.name}: ${count}`).join(', '), split]));
}

/** The resources an {@link EnemyResourceSplit} takes, each opponent's picked at random as for a single opponent */
export function randomEnemyResources(context: AbilityContext, split: EnemyResourceSplit): Card[] {
    return split.flatMap(([opponent, count]) => opponent.getRandomResources(context, count));
}
