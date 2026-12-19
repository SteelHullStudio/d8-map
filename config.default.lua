-- d8-map default configuration.
-- Copy to config.lua in this folder to customize without editing defaults.

Config = {
    -- Key that opens and closes the map (players can rebind it in the Day8 key settings). false: no key of its
    -- own, for a server where another map already uses it; the export OpenMap and the event d8-map:open still work.
    Key = 'M',

    -- Load the 4096 px image instead of the 2048 px one when a player has not chosen yet.
    -- The HD button on the map switches it per player (remembered in the page).
    HdByDefault = false,

    -- Draw the world's POIs (towns, traders, buildings).
    ShowPOIs = true,

    -- Lowest POI difficulty tier shown when the map first opens (0 - 5).
    -- Tier 0 holds most of the small filler buildings; the tier filter on the map changes it per player.
    MinTierShown = 1,

    -- How often the server blips are fetched again while the map is open (seconds).
    BlipRefreshSeconds = 2,

    -- Colour of your waypoint, on the map and on the in-game compass (0 - 255).
    WaypointColor = { r = 227, g = 86, b = 26 },

    -- The waypoint is removed when you get this close to it (meters, 0 = never).
    WaypointReachedDistance = 20,
}
