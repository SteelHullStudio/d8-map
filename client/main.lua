-- d8-map client controller: opens the full-screen map page and answers its questions with the public
-- map natives (GetWorldMap, GetWorldMapPart, GetMapPOIs, GetMapBlips). The page asks for the data itself
-- through NUI callbacks, because one image part (about 110 KB) is larger than a single SendNUIMessage may be.

local isOpen = false
local waypoint = nil -- { x, y, z, label } as the server last told us
local player = { x = 0, z = 0, heading = 0 }
local hudTheme = nil
-- Day8 gives the page the place itself while the map is open (SetNuiLocation), so a player who walks with the map closed
-- costs nothing. An older Day8 has only the event.
local setNuiLocation = rawget(_G, 'SetNuiLocation')

local CUSTOM_HUD_RESOURCES = { 'd8-custom-hud-v1', 'd8-custom-hud-v2', 'd8-custom-hud-v3', 'd8-custom-hud-v4', 'd8-custom-hud' }

local function readCustomHudTheme()
    if type(exports) ~= 'table' then return hudTheme end
    for i = 1, #CUSTOM_HUD_RESOURCES do
        local name = CUSTOM_HUD_RESOURCES[i]
        local ok, pal = pcall(function()
            local h = exports[name]
            if h and h.GetActiveTheme then return h:GetActiveTheme() end
            return nil
        end)
        if ok and type(pal) == 'table' then
            hudTheme = pal
            return hudTheme
        end
    end
    return hudTheme
end

local function cfg(key, default)
    if Config and Config[key] ~= nil then return Config[key] end
    return default
end

