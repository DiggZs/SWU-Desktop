import React, { useId } from 'react';
import { homeColors } from './localHomeTheme';

/*
 * The two printed playmat layouts the table preview is drawn from. The zone arrangement follows Gamegenic's
 * official Star Wars: Unlimited mats: the single-player Game Mat (one per player in a two-player game) and the
 * four-seat Battle Zone Game Mat (Twin Suns). Only the layout of the zones is taken from them; the artwork is our own.
 */

export interface IMatSeat {
    color: string;

    /** A seat nobody is sitting at (a three-player game on the four-seat mat). */
    empty?: boolean;
}

const print = {
    line: 'rgba(150, 190, 255, 0.5)',
    label: 'rgba(214, 228, 255, 0.92)',
    mat: '#070b18',
    matEdge: 'rgba(150, 190, 255, 0.35)',
};

/** A rectangle with cut corners, the outline style the zones are printed in. */
const zonePath = (x: number, y: number, w: number, h: number, cut: number) =>
    `M${x + cut} ${y}H${x + w - cut}L${x + w} ${y + cut}V${y + h - cut}L${x + w - cut} ${y + h}H${x + cut}L${x} ${y + h - cut}V${y + cut}Z`;

const makeStars = (count: number, width: number, height: number, seed: number) => {
    let state = seed;
    const next = () => {
        state = ((state * 1664525) + 1013904223) % 4294967296;
        return state / 4294967296;
    };
    return Array.from({ length: count }, () => ({
        x: Math.round(next() * width),
        y: Math.round(next() * height),
        r: 0.7 + (next() * 1.3),
        opacity: 0.25 + (next() * 0.55),
    }));
};

const singleMatStars = makeStars(46, 610, 350, 7);
const battleZoneStars = makeStars(130, 1300, 700, 23);

interface IZoneProps {
    x: number;
    y: number;
    w: number;
    h: number;

    /** One entry per line of the printed label. */
    label?: string[];
    labelAt?: 'center' | 'topLeft' | 'topRight' | 'bottom';
    fontSize: number;

    /** The seat the zone belongs to; shared zones have none and are printed in the neutral line colour. */
    seat?: IMatSeat;

    /** A faint, dotted zone: one player's part of an arena, marked off inside the arena's printed outline. */
    soft?: boolean;
}

const Zone: React.FC<IZoneProps> = ({ x, y, w, h, label = [], labelAt = 'center', fontSize, seat, soft = false }) => {
    const lineHeight = fontSize * 1.15;
    const blockHeight = lineHeight * (label.length - 1);
    const inset = fontSize * 0.75;
    let textX = x + (w / 2);
    let firstLineY = y + (h / 2) - (blockHeight / 2);
    let anchor: 'start' | 'middle' | 'end' = 'middle';
    if (labelAt === 'topLeft') {
        textX = x + inset;
        firstLineY = y + inset + (fontSize * 0.4);
        anchor = 'start';
    } else if (labelAt === 'topRight') {
        textX = x + w - inset;
        firstLineY = y + inset + (fontSize * 0.4);
        anchor = 'end';
    } else if (labelAt === 'bottom') {
        firstLineY = y + h - inset - (fontSize * 0.4) - blockHeight;
    }

    return (
        <g opacity={seat?.empty ? 0.38 : 1}>
            <path
                d={zonePath(x, y, w, h, Math.min(9, w / 6, h / 6))}
                fill={seat?.color ?? '#9cc0ff'}
                fillOpacity={seat ? (soft ? 0.11 : 0.09) : 0.035}
                stroke={seat?.color ?? print.line}
                strokeOpacity={seat ? (soft ? 0.6 : 0.85) : 1}
                strokeWidth={soft ? 1 : 1.25}
                strokeDasharray={soft ? '2 4' : seat?.empty ? '5 4' : undefined}
                vectorEffect="non-scaling-stroke"
            />
            {label.map((line, index) => (
                <text
                    key={line}
                    x={textX}
                    y={firstLineY + (index * lineHeight)}
                    textAnchor={anchor}
                    dominantBaseline="central"
                    fontSize={fontSize}
                    fontWeight={700}
                    letterSpacing="0.06em"
                    fill={print.label}
                >
                    {line}
                </text>
            ))}
        </g>
    );
};

