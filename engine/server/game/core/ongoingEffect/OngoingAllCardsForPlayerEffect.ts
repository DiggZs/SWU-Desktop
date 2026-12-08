import { OngoingEffect } from './OngoingEffect';
import type { CardTypeFilter, ZoneFilter } from '../Constants';
import { RelativePlayer, WildcardZoneName, WildcardCardType } from '../Constants';
import { EnumHelpers } from '../utils/EnumHelpers';
import { Contract } from '../utils/Contract';
import { Helpers } from '../utils/Helpers';
import type { Game } from '../Game';
import type { Card } from '../card/Card';
import type { IOngoingCardEffectProps } from '../../Interfaces';
import type { OngoingEffectImpl } from './effectImpl/OngoingEffectImpl';
import type { AbilityContext } from '../ability/AbilityContext';
import type { Player } from '../Player';
import { registerState } from '../GameObjectUtils';

export enum AllCardsTargetMode {
    OnlyOwned = 'onlyOwned',
    OnlyControlled = 'onlyControlled',
    OwnedOrControlled = 'ownedOrControlled',
}

export interface IOngoingAllCardsForPlayerEffectProps extends Omit<IOngoingCardEffectProps, 'targetZoneFilter'> {
    targetController: RelativePlayer;
    cardTargetMode: AllCardsTargetMode;

    /** The one player the effect applies to. When omitted it is worked out from {@link targetController}, which with several opponents means all of them. */
    targetPlayer?: Player;
}

@registerState()
export class OngoingAllCardsForPlayerEffect extends OngoingEffect<Card> {
    public readonly cardTargetMode: AllCardsTargetMode;
    public readonly player: Player;
    public readonly targetsSourceOnly: boolean;
    public readonly targetZoneFilter: ZoneFilter;
    public readonly targetCardTypeFilter: CardTypeFilter[];
    public readonly targetController: RelativePlayer;

    public declare matchTarget: (target: Card, context: AbilityContext) => boolean;

    public constructor(game: Game, source: Card, properties: IOngoingAllCardsForPlayerEffectProps, effect: OngoingEffectImpl<any>) {
        Contract.assertIsNullLike((properties as any).targetZoneFilter, 'OngoingAllCardsForPlayerEffect does not support the targetZoneFilter property');

        super(game, source, properties, effect);

        this.targetController = properties.targetController;
        // the single player the effect applies to; with several opponents an `Opponent` effect applies to all of them (see isTargetPlayer)
        this.player = properties.targetPlayer ?? (properties.targetController === RelativePlayer.Opponent && game.isMultiplayer
            ? null
            : EnumHelpers.asConcretePlayer(properties.targetController, source.controller));
        this.cardTargetMode = properties.cardTargetMode;

        this.targetsSourceOnly = false;
        this.targetZoneFilter = WildcardZoneName.Any;

        this.targetCardTypeFilter = properties.targetCardTypeFilter
            ? Helpers.asArray(properties.targetCardTypeFilter)
            : [WildcardCardType.Any];
    }

    /** @override */
    public override isValidTarget(target: Card) {
        if (!this.matchesCardTargetMode(target)) {
            return false;
        }

        if (!EnumHelpers.cardTypeMatches(target.type, this.targetCardTypeFilter)) {
            return false;
        }

        return this.matchTarget(target, this.context);
    }

    /** @override */
    public override getTargets() {
        return this.game.allCards.filter((card) => this.matchesCardTargetMode(card));
    }

    /** Whether `player` is one the effect applies to: {@link player}, or any opponent of the source's controller for `RelativePlayer.Opponent` with several opponents */
    private isTargetPlayer(player: Player): boolean {
        if (this.player) {
            return player === this.player;
        }
        return this.source.controller.isOpponentOf(player);
    }

    /** Whether the card's owner / controller relationship to {@link player} matches the configured {@link cardTargetMode} */
    private matchesCardTargetMode(card: Card): boolean {
        switch (this.cardTargetMode) {
            case AllCardsTargetMode.OnlyOwned:
                return this.isTargetPlayer(card.owner);
            case AllCardsTargetMode.OnlyControlled:
                return this.isTargetPlayer(card.controller);
            case AllCardsTargetMode.OwnedOrControlled:
                return this.isTargetPlayer(card.owner) || this.isTargetPlayer(card.controller);
            default:
                Contract.fail(`Unknown card target mode: ${this.cardTargetMode}`);
        }
    }
}
