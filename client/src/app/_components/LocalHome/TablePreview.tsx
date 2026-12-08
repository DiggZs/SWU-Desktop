import React from 'react';
import { Box, Typography } from '@mui/material';
import { AiDifficulty, AiDifficultyLabels } from '@/app/_constants/constants';
import { homeColors } from './localHomeTheme';
import { BattleZoneMat, DuelMats, IMatSeat } from './Playmats';

interface ITablePreviewProps {

    /** The AI seats. In Doubles the first one is your teammate. */
    opponents: { difficulty: AiDifficulty }[];
    doubles?: boolean;

    /** Doubles: the teammate's seat is played by the player too, not by an AI. */
    controlAlly?: boolean;
}

interface ISeatTag {
    name: string;
    detail: string;
    color: string;

    /** Where the tag sits on the mat's edge, as percentages of the mat. */
    left: string;
    top: string;
    empty?: boolean;
}

const emptySeatColor = '#6f7d92';

// ----------------Styles----------------//
const styles = {
    frame: (aspectRatio: number, maxHeightRem: number) => ({
        position: 'relative',
        width: '100%',
        // in rem, like the rest of the home screen, so it scales with the window (see useFitToWindow)
        maxWidth: `${(maxHeightRem * aspectRatio).toFixed(2)}rem`,
        aspectRatio: `${aspectRatio}`,
        // room above and below the mat for the seat tags
        margin: '2.3rem auto',
        filter: 'drop-shadow(0 10px 18px rgba(0, 0, 0, 0.55))',
    }),
    tag: (color: string, empty: boolean, farSide: boolean) => ({
        position: 'absolute',

        // just outside the mat's edge, where the player sits
        transform: farSide ? 'translate(-50%, calc(-100% - 0.35rem))' : 'translate(-50%, 0.35rem)',
        display: 'flex',
        alignItems: 'baseline',
        gap: '0.4rem',
        padding: '0.2rem 0.65rem',
        borderRadius: '999px',
        border: `1px ${empty ? 'dashed' : 'solid'} ${color}`,
        background: homeColors.ink,
        boxShadow: empty ? 'none' : `0 0 12px ${color}55`,
        whiteSpace: 'nowrap',
    }),
    tagName: (color: string) => ({
        color,
        margin: 0,
        fontWeight: 700,
        fontSize: '0.9rem',
        lineHeight: 1.2,
    }),
    tagDetail: {
        color: homeColors.textDim,
        margin: 0,
        fontSize: '0.78rem',
        lineHeight: 1.2,
    },
};

/**
 * A picture of the table about to be played at, drawn as the official playmats: two single-player mats facing each
 * other for a two-player game, the four-seat mat for Twin Suns and Doubles. You are always on the near side, in Doubles
 * with your teammate beside you.
 */
const TablePreview: React.FC<ITablePreviewProps> = ({ opponents, doubles = false, controlAlly = false }) => {
    const you: IMatSeat = { color: homeColors.you };
    const aiSeat = (index: number): IMatSeat => (
        index < opponents.length ? { color: homeColors.seats[index % homeColors.seats.length] } : { color: emptySeatColor, empty: true }
    );
    const aiTag = (index: number, left: string, top: string): ISeatTag => (
        index < opponents.length
            ? { name: opponents.length === 1 ? 'AI opponent' : `AI ${index + 1}`, detail: AiDifficultyLabels[opponents[index].difficulty], color: aiSeat(index).color, left, top }
            : { name: 'Empty seat', detail: '', color: emptySeatColor, left, top, empty: true }
    );

    const fourSeats = opponents.length > 1;
    const detailOf = (index: number) => (index < opponents.length ? AiDifficultyLabels[opponents[index].difficulty] : '');

    // Doubles: the two teams face each other across the mat, your teammate on your side
    const ally: IMatSeat = { color: homeColors.ally };
    const enemies: IMatSeat[] = [{ color: homeColors.seats[0] }, { color: homeColors.seats[1] }];
    const youTag: ISeatTag = { name: 'You', detail: 'your deck', color: you.color, left: fourSeats ? '25%' : '50%', top: '100%' };

    let tags: ISeatTag[];
    if (doubles) {
        tags = [
            { name: 'AI 1', detail: detailOf(1), color: enemies[0].color, left: '25%', top: '0%' },
            { name: 'AI 2', detail: detailOf(2), color: enemies[1].color, left: '75%', top: '0%' },
            { name: controlAlly ? 'Your ally' : 'AI ally', detail: controlAlly ? 'played by you' : detailOf(0), color: ally.color, left: '75%', top: '100%' },
            youTag,
        ];
    } else if (fourSeats) {
        // around the four-seat mat the turn passes clockwise from you: far left, far right, then the seat beside you
        tags = [aiTag(0, '25%', '0%'), aiTag(1, '75%', '0%'), aiTag(2, '75%', '100%'), youTag];
    } else {
        tags = [aiTag(0, '50%', '0%'), youTag];
    }

    let description = 'Two playmats facing each other: you and one AI opponent';
    if (doubles) {
        description = `Four-seat playmat: you and ${controlAlly ? 'the ally seat you also play' : 'your AI ally'} on the near side, two AI opponents across from you`;
    } else if (fourSeats) {
        description = `Four-seat playmat: you and ${opponents.length} AI players`;
    }

    // seats of the four-seat mat: near left, far left, far right, near right
    const fourSeatMat = doubles
        ? <BattleZoneMat seats={[you, enemies[0], enemies[1], ally]} />
        : <BattleZoneMat seats={[you, aiSeat(0), aiSeat(1), aiSeat(2)]} />;

    return (
        <Box sx={fourSeats ? styles.frame(1300 / 700, 23) : styles.frame(610 / 720, 25)} role="img" aria-label={description}>
            {fourSeats ? fourSeatMat : <DuelMats you={you} opponent={aiSeat(0)} />}
            {tags.map((tag) => (
                <Box key={`${tag.left}-${tag.top}`} sx={{ ...styles.tag(tag.color, !!tag.empty, tag.top === '0%'), left: tag.left, top: tag.top }}>
                    <Typography sx={styles.tagName(tag.color)}>{tag.name}</Typography>
                    {tag.detail && <Typography sx={styles.tagDetail}>{tag.detail}</Typography>}
                </Box>
            ))}
        </Box>
    );
};

export default TablePreview;
