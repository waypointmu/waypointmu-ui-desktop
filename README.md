# waypointmu-ui-desktop

The large-screen layout of the WaypointMU UI: tabs, menus, the header, docked widgets, the code editor,
developer tools, Mudlet panes, window controls. The desktop app (`waypointmu-client`) and the web client
on a laptop use it.

It builds on `waypointmu-ui-common` (checked out beside it) and never imports the phone UI.
`src/desktopParts.ts` registers what this layout adds with the common UI.

```sh
npm run setup     # installs ../waypointmu-ui-common and links its node_modules here
npm run build     # dist/, which waypointmu-client embeds
npm test
```