-- ---------------------------------------------------------------------------------------------------------------
-- Memory: what this player chose, kept on their own PC with Day8Core's client storage (SetResourceKvp in client
-- scripts, Day8Core 0.7.217 and newer). On an older Day8Core nothing is kept and the defaults apply, as before. A kept
-- value that is broken or from an older version never breaks anything: check() cleans it, or the default is used.
-- save() writes only when the value differs from what was kept, so it can be called on every change.
-- The same block is in d8-map, d8-minimap, d8-radar and d8-radio.
-- ---------------------------------------------------------------------------------------------------------------
local Memory = {}
do
    local set, get = rawget(_G, 'SetResourceKvp'), rawget(_G, 'GetResourceKvp')
    Memory.available = type(set) == 'function' and type(get) == 'function'
    local kept = {}
    local function encode(v, depth)
        depth = depth or 0
        if type(v) == 'table' and depth < 8 then
            local keys = {}
            for k in pairs(v) do keys[#keys + 1] = k end
            table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
            local parts = {}
            for _, k in ipairs(keys) do parts[#parts + 1] = tostring(k) .. '=' .. encode(v[k], depth + 1) end
            return '{' .. table.concat(parts, ',') .. '}'
        end
        return type(v) .. ':' .. tostring(v)
    end
    -- The kept value of key, cleaned by check(value) (returns the value to use, or nil), else fallback.
    -- place: nil for every server, 'server' for the server the player is on now.
    function Memory.load(key, check, fallback, place)
        local value = fallback
        if Memory.available then
            local ok, v = pcall(get, key, place)
            if ok and v ~= nil then
                local fine, clean = pcall(check, v)
                if fine and clean ~= nil then value = clean end
            end
        end
        kept[(place or '') .. '|' .. key] = encode(value)
        return value
    end
    -- Keeps value under key when it changed. True when it was written.
    function Memory.save(key, value, place)
        if not Memory.available then return false end
        local id, enc = (place or '') .. '|' .. key, encode(value)
        if kept[id] == enc then return false end
        kept[id] = enc
        return (pcall(set, key, value, place))
    end
end

-- The map choices the page sends: zoom, the layers shown, HD and the POI tiers. Only known fields with sensible
-- values are kept; nil when nothing usable is left.
local function cleanPrefs(data)
    if type(data) ~= 'table' then return nil end
    local out, any = {}, false
    local zoom = tonumber(data.zoom)
    if zoom and zoom == zoom and zoom > -math.huge and zoom < math.huge then
        out.zoom = math.floor(math.max(0.8, math.min(32, zoom)) * 100 + 0.5) / 100
        any = true
    end
    for _, k in ipairs({ 'showPois', 'showBlips', 'showNames', 'hd' }) do
        if type(data[k]) == 'boolean' then out[k] = data[k]; any = true end
    end
    -- Tiers as a string of digits ("12345"), so an empty choice survives the trip as "".
    if type(data.tiers) == 'string' and #data.tiers <= 12 then
        local seen, digits = {}, {}
        for d in data.tiers:gmatch('[0-5]') do
            if not seen[d] then seen[d] = true; digits[#digits + 1] = d end
        end
        table.sort(digits)
        out.tiers = table.concat(digits)
        any = true
    end
    return any and out or nil
end

-- The player's own map choices, the same on every server.
local prefs = Memory.load('prefs', cleanPrefs, nil)

-- The waypoint the player set themselves, for the server they are on (or the world of their own): it is there again when
-- they come back. One that another resource sets or clears through the exports counts for this session only.
local own = Memory.load('waypoint', function(v)
    local x, z = tonumber(type(v) == 'table' and v.x), tonumber(type(v) == 'table' and v.z)
    if not x or not z or x ~= x or z ~= z then return nil end
    return { x = x, z = z, label = tostring(v.label or 'Waypoint'):sub(1, 60) }
end, nil, 'server')

local function keepWaypoint(wp)
    if not wp and not own then return end
    own = wp
    Memory.save('waypoint', wp or {}, 'server')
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
    if setNuiLocation then setNuiLocation(true) end
    if type(TriggerEvent) == 'function' then TriggerEvent('d8-map:opened') end
    local col = cfg('WaypointColor', {})
    SendNUIMessage({
        action = 'open',
        player = samplePlayer(),
        waypoint = waypoint or false,
        center = center or false,
        zoom = tonumber(opts.zoom) or false,
        prefs = prefs or false,
        theme = readCustomHudTheme() or false,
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
    if setNuiLocation then setNuiLocation(false) end
    SendNUIMessage({ action = 'close' })
    if type(TriggerEvent) == 'function' then TriggerEvent('d8-map:closed') end
end

local function setLocalWaypoint(wp)
    waypoint = (type(wp) == 'table' and tonumber(wp.x) and tonumber(wp.z)) and wp or nil
    SendNUIMessage({ action = 'waypoint', waypoint = waypoint or false })
end

-- Is the player at the waypoint? Then it is cleared. Returns how far there still is to go, or nil without a waypoint.
local function checkWaypoint(x, z)
    local reach = tonumber(cfg('WaypointReachedDistance', 20)) or 0
    if not waypoint or reach <= 0 then return nil end
    local dx, dz = x - waypoint.x, z - waypoint.z
    local left = math.sqrt(dx * dx + dz * dz) - reach
    if left > 0 then return left end
    if own and math.abs(own.x - waypoint.x) < 1 and math.abs(own.z - waypoint.z) < 1 then keepWaypoint(nil) end
    setLocalWaypoint(nil)
    TriggerServerEvent('d8-map:clearWaypoint')
    Notify('Waypoint reached', { type = 'success' })
    return nil
end

-- Only while there is a waypoint: is the player there yet? Far away it looks once a second, close by up to ten times, so
-- that one beside the road is not missed at 200 km/h.
local watching = false
local function watchWaypoint()
    if watching or not setNuiLocation or not waypoint then return end
    watching = true
    CreateThread(function()
        local wait = 100
        while waypoint do
            Wait(wait)
            local pos = GetEntityCoords(PlayerPedId())
            local left = pos and checkWaypoint(pos.x, pos.z)
            wait = left and math.max(100, math.min(1000, math.floor(left / 80 * 1000))) or 1000
        end
        watching = false
    end)
end

if not setNuiLocation then
    AddEventHandler('playerLocationChanged', function(loc)
        if type(loc) ~= 'table' or type(loc.pos) ~= 'table' then return end
        player.x, player.z = tonumber(loc.pos.x) or player.x, tonumber(loc.pos.z) or player.z
        player.heading = tonumber(loc.heading) or player.heading
        if isOpen then SendNUIMessage({ action = 'player', player = player }) end
        checkWaypoint(player.x, player.z)
    end)
end

RegisterNetEvent('d8-map:waypoint', function(wp)
    setLocalWaypoint(wp)
    watchWaypoint()
end)

-- Local events so other resources (the showcase, a phone app, a tutorial) can open the map on a spot.
AddEventHandler('d8-map:open', function(opts) openMap(opts) end)
AddEventHandler('d8-map:close', function() closeMap() end)

-- Optional theme sync with d8-custom-hud when both run on the same server.
AddEventHandler('d8-custom-hud:themeChanged', function(palette)
    hudTheme = type(palette) == 'table' and palette or nil
    SendNUIMessage({ action = 'theme', theme = hudTheme or false })
end)

-- An ensure while the map is open: give the cursor back before this instance goes away.
AddEventHandler('onClientResourceStop', function(name)
    for i = 1, #CUSTOM_HUD_RESOURCES do
        if name == CUSTOM_HUD_RESOURCES[i] then
            hudTheme = nil
            SendNUIMessage({ action = 'theme', theme = false })
            break
        end
    end
    if name == GetCurrentResourceName() then closeMap() end
end)

-- After an ensure the server still knows the waypoint (kept on disk there): ask for it again. A player who comes back
-- gives the one they left with.
AddEventHandler('onClientResourceStart', function(name, restarted)
    if name ~= GetCurrentResourceName() then return end
    if restarted then
        TriggerServerEvent('d8-map:resync')
    elseif own then
        TriggerServerEvent('d8-map:resync', own.x, own.z, own.label)
    end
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

-- The page sends its choices when one changes and when the map closes; only a real change is written. A field the
-- page leaves out (the zoom, when the player did not zoom themselves) keeps what was kept.
RegisterNUICallback('prefs', function(data, cb)
    local clean = cleanPrefs(data)
    if clean then
        local merged = {}
        for k, v in pairs(prefs or {}) do merged[k] = v end
        for k, v in pairs(clean) do merged[k] = v end
        prefs = merged
        Memory.save('prefs', prefs)
    end
    cb({ ok = true })
end)

RegisterNUICallback('setWaypoint', function(data, cb)
    local x, z = tonumber(data and data.x), tonumber(data and data.z)
    if not x or not z then cb({ ok = false }) return end
    local label = tostring(data.label or 'Waypoint'):sub(1, 60)
    keepWaypoint({ x = x, z = z, label = label })
    TriggerServerEvent('d8-map:setWaypoint', x, z, label)
    cb({ ok = true })
end)

RegisterNUICallback('clearWaypoint', function(_, cb)
    keepWaypoint(nil)
    setLocalWaypoint(nil)
    TriggerServerEvent('d8-map:clearWaypoint')
    cb({ ok = true })
end)

exports('OpenMap', function(opts) openMap(opts) end)
exports('CloseMap', function() closeMap() end)
exports('IsOpen', function() return isOpen end)

-- For films and showcases (d8-tour): SetSpotlight({ place = 'center' | 'lift' | 'frame', scale = 2,
-- safe = { top = 0.12, bottom = 0.12, side = 0.04 }, by = 'd8-tour' }) shows this screen in the middle of the picture
-- and larger (center), above the bottom of the safe frame (lift), or a full-screen page inside it (frame); the parts are
-- of the screen. SetSpotlight(nil) puts it back. Nothing is saved, and it ends by itself when the resource `by` stops.
local spotlightBy = nil
exports('SetSpotlight', function(opts)
    if type(opts) ~= 'table' then opts = nil end
    spotlightBy = opts and opts.by or nil
    SendNUIMessage({ type = 'spotlight', opts = opts or false })
end)
AddEventHandler('onClientResourceStop', function(name)
    if spotlightBy ~= nil and name == spotlightBy then
        spotlightBy = nil
        SendNUIMessage({ type = 'spotlight', opts = false })
    end
end)