// ---------------- Single-player Game Mat (61 x 35 cm), drawn 610 x 350 ----------------//

/**
 * The printed mat calls both unit zones "Units"; here they are named for the arena the game board puts on that side.
 * `farSide` is the mat turned to face you, where the names swap so each arena lines up with yours across the table.
 */
const SingleMat: React.FC<{ seat: IMatSeat; ids: string; farSide?: boolean }> = ({ seat, ids, farSide = false }) => (
    <g>
        <rect width={610} height={350} rx={14} fill={`url(#${ids}-sky)`} />
        <g clipPath={`url(#${ids}-single)`}>
            {singleMatStars.map((star, index) => (
                <circle key={index} cx={star.x} cy={star.y} r={star.r} fill="#dfe9ff" opacity={star.opacity} />
            ))}
            <circle cx={640} cy={560} r={330} fill={`url(#${ids}-horizon)`} />
        </g>
        <rect width={610} height={350} rx={14} fill="none" stroke={seat.color} strokeOpacity={0.75} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />

        <Zone x={12} y={12} w={226} h={158} label={[farSide ? 'GROUND UNITS' : 'SPACE UNITS']} labelAt="topLeft" fontSize={16} seat={seat} />
        <Zone x={250} y={12} w={110} h={74} label={['BASE']} fontSize={16} seat={seat} />
        <Zone x={250} y={96} w={110} h={74} label={['LEADER']} fontSize={16} seat={seat} />
        <Zone x={372} y={12} w={226} h={158} label={[farSide ? 'SPACE UNITS' : 'GROUND UNITS']} labelAt="topRight" fontSize={16} seat={seat} />

        <Zone x={12} y={182} w={390} h={156} label={['RESOURCES']} fontSize={16} seat={seat} />
        <Zone x={416} y={206} w={84} h={116} label={['DECK']} fontSize={15} seat={seat} />
        <Zone x={512} y={206} w={84} h={116} label={['DISCARD', 'PILE']} fontSize={15} seat={seat} />
    </g>
);

