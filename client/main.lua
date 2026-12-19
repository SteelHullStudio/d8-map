-- d8-map client controller: opens the full-screen map page and answers its questions with the public
-- map natives (GetWorldMap, GetWorldMapPart, GetMapPOIs, GetMapBlips). The page asks for the data itself
-- through NUI callbacks, because one image part (about 110 KB) is larger than a single SendNUIMessage may be.

local isOpen = false
local waypoint = nil -- { x, y, z, label } as the server last told us
local player = { x = 0, z = 0, heading = 0 }

local function cfg(key, default)
    if Config and Config[key] ~= nil then return Config[key] end
    return default
end

-- The live position, when the game has the player loaded; otherwise the last one we heard of.
local function samplePlayer()
    local ped = PlayerPedId()
    local c = ped and GetEntityCoords(ped)
    if c then
        player.x, player.z = c.x or player.x, c.z or player.z
        player.heading = GetEntityHeading(ped) or player.heading
    end
    return player
end

local function openMap(opts)
    opts = type(opts) == 'table' and opts or {}
    local center = type(opts.center) == 'table' and tonumber(opts.center.x) and tonumber(opts.center.z)
        and { x = tonumber(opts.center.x), z = tonumber(opts.center.z) } or nil
    isOpen = true
    SetNuiFocus(true, true)
    local col = cfg('WaypointColor', {})
    SendNUIMessage({
        action = 'open',
        player = samplePlayer(),
        waypoint = waypoint or false,
        center = center or false,
        zoom = tonumber(opts.zoom) or false,
        settings = {
            key = cfg('Key', 'M') and tostring(cfg('Key', 'M')) or '',
            hd = cfg('HdByDefault', false) == true,
            showPois = cfg('ShowPOIs', true) ~= false,
            minTier = tonumber(cfg('MinTierShown', 1)) or 1,
            blipRefreshMs = math.max(500, math.floor((tonumber(cfg('BlipRefreshSeconds', 2)) or 2) * 1000)),
            waypointColor = { tonumber(col.r) or 227, tonumber(col.g) or 86, tonumber(col.b) or 26 },
        },
    })
end

local function closeMap()
    if not isOpen then return end
    isOpen = false
    SetNuiFocus(false, false)
    SendNUIMessage({ action = 'close' })
end

local function setLocalWaypoint(wp)
    waypoint = (type(wp) == 'table' and tonumber(wp.x) and tonumber(wp.z)) and wp or nil
    SendNUIMessage({ action = 'waypoint', waypoint = waypoint or false })
end

-- Position and heading for the arrow. The event only fires on real changes, so it costs nothing while standing still.
AddEventHandler('playerLocationChanged', function(loc)
    if type(loc) ~= 'table' or type(loc.pos) ~= 'table' then return end
    player.x, player.z = tonumber(loc.pos.x) or player.x, tonumber(loc.pos.z) or player.z
    player.heading = tonumber(loc.heading) or player.heading
    if isOpen then SendNUIMessage({ action = 'player', player = player }) end

    local reach = tonumber(cfg('WaypointReachedDistance', 20)) or 0
    if waypoint and reach > 0 then
        local dx, dz = player.x - waypoint.x, player.z - waypoint.z
        if dx * dx + dz * dz <= reach * reach then
            setLocalWaypoint(nil)
            TriggerServerEvent('d8-map:clearWaypoint')
            Notify('Waypoint reached', { type = 'success' })
        end
    end
end)

RegisterNetEvent('d8-map:waypoint', function(wp)
    setLocalWaypoint(wp)
end)

-- Local events so other resources (the showcase, a phone app, a tutorial) can open the map on a spot.
AddEventHandler('d8-map:open', function(opts) openMap(opts) end)
AddEventHandler('d8-map:close', function() closeMap() end)

-- An ensure while the map is open: give the cursor back before this instance goes away.
AddEventHandler('onClientResourceStop', function(name)
    if name == GetCurrentResourceName() then closeMap() end
end)

-- After an ensure the waypoint is only known to the server (kept on disk there): ask for it again.
AddEventHandler('onClientResourceStart', function(name, restarted)
    if name == GetCurrentResourceName() and restarted then TriggerServerEvent('d8-map:resync') end
end)

RegisterCommand('+d8_map', function()
    if isOpen then closeMap() else openMap() end
end, false)
RegisterCommand('-d8_map', function() end, false)
-- Key = false: no key of its own (another map on the server already uses M); open it with /+d8_map or the export
if cfg('Key', 'M') then RegisterKeyMapping('+d8_map', 'Open the world map', 'keyboard', tostring(cfg('Key', 'M'))) end

-- ---------------------------------------------------------------------------------------------------------
-- NUI callbacks: the page's only way to the map data. Each one is a thin wrapper around one public native,
-- so a copy of this resource shows exactly what a custom map needs.
-- ---------------------------------------------------------------------------------------------------------

RegisterNUICallback('mapInfo', function(data, cb)
    local m, why = GetWorldMap({ hd = data and data.hd == true })
    if not m then cb({ error = tostring(why or 'no world map') }) return end
    cb(m)
end)

RegisterNUICallback('mapPart', function(data, cb)
    local i = math.floor(tonumber(data and data.part) or 0)
    local part, why = GetWorldMapPart(i)
    if not part then cb({ error = tostring(why or 'no such part') }) return end
    cb({ data = part })
end)

RegisterNUICallback('pois', function(data, cb)
    local page, why = GetMapPOIs(math.max(0, math.floor(tonumber(data and data.offset) or 0)))
    if not page then cb({ error = tostring(why or 'no POIs') }) return end
    cb(page)
end)

RegisterNUICallback('blips', function(_, cb)
    cb({ blips = GetMapBlips() or {} })
end)

RegisterNUICallback('close', function(_, cb)
    closeMap()
    cb({ ok = true })
end)

RegisterNUICallback('setWaypoint', function(data, cb)
    local x, z = tonumber(data and data.x), tonumber(data and data.z)
    if not x or not z then cb({ ok = false }) return end
    TriggerServerEvent('d8-map:setWaypoint', x, z, tostring(data.label or 'Waypoint'):sub(1, 60))
    cb({ ok = true })
end)

RegisterNUICallback('clearWaypoint', function(_, cb)
    setLocalWaypoint(nil)
    TriggerServerEvent('d8-map:clearWaypoint')
    cb({ ok = true })
end)

exports('OpenMap', function(opts) openMap(opts) end)
exports('CloseMap', function() closeMap() end)
exports('IsOpen', function() return isOpen end)
