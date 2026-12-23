-- d8-map server: one personal waypoint per player, shown as a blip only that player sees (map and compass).
-- Waypoints are also kept on disk so a live ensure does not wipe them. The one a player set is kept on their own PC as
-- well (client/main.lua): they give it back when they return.

local waypoints = {} -- [source] = { x, y, z, label }

local function cfg(key, default)
    if Config and Config[key] ~= nil then return Config[key] end
    return default
end

-- The blip id is distinctive so the page can leave our own blip out of the blip list (it draws the waypoint itself).
local function blipId(source) return 'd8map_wp_' .. tostring(source) end
local function kvpKey(source) return 'wp:' .. tostring(source) end

-- A stored waypoint only counts while the same account is still on that source:
-- after a disconnect or a server restart the source belongs to someone else and the entry is thrown away.
local function account(source) return tostring(GetPlayerSteamId(source) or GetPlayerName(source) or '') end

local function addWaypointBlip(source, wp)
    local c = cfg('WaypointColor', {})
    AddBlip(blipId(source), {
        pos = { x = wp.x, y = wp.y, z = wp.z },
        icon = 'ui_game_symbol_map_waypoint_set',
        label = wp.label,
        color = { r = tonumber(c.r) or 227, g = tonumber(c.g) or 86, b = tonumber(c.b) or 26 },
        visibleTo = { source },
    })
end

local function clearWaypoint(source)
    source = tonumber(source)
    if not source then return end
    if waypoints[source] then
        RemoveBlip(blipId(source))
        waypoints[source] = nil
    end
    DeleteResourceKvp(kvpKey(source))
    TriggerClientEvent('d8-map:waypoint', source, false)
end

local function setWaypoint(source, x, z, label)
    source, x, z = tonumber(source), tonumber(x), tonumber(z)
    if not source or not x or not z then return false end
    -- Points outside the world are refused: the page only sends what is on the image, so this is a bad request.
    local info = GetMapInfo()
    if info and info.minX and (x < info.minX or x > info.maxX or z < info.minZ or z > info.maxZ) then return false end
    label = tostring(label or 'Waypoint'):sub(1, 60)
    if label == '' then label = 'Waypoint' end
    local wp = { x = x, y = GetTerrainHeight(x, z) or 0, z = z, label = label }
    waypoints[source] = wp
    addWaypointBlip(source, wp)
    SetResourceKvp(kvpKey(source), { account = account(source), x = wp.x, y = wp.y, z = wp.z, label = wp.label })
    TriggerClientEvent('d8-map:waypoint', source, wp)
    return true
end

RegisterNetEvent('d8-map:setWaypoint', {
    rate = 4,
    burst = 8,
    maxBytes = 256,
    args = { 'number', 'number', 'string?' },
}, function(x, z, label)
    local source = source
    setWaypoint(source, x, z, label)
end)

RegisterNetEvent('d8-map:clearWaypoint', {
    rate = 4,
    burst = 8,
    maxBytes = 64,
    args = {},
}, function()
    local source = source
    clearWaypoint(source)
end)

RegisterNetEvent('d8-map:resync', {
    rate = 1,
    burst = 3,
    maxBytes = 256,
    args = { 'number?', 'number?', 'string?' },
}, function(x, z, label)
    local source = source
    if waypoints[source] then
        TriggerClientEvent('d8-map:waypoint', source, waypoints[source])
    elseif x and z then
        setWaypoint(source, x, z, label)
    end
end)

-- =============================================================================
-- The game's own map: one press of M, one map
-- =============================================================================
-- The game opens its map window on M too (PermanentActions.Map). While d8-map runs on that key, the game's map window
-- is switched off with the world system 'map' and handed back with ResetWorldSystem when d8-map stops. A Lua switch is
-- the server's, not this resource's: nothing undoes it on its own, so this keeps track of whether it was ours.
local replacedGameMap = false

local function ownerSetsMap()
    local ok, v = pcall(GetConvar, 'day8_map', '')
    return ok and type(v) == 'string' and v ~= ''
end

local function replaceGameMap()
    if cfg('ReplaceGameMap', true) ~= true or not cfg('Key', 'M') then return end
    if type(rawget(_G, 'SetWorldSystem')) ~= 'function' or type(rawget(_G, 'GetWorldSystem')) ~= 'function' then return end
    if ownerSetsMap() then return end                  -- day8_map in day8.cfg: the owner's choice
    local ok, on = pcall(GetWorldSystem, 'map')
    if not ok or on == false then return end           -- already off: a game mode or another resource decided
    if pcall(SetWorldSystem, 'map', false) then replacedGameMap = true end
end

local function handBackGameMap()
    if not replacedGameMap then return end
    replacedGameMap = false
    if type(rawget(_G, 'ResetWorldSystem')) == 'function' then pcall(ResetWorldSystem, 'map') end
end

-- A new game mode resets every Lua switch: switch the game's map off again if it came back on.
AddEventHandler('gameModeChanged', function()
    replacedGameMap = false
    replaceGameMap()
end)

AddEventHandler('onResourceStop', function(name)
    if name == GetCurrentResourceName() then handBackGameMap() end
end)

-- Back after an ensure: bring the waypoints of players who are still on (same account) back, drop the rest.
AddEventHandler('onResourceStart', function(name)
    if name ~= GetCurrentResourceName() then return end
    replaceGameMap()
    local online = {}
    for _, s in ipairs(GetPlayers() or {}) do online[tostring(s)] = account(tonumber(s) or s) end
    for _, key in ipairs(GetResourceKvpKeys('wp:') or {}) do
        local s = key:match('^wp:(%d+)$')
        local wp = GetResourceKvp(key)
        if s and online[s] and type(wp) == 'table' and online[s] == tostring(wp.account)
            and tonumber(wp.x) and tonumber(wp.z) then
            local src = tonumber(s)
            waypoints[src] = { x = tonumber(wp.x), y = tonumber(wp.y) or 0, z = tonumber(wp.z), label = tostring(wp.label or 'Waypoint') }
            addWaypointBlip(src, waypoints[src])
        else
            DeleteResourceKvp(key)
        end
    end
end)

AddEventHandler('playerDropped', function(player)
    local source = tonumber(type(player) == 'table' and player.source or player)
    if not source then return end
    if waypoints[source] then RemoveBlip(blipId(source)) end
    waypoints[source] = nil
    DeleteResourceKvp(kvpKey(source))
end)

exports('SetWaypoint', function(source, x, z, label) return setWaypoint(source, x, z, label) end)
exports('ClearWaypoint', function(source) clearWaypoint(source) end)
