# Third-party notices

SWU Desktop's own work is licensed under the MIT License in [LICENSE](LICENSE). That covers the desktop app around
the game (`tools\`, the start scripts) and SWU Desktop's changes to the engine and the client. It is built on the
open-source software below, whose licences also apply to the parts they cover. Each of them requires its copyright
notice and permission notice to stay with every copy, so they are never removed from this repository or from a
package.

## Karabast

| Folder | Project | Licence | Copyright |
| --- | --- | --- | --- |
| `engine\` | [forceteki](https://github.com/SWU-Karabast/forceteki), the game engine and server | MIT, full text in [engine/LICENSE](engine/LICENSE) | Copyright (c) 2016 Stuart Walsh ([ringteki](https://github.com/ringteki/ringteki)), Copyright (c) 2024 Addison Mayberry |
| `client\` | [forceteki-client](https://github.com/SWU-Karabast/forceteki-client), the interface | MIT, full text in [client/LICENSE](client/LICENSE) | Copyright (c) 2024 Dan Bastin |

The repository's first commit holds both projects exactly as SWU Desktop started from them. The `karabast` branch
holds each later version taken in, unchanged.

## Shipped with the app, not kept in this repository

A package made by `tools\package\build-package.js` or `tools\release.cmd` also carries these. Each comes with its own
licence files, which the package keeps:

- **Node.js** (`tools\node26\`): `LICENSE` in that folder.
- **Electron and Chromium**, the app window (`tools\app-window\runtime\`): `LICENSE` and `LICENSES.chromium.html` in
  that folder.
- **npm packages** used by the engine, the client and the app window (`node_modules\`): each package's own licence
  file.

## Star Wars: Unlimited

Star Wars: Unlimited, its cards, card text, card images and rules are the property of Lucasfilm Ltd. and Fantasy
Flight Games. None of the licences above covers them. SWU Desktop is an unofficial fan project, not produced,
endorsed or supported by either.
- **Card images:** not part of this repository or of any package. The app loads them from Karabast's public image
  store, as Karabast does.
- **Rules documents:** not part of this repository or of any package. The app's Rules menu opens FFG's own rules
  pages.
- **Card data:** not part of this repository or of any package. Each copy of the app downloads it from FFG's own card
  database when it starts (`tools\card-data.js`), with Karabast's `npm run fetch-cards`. Karabast keeps FFG's card
  records in its repository; SWU Desktop leaves them out.
