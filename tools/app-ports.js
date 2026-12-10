// The ports SWU Desktop's own servers use on this computer, in one place for the launcher (tools\launcher.js), the app
// window (tools\app-window\main.js, which hands them to tools\loading.html), the interface's build
// (tools\build-client.cmd, which builds the game server's address into it) and the Mac check (tools\package).
//
// They are unusual on purpose: most development servers use 3000, 8080 or thereabouts, and one of those was once opened
// as if it were the app. They stay below 49152, where Windows and macOS pick the ports programs are given for a moment.
// If another program holds one anyway, the launcher says which and starts nothing (see otherProgramOn there).
//
// The development servers (npm run dev in engine and client) keep their own 9500 and 3000.

const interfacePort = 38917;
const gameServerPort = 38918;

module.exports = {
    interfacePort,
    gameServerPort,
    // the launcher's start status, which the loading page reads while the app starts
    startStatusPort: 38919,
    // the address the window shows the app at; what the app keeps in the window (saved decks, settings) belongs to it
    interfaceOrigin: `http://localhost:${interfacePort}`,
    gameServerUrl: `http://localhost:${gameServerPort}`,
    // where releases before these ports showed the app: the window copies what it kept there, once
    oldInterfaceOrigin: 'http://localhost:3000',
};
