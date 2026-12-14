// The addresses SWU Desktop's window shows the app at, in one place for the launcher (tools\launcher.js), the app window
// (tools\app-window\main.js, which hands them to tools\loading.html), the interface's build (tools\build-client.cmd,
// which builds the game server's address into it) and the Mac check (tools\package).
//
// Nothing listens on these ports. The servers listen on 127.0.0.1 at ports the launcher picks free at each start, and
// the window maps these two addresses onto them (Chromium's host-rules), so another program on 38917 or 38918 changes
// nothing and the app never fails to start for a port. The addresses stay fixed because what the app keeps in the
// window (saved decks, settings, the sign-in cookie) belongs to the address it is shown at.
//
// The development servers (npm run dev in engine and client) keep their own 9500 and 3000.

const interfacePort = 38917;
const gameServerPort = 38918;

module.exports = {
    interfacePort,
    gameServerPort,
    // the address the window shows the app at
    interfaceOrigin: `http://localhost:${interfacePort}`,
    gameServerUrl: `http://localhost:${gameServerPort}`,
    // where releases before these addresses showed the app: the window copies what it kept there, once
    oldInterfaceOrigin: 'http://localhost:3000',
};