/** Two single-player mats laid end to end, the way two players sit across from each other. */
export const DuelMats: React.FC<{ you: IMatSeat; opponent: IMatSeat }> = ({ you, opponent }) => {
    const ids = useId().replace(/:/g, '');

    return (
        <svg viewBox="0 0 610 720" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true" fontFamily="inherit">
            <defs>
                <linearGradient id={`${ids}-sky`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#0d1530" />
                    <stop offset="1" stopColor={print.mat} />
                </linearGradient>
                <radialGradient id={`${ids}-horizon`}>
                    <stop offset="0.82" stopColor="#1a3a7a" stopOpacity={0} />
                    <stop offset="0.93" stopColor="#3f7fd6" stopOpacity={0.3} />
                    <stop offset="1" stopColor="#bfe0ff" stopOpacity={0.55} />
                </radialGradient>
                <clipPath id={`${ids}-single`}>
                    <rect width={610} height={350} rx={14} />
                </clipPath>
            </defs>
            <g transform="rotate(180 305 175)">
                <SingleMat seat={opponent} ids={ids} farSide />
            </g>
            <g transform="translate(0 370)">
                <SingleMat seat={you} ids={ids} />
            </g>
        </svg>
    );
};

// ---------------- Four-seat Battle Zone Game Mat (130 x 70 cm), drawn 1300 x 700 ----------------//

/** One seat's own zones on the near long edge. `corner` is the seat whose deck and discard pile sit in the mat's corner. */
const BattleZoneSeat: React.FC<{ seat: IMatSeat; corner: boolean }> = ({ seat, corner }) => {
    const resources = corner ? { x: 664, w: 402 } : { x: 14, w: 410 };
    const deckX = corner ? 1078 : 436;
    const columnX = corner ? 858 : 338;

    // this seat's half of the space arena at its end of the mat, and its quarter of the ground arena in the middle
    const spaceX = corner ? 980 : 20;
    const groundX = corner ? 654 : 460;

    return (
        <g>
            <Zone x={resources.x} y={586} w={resources.w} h={100} label={['RESOURCES']} fontSize={24} seat={seat} />
            <Zone x={deckX} y={586} w={100} h={100} label={['DECK']} fontSize={19} seat={seat} />
            <Zone x={deckX + 108} y={586} w={100} h={100} label={['DISCARD', 'PILE']} fontSize={19} seat={seat} />
            <Zone x={columnX} y={358} w={104} h={66} label={['BASE']} fontSize={19} seat={seat} />
            <Zone x={columnX} y={432} w={104} h={66} label={['LEADER']} fontSize={19} seat={seat} />
            <Zone x={columnX} y={506} w={104} h={66} label={['LEADER']} fontSize={19} seat={seat} />
            <Zone x={spaceX} y={355} w={300} h={213} label={['SPACE UNITS']} labelAt="bottom" fontSize={22} seat={seat} soft />
            <Zone x={groundX} y={355} w={186} h={213} label={['GROUND UNITS']} labelAt="bottom" fontSize={20} seat={seat} soft />
        </g>
    );
};

interface IBattleZoneMatProps {

    /** The four seats in table order: near left, far left, far right, near right. */
    seats: [IMatSeat, IMatSeat, IMatSeat, IMatSeat];
}

export const BattleZoneMat: React.FC<IBattleZoneMatProps> = ({ seats }) => {
    const ids = useId().replace(/:/g, '');
    const [nearLeft, farLeft, farRight, nearRight] = seats;

    return (
        <svg viewBox="0 0 1300 700" width="100%" height="100%" style={{ display: 'block' }} aria-hidden="true" fontFamily="inherit">
            <defs>
                <radialGradient id={`${ids}-space`} cx="0.5" cy="0.5" r="0.75">
                    <stop offset="0" stopColor="#121a30" />
                    <stop offset="1" stopColor="#05070f" />
                </radialGradient>
                <radialGradient id={`${ids}-planet`} cx="0.38" cy="0.34" r="0.75">
                    <stop offset="0" stopColor={homeColors.sun} stopOpacity={0.5} />
                    <stop offset="0.7" stopColor={homeColors.sunDeep} stopOpacity={0.3} />
                    <stop offset="1" stopColor="#3a1c10" stopOpacity={0.25} />
                </radialGradient>
                <radialGradient id={`${ids}-sun`}>
                    <stop offset="0" stopColor="#fff3d6" stopOpacity={0.95} />
                    <stop offset="0.35" stopColor={homeColors.sun} stopOpacity={0.7} />
                    <stop offset="1" stopColor={homeColors.sun} stopOpacity={0} />
                </radialGradient>
                <clipPath id={`${ids}-mat`}>
                    <rect width={1300} height={700} rx={18} />
                </clipPath>
            </defs>
            <rect width={1300} height={700} rx={18} fill={`url(#${ids}-space)`} />
            <g clipPath={`url(#${ids}-mat)`}>
                {battleZoneStars.map((star, index) => (
                    <circle key={index} cx={star.x} cy={star.y} r={star.r * 1.4} fill="#dfe9ff" opacity={star.opacity} />
                ))}
                <circle cx={650} cy={350} r={176} fill={`url(#${ids}-planet)`} />
                <circle cx={176} cy={236} r={46} fill={`url(#${ids}-sun)`} />
                <circle cx={244} cy={296} r={30} fill={`url(#${ids}-sun)`} />
            </g>
            <rect width={1300} height={700} rx={18} fill="none" stroke={print.matEdge} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />

            {/* the arenas as printed, shared by the players facing each other; each seat marks off its own part below */}
            <Zone x={14} y={126} w={312} h={448} fontSize={24} />
            <Zone x={454} y={126} w={392} h={448} fontSize={24} />
            <Zone x={974} y={126} w={312} h={448} fontSize={24} />

            {/* each seat's own zones; the far side is the near side turned around, as it is printed */}
            <BattleZoneSeat seat={nearLeft} corner={false} />
            <BattleZoneSeat seat={nearRight} corner />
            <g transform="rotate(180 650 350)">
                <BattleZoneSeat seat={farRight} corner={false} />
                <BattleZoneSeat seat={farLeft} corner />
            </g>
        </svg>
    );
};
