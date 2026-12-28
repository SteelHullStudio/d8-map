# d8-map

<!-- links -->
**Page:** [d8-map on day8.steelhullstudio.nl](https://day8.steelhullstudio.nl/resources/r/26-d8-map) · **Download:** [Nexus Mods, in the Day8 Addons pack](https://www.nexusmods.com/7daystodie/mods/3126) · [CurseForge, in the pack](https://www.curseforge.com/sdtd/mods/day8-addons) · [GitHub releases](https://github.com/SteelHullStudio/d8-map/releases)

A free resource for servers of 7 Days to Die 3.5 that run [Day8](https://day8.steelhullstudio.nl/), Day8Core 0.7.174 or newer. Install: copy `resources/d8-map` from the download into your server folder, add `ensure d8-map` to `day8.cfg` and restart the server; players get it through the Day8 Launcher. Questions, bugs and ideas: [issues](https://github.com/SteelHullStudio/d8-map/issues).
<!-- links -->

![The full world map with roads, water and every POI](https://raw.githubusercontent.com/SteelHullStudio/d8-addons/main/docs/pictures/d8-map.jpg)

A full-screen world map for any Day8 server, in the DAY8 Minimal Dark look of the other d8 addons.

- The world image (roads, water, biomes, relief), standard or HD, with drag-pan and wheel-zoom
- Your position and heading, centred when the map opens
- Every POI of the world, filtered by difficulty tier; traders highlighted and labelled early
- The server's blips, refreshed while the map is open
- A personal waypoint: right-click to set it, right-click it (or CLEAR) to remove it. The server shows it as a
  blip only you see (map and compass) and keeps it across a live `ensure`. When you come back to the server, or to a
  world of your own, it is there again (Day8Core 0.7.217 or newer)
- The world coordinates under the cursor (`1050 E · 692 N`, negative values read as W / S)

Open and close with `M` (rebindable in the Day8 key settings) or `Esc`. `C` centres the map on you.

## Install

1. Download the Day8 Addons pack from [Nexus Mods](https://www.nexusmods.com/7daystodie/mods/3126), or only `d8-map-<version>.zip` from the [releases](https://github.com/SteelHullStudio/d8-map/releases).
2. Unzip into the server folder (with the pack, you only need `resources/d8-map`).
3. Add `ensure d8-map` to `day8.cfg` and restart the server.

Needs Day8Core 0.7.174 or newer. Settings are under Config below.

## One press, one map

The game opens its own map window on `M` too, so one press would open both. With `ReplaceGameMap = true` (the
default) d8-map switches the game's map window off while it runs (`SetWorldSystem('map', false)`) and hands it back
with `ResetWorldSystem('map')` when it stops, and again after a game mode change resets the switch. The world image,
POIs, blips and the waypoint on the compass keep working: the switch only closes the game's map window.

It leaves the game's map alone when `day8_map` is set in `day8.cfg` (the owner decides), when the game's map is already
off (a game mode or another resource), or when `Key = false`.

Controllers need Day8Core 0.7.223 or newer: the left stick moves a cursor on the map, A drags it, the
right stick zooms and B closes it. With an older Day8Core the page needs a mouse, and controller players reach the game's
map only through its tab bar, which the switch also takes away; such a server sets `ReplaceGameMap = false`.

Requires Day8Core 0.7.174 or newer.

## Built only on public natives

The map page gets all of its data through four client natives, each wrapped in one NUI callback in
`client/main.lua`:

| Native | What the map uses it for |
| --- | --- |
| `GetWorldMap({ hd = bool })` | world name, bounds and how many image parts there are |
| `GetWorldMapPart(i)` | the image, piece by piece (joined in the page into one data URL) |
| `GetMapPOIs(offset)` | every POI, 500 per page |
| `GetMapBlips()` | the blips this player sees |

The waypoint uses `AddBlip` with `visibleTo = { source }` and `SetResourceKvp`: on the server for an `ensure`, and in the
client script, for each server, for the next time you play. Nothing else, so copy this resource to make your own map.

Open `html/index.html?demo=1` in a browser to work on the page with generated data.

## Config

Copy `config.default.lua` to `config.lua`.

| Key | Default | Meaning |
| --- | --- | --- |
| `Key` | `'M'` | default key that opens and closes the map |
| `ReplaceGameMap` | `true` | switch the game's own map window off while d8-map runs, so `M` opens one map |
| `HdByDefault` | `false` | load the 4096 px image until a player picks with the HD button |
| `ShowPOIs` | `true` | draw the world's POIs |
| `MinTierShown` | `1` | lowest POI tier shown when the map first opens (0 - 5) |
| `BlipRefreshSeconds` | `2` | how often blips are fetched again while the map is open |
| `WaypointColor` | `{ r = 227, g = 86, b = 26 }` | waypoint colour on the map and the compass |
| `WaypointReachedDistance` | `20` | the waypoint is removed within this many meters (0 = never) |

## Exports and events

Client:

```lua
exports['d8-map']:OpenMap({ center = { x = 100, z = -250 }, zoom = 4 }) -- both optional
exports['d8-map']:CloseMap()
exports['d8-map']:IsOpen()

TriggerEvent('d8-map:open', { center = { x = 100, z = -250 }, zoom = 4 })
TriggerEvent('d8-map:close')
```

Server:

```lua
exports['d8-map']:SetWaypoint(source, x, z, 'Meeting point') -- returns false outside the world; for this session only
exports['d8-map']:ClearWaypoint(source)
```

## For developers: SetSpotlight (films and showcases)

Client export, the same in every d8 screen the showcase film shows (d8-minimap, d8-radar, d8-weight, d8-crops, d8-map,
d8-buildassist, d8-autosort, d8-doors):

```lua
local e = exports['d8-map']
e.SetSpotlight(e, { place = 'frame', scale = 2, safe = { top = 0.12, bottom = 0.12, side = 0.04 },
    by = GetCurrentResourceName() })
-- ... film the screen ...
e.SetSpotlight(e, nil)   -- back to the player's own place and size
```

- `place`: `center` (the middle of the safe frame, at most `scale` times larger, never past it), `lift` (where it is,
  raised above the frame's bottom edge) or `frame` (a full-screen page inside the frame). Without `place`, this
  resource uses `frame`.
- `safe`: the part of the screen kept free at the top, the bottom and the sides (the film's bars are 9.5% high).
- Nothing is saved: the player's own position and size stay as they set them. When the resource named in `by` stops
  or restarts, the screen goes back by itself.
- d8-tour uses it for every stop whose subject is a screen (`spotlight = { resource = 'd8-map' }`); see its README.
