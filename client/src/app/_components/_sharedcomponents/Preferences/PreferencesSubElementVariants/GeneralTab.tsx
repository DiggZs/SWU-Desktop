import * as React from 'react';
import { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { Button, Divider, TextField } from '@mui/material';
import { getLocalPlayerName, setLocalPlayerName } from '@/app/_utils/ServerAndLocalStorageUtils';

/**
 * SWU Desktop: the General tab for the one person playing on this computer. Karabast's account settings (username
 * changes, player id, SWUStats / SWUBase account links, moderation notices) belong to its online service and are gone.
 */
function GeneralTab() {
    const [playerName, setPlayerName] = useState('');
    const [savedName, setSavedName] = useState('');
    const [justSaved, setJustSaved] = useState(false);

    useEffect(() => {
        const name = getLocalPlayerName();
        setPlayerName(name);
        setSavedName(name);
    }, []);

    const saveName = () => {
        setLocalPlayerName(playerName);
        const name = getLocalPlayerName();
        setPlayerName(name);
        setSavedName(name);
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2500);
    };

    return (
        <>
            <Box sx={styles.functionContainer}>
                <Typography sx={styles.typographyContainer} variant={'h2'}>Player</Typography>
                <Divider sx={{ mb: '20px' }} />
                <Typography variant={'h3'}>Your name</Typography>
                <Box sx={styles.boxStyle}>
                    <TextField
                        value={playerName}
                        onChange={(event) => {
                            setPlayerName(event.target.value);
                            setJustSaved(false);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                saveName();
                            }
                        }}
                        slotProps={{ htmlInput: { maxLength: 20, 'aria-label': 'Your name' } }}
                        sx={styles.textFieldStyle}
                    />
                    <Button
                        variant="contained"
                        disabled={playerName.trim() === savedName}
                        onClick={saveName}
                        sx={styles.buttonStyle}
                    >
                        Save
                    </Button>
                </Box>
                <Typography variant="body2" sx={styles.note}>
                    {justSaved ? 'Saved.' : 'Shown at the table and in My games. Up to 20 characters.'}
                </Typography>
            </Box>

            <Box sx={styles.functionContainer}>
                <Typography sx={styles.typographyContainer} variant={'h2'}>Your data</Typography>
                <Divider sx={{ mb: '20px' }} />
                <Typography variant="body2" sx={{ ...styles.note, mt: 0 }}>
                    Your decks, game history and settings are kept on this computer only. Nothing is sent to an online
                    account: deck links are only read from the deck site you paste them from.
                </Typography>
            </Box>
        </>
    );
}

// ----------------Styles----------------//
const styles = {
    typographyContainer: { mb: '0.5rem' },
    functionContainer: { mb: '3.5rem' },
    boxStyle: {
        display: 'flex',
        mt: '1em',
    },
    textFieldStyle: {
        backgroundColor: '#3B4252',
        borderTopLeftRadius: '5px',
        borderBottomLeftRadius: '5px',
        width: '20rem',
        '& .MuiInputBase-input': {
            color: '#fff',
        },
    },
    buttonStyle: {
        backgroundColor: '#2F7DB680',
        ml: '2px',
        borderTopLeftRadius: '0px',
        borderBottomLeftRadius: '0px',
        borderTopRightRadius: '5px',
        borderBottomRightRadius: '5px',
        '&:disabled': {
            backgroundColor: '#404040',
            color: '#FFF',
        },
    },
    note: {
        mt: 2,
        color: '#8C8C8C',
        fontSize: '0.85rem',
        maxWidth: 'calc(20rem + 130px)',
    },
};

export default GeneralTab;
