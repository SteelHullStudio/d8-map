// d8-map: full-screen canvas world map. All data comes from the client Lua through NUI callbacks that wrap
// the public natives GetWorldMap, GetWorldMapPart, GetMapPOIs and GetMapBlips.
// Open the page with ?demo=1 in a browser to see it with generated data.
(() => {
    const RES_NAME = typeof GetParentResourceName === 'function' ? GetParentResourceName() : 'd8-map';
    const DEMO = /[?&]demo=1\b/.test(location.search);

    const $ = (id) => document.getElementById(id);
    const rootEl = $('map-root');
    const stage = $('stage');
    const canvas = $('map-canvas');
    const ctx = canvas.getContext('2d');
    const loadingEl = $('loading');
    const tipEl = $('tip');
    const toastEl = $('toast');

    // Tier colours run from calm to dangerous; traders and blips get their own colours so they stand out.
    const TIER_COLORS = ['#8a7f74', '#b9ad9f', '#d8b33a', '#e8902c', '#e3561a', '#d63a2a'];
    const TRADER_COLOR = '#8fcf3c';
    const BLIP_COLOR = '#4fa3e3';
    const MIN_ZOOM = 0.8;
    const MAX_ZOOM = 32;

    const state = {
        open: false,
        openedAt: 0,
        info: null,
        img: null,
        loadToken: 0,
        poisLoaded: false,
        pois: [],
        blips: [],
        player: { x: 0, z: 0, heading: 0 },
        waypoint: null,
        camX: 0,
        camZ: 0,
        zoom: 1.5,
        fit: 1,
        hover: null,
        showPois: true,
        showBlips: true,
        showNames: true,
        hd: false,
        tiers: new Set([1, 2, 3, 4, 5]),
        settingsApplied: false,
        prefsApplied: false,
        ownZoom: null, // the zoom the player chose (wheel, buttons); a zoom asked for by whatever opened the map is not kept
        key: 'm',
        blipRefreshMs: 2000,
        blipTimer: null,
        wpColor: '#e3561a',
    };

    // ------------------------------------------------------------------ helpers

    function post(name, body) {
        if (DEMO) return Promise.resolve(demoAnswer(name, body || {}));
        return fetch(`https://${RES_NAME}/${name}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {}),
        }).then((r) => r.json()).catch(() => ({}));
    }

    const dpr = () => window.devicePixelRatio || 1;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    // 7 Days to Die: +x is east, +z is north. Negative values read as west / south.
    const fmtCoord = (x, z) => `${Math.abs(Math.round(x))} ${x >= 0 ? 'E' : 'W'} · ${Math.abs(Math.round(z))} ${z >= 0 ? 'N' : 'S'}`;
    const dist = (o) => Math.round(Math.hypot(o.x - state.player.x, o.z - state.player.z));
    const fmtDist = (m) => (m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m');
    const isTrader = (p) => String(p.name || '').toLowerCase().includes('trader') || String(p.label || '').toLowerCase().includes('trader');
    const tierOf = (p) => Math.max(0, Math.min(5, Number(p.tier) || 0));
    const isOwnWaypointBlip = (b) => String(b.id || '').includes('d8map_wp_');

    function blipColor(b) {
        // Blip colours come as [r, g, b] in 0..1 from the game; fall back to the blip blue.
        const c = b.color;
        if (Array.isArray(c) && c.length === 3) {
            const k = c.some((v) => Number(v) > 1) ? 1 : 255;
            return `rgb(${c.map((v) => Math.round(Number(v) * k)).join(',')})`;
        }
        return BLIP_COLOR;
    }

    function scale() { return state.fit * state.zoom; }
    function toScreen(x, z) {
        const s = scale();
        return [canvas.width / 2 + (x - state.camX) * s, canvas.height / 2 - (z - state.camZ) * s];
    }
    function toWorld(sx, sy) {
        const s = scale();
        return [state.camX + (sx - canvas.width / 2) / s, state.camZ - (sy - canvas.height / 2) / s];
    }
    function eventPoint(e) {
        const rect = canvas.getBoundingClientRect();
        return [(e.clientX - rect.left) * dpr(), (e.clientY - rect.top) * dpr()];
    }

    function resize() {
        canvas.width = Math.max(1, Math.round(stage.clientWidth * dpr()));
        canvas.height = Math.max(1, Math.round(stage.clientHeight * dpr()));
        if (state.info) state.fit = Math.min(canvas.width, canvas.height) / (state.info.size || 6144);
        draw();
    }

    function toast(text) {
        toastEl.textContent = text;
        toastEl.classList.remove('hidden');
        clearTimeout(toast.timer);
        toast.timer = setTimeout(() => toastEl.classList.add('hidden'), 2200);
    }

    function visiblePois() {
        if (!state.showPois) return [];
        return state.pois.filter((p) => isTrader(p) || state.tiers.has(tierOf(p)));
    }

    function visibleBlips() {
        if (!state.showBlips) return [];
        return state.blips.filter((b) => !isOwnWaypointBlip(b));
    }

    // ------------------------------------------------------------------ drawing

    function draw() {
        if (!state.open) return;
        const W = canvas.width;
        const H = canvas.height;
        const r = dpr();
        ctx.fillStyle = '#0d0a08';
        ctx.fillRect(0, 0, W, H);
        const info = state.info;
        if (!info) return;

        const [x0, y0] = toScreen(info.minX, info.maxZ);
        const [x1, y1] = toScreen(info.maxX, info.minZ);
        if (state.img) {
            // Crisp pixels when zoomed far in, smooth when zoomed out.
            ctx.imageSmoothingEnabled = state.zoom < 4;
            ctx.drawImage(state.img, x0, y0, x1 - x0, y1 - y0);
        }
        ctx.strokeStyle = 'rgba(245, 235, 226, 0.18)';
        ctx.lineWidth = r;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);

        drawPois(W, H, r);
        drawBlips(W, H, r);
        drawWaypoint(r);
        drawPlayer(r);
        $('zoom-tag').textContent = state.zoom.toFixed(1) + 'x';
    }

    function inView(sx, sy, W, H) { return sx > -60 && sy > -60 && sx < W + 60 && sy < H + 60; }

    function drawPois(W, H, r) {
        const list = visiblePois();
        if (!list.length) return;
        const big = state.zoom >= 3;
        ctx.font = `500 ${11 * r}px "Inter", sans-serif`;
        // Ordinary POIs first, traders on top.
        for (const p of list) {
            if (isTrader(p)) continue;
            const [sx, sy] = toScreen(p.x, p.z);
            if (!inView(sx, sy, W, H)) continue;
            // At high zoom a POI shows its real footprint; further out it is a dot.
            const s = scale();
            const fw = (Number(p.sizeX) || 0) * s;
            const fh = (Number(p.sizeZ) || 0) * s;
            const col = TIER_COLORS[tierOf(p)];
            if (state.zoom >= 3 && fw > 10 * r && fh > 10 * r) {
                ctx.fillStyle = col + '33';
                ctx.strokeStyle = col;
                ctx.lineWidth = r;
                ctx.fillRect(sx - fw / 2, sy - fh / 2, fw, fh);
                ctx.strokeRect(sx - fw / 2, sy - fh / 2, fw, fh);
            }
            ctx.fillStyle = col;
            ctx.strokeStyle = 'rgba(13, 10, 8, 0.8)';
            ctx.lineWidth = r;
            ctx.beginPath();
            ctx.arc(sx, sy, (big ? 4 : 2.6) * r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            if (state.showNames && (state.zoom >= 5 || p === state.hover)) label(p.label || p.name, sx, sy - 8 * r, '#f5ebe2');
        }
        ctx.font = `600 ${12 * r}px "Inter", sans-serif`;
        for (const p of list) {
            if (!isTrader(p)) continue;
            const [sx, sy] = toScreen(p.x, p.z);
            if (!inView(sx, sy, W, H)) continue;
            diamond(sx, sy, 7 * r, TRADER_COLOR);
            if (state.showNames && (state.zoom >= 1.5 || p === state.hover)) label(p.label || p.name, sx, sy - 11 * r, TRADER_COLOR);
        }
    }

    function drawBlips(W, H, r) {
        ctx.font = `600 ${12 * r}px "Inter", sans-serif`;
        for (const b of visibleBlips()) {
            const [sx, sy] = toScreen(b.x, b.z);
            if (!inView(sx, sy, W, H)) continue;
            pin(sx, sy, blipColor(b), b === state.hover ? 1.25 : 1);
            if (state.showNames && b.label && (state.zoom >= 1.6 || b === state.hover)) label(b.label, sx, sy - 20 * r, '#f5ebe2');
        }
    }

    function drawWaypoint(r) {
        const wp = state.waypoint;
        if (!wp) return;
        const [wx, wy] = toScreen(wp.x, wp.z);
        const [px, py] = toScreen(state.player.x, state.player.z);
        ctx.setLineDash([6 * r, 6 * r]);
        ctx.strokeStyle = state.wpColor;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 2 * r;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(wx, wy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        pin(wx, wy, state.wpColor, 1.4);
        ctx.font = `600 ${12 * r}px "Inter", sans-serif`;
        label(`${wp.label || 'Waypoint'} · ${fmtDist(dist(wp))}`, wx, wy - 27 * r, '#f5ebe2');
    }

    function drawPlayer(r) {
        const p = state.player;
        const [px, py] = toScreen(p.x, p.z);
        ctx.save();
        ctx.translate(px, py);
        // A soft ring so the arrow is easy to find on a busy map.
        ctx.fillStyle = 'rgba(227, 86, 26, 0.22)';
        ctx.beginPath();
        ctx.arc(0, 0, 16 * r, 0, Math.PI * 2);
        ctx.fill();
        // Heading: 0 = north (up), 90 = east, the same way canvas rotation turns.
        ctx.rotate(((Number(p.heading) || 0) * Math.PI) / 180);
        ctx.fillStyle = '#f5ebe2';
        ctx.strokeStyle = '#e3561a';
        ctx.lineWidth = 2 * r;
        ctx.beginPath();
        ctx.moveTo(0, -11 * r);
        ctx.lineTo(8 * r, 9 * r);
        ctx.lineTo(0, 4 * r);
        ctx.lineTo(-8 * r, 9 * r);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        ctx.restore();
    }

    function label(text, sx, sy, color) {
        const r = dpr();
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3 * r;
        ctx.strokeStyle = 'rgba(13, 10, 8, 0.85)';
        ctx.fillStyle = color;
        ctx.strokeText(text, sx, sy);
        ctx.fillText(text, sx, sy);
        ctx.textAlign = 'start';
    }

    function diamond(sx, sy, s, color) {
        ctx.fillStyle = color;
        ctx.strokeStyle = 'rgba(13, 10, 8, 0.85)';
        ctx.lineWidth = 1.5 * dpr();
        ctx.beginPath();
        ctx.moveTo(sx, sy - s);
        ctx.lineTo(sx + s, sy);
        ctx.lineTo(sx, sy + s);
        ctx.lineTo(sx - s, sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }

    // A map pin whose tip sits on the point.
    function pin(sx, sy, color, k) {
        const r = dpr() * k;
        ctx.fillStyle = color;
        ctx.strokeStyle = 'rgba(13, 10, 8, 0.85)';
        ctx.lineWidth = 1.5 * dpr();
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.bezierCurveTo(sx - 7 * r, sy - 9 * r, sx - 7 * r, sy - 17 * r, sx, sy - 17 * r);
        ctx.bezierCurveTo(sx + 7 * r, sy - 17 * r, sx + 7 * r, sy - 9 * r, sx, sy);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f5ebe2';
        ctx.beginPath();
        ctx.arc(sx, sy - 11.5 * r, 2.6 * r, 0, Math.PI * 2);
        ctx.fill();
    }

    // ------------------------------------------------------------------ picking

    // Nearest blip or POI under the cursor (pins are picked by their head, POIs by their centre).
    function pick(sx, sy) {
        const r = dpr();
        let best = null;
        let bestD = (12 * r) ** 2;
        const test = (o, lift) => {
            const [x, y] = toScreen(o.x, o.z);
            const d = (x - sx) ** 2 + (y - lift - sy) ** 2;
            if (d < bestD) { bestD = d; best = o; }
        };
        for (const b of visibleBlips()) test(b, 11 * r);
        for (const p of visiblePois()) test(p, 0);
        return best;
    }

    function nearWaypoint(sx, sy) {
        if (!state.waypoint) return false;
        const r = dpr();
        const [x, y] = toScreen(state.waypoint.x, state.waypoint.z);
        // Anywhere on the pin, from its tip up to its head.
        return Math.abs(x - sx) < 12 * r && sy <= y + 4 * r && sy >= y - 26 * r;
    }

    function describe(o) {
        if (o.sizeX !== undefined) return `${isTrader(o) ? 'Trader' : 'POI · tier ' + tierOf(o)} · ${fmtDist(dist(o))}`;
        return `Blip · ${fmtDist(dist(o))}`;
    }

    // ------------------------------------------------------------------ waypoint

    function renderWaypoint() {
        const wp = state.waypoint;
        $('wp-card').classList.toggle('set', !!wp);
        $('btn-wp-show').disabled = !wp;
        $('btn-wp-clear').disabled = !wp;
        $('wp-text').innerHTML = wp
            ? `<b>${esc(wp.label || 'Waypoint')}</b>${esc(fmtCoord(wp.x, wp.z))} · ${esc(fmtDist(dist(wp)))}`
            : 'None set. Right-click the map to place one.';
    }

    function setWaypoint(x, z, labelText) {
        const info = state.info;
        if (info && (x < info.minX || x > info.maxX || z < info.minZ || z > info.maxZ)) {
            toast('That is outside the world');
            return;
        }
        const text = labelText || 'Waypoint';
        // Drawn at once; the server answers with the stored waypoint (with its ground height) a moment later.
        state.waypoint = { x, z, label: text };
        renderWaypoint();
        draw();
        toast(`Waypoint set: ${text}`);
        post('setWaypoint', { x, z, label: text });
    }

    function clearWaypoint() {
        if (!state.waypoint) return;
        state.waypoint = null;
        renderWaypoint();
        draw();
        toast('Waypoint cleared');
        post('clearWaypoint');
    }

    function rightClick(e) {
        const [sx, sy] = eventPoint(e);
        if (nearWaypoint(sx, sy)) { clearWaypoint(); return; }
        const hit = pick(sx, sy);
        if (hit) { setWaypoint(hit.x, hit.z, hit.label || hit.name); return; }
        const [wx, wz] = toWorld(sx, sy);
        setWaypoint(wx, wz, 'Waypoint');
    }

    // ------------------------------------------------------------------ loading

    async function loadImage() {
        const token = ++state.loadToken;
        const what = state.hd ? 'Loading the HD map' : 'Loading the map';
        loadingEl.classList.remove('hidden');
        loadingEl.textContent = what + '...';
        // The first call for a world can take a few seconds while the game makes the image.
        const m = await post('mapInfo', { hd: state.hd });
        if (token !== state.loadToken) return null;
        if (!m || m.error || !m.size) {
            loadingEl.textContent = 'The map is not available' + (m && m.error ? `: ${m.error}` : '');
            return null;
        }
        state.info = m;
        state.fit = Math.min(canvas.width, canvas.height) / (m.size || 6144);
        $('world-name').textContent = (m.world || '') + (m.hd ? ' · HD' : '');
        draw();

        const parts = [];
        for (let i = 1; i <= (m.imageParts || 0); i++) {
            loadingEl.textContent = `${what}... ${Math.round(((i - 1) / m.imageParts) * 100)}%`;
            const part = await post('mapPart', { part: i });
            if (token !== state.loadToken) return null;
            if (!part || part.error || typeof part.data !== 'string') {
                loadingEl.textContent = 'The map image could not be loaded';
                return m;
            }
            parts.push(part.data);
        }
        if (!parts.length) {
            loadingEl.textContent = 'No map image for this world';
            return m;
        }
        const img = new Image();
        img.onload = () => {
            if (token !== state.loadToken) return;
            state.img = img;
            loadingEl.classList.add('hidden');
            draw();
        };
        img.onerror = () => { loadingEl.textContent = 'The map image could not be loaded'; };
        img.src = parts.join('');
        return m;
    }

    async function loadPois() {
        if (state.poisLoaded) return;
        const list = [];
        // GetMapPOIs pages 500 at a time; next is nil after the last page.
        for (let off = 0; off !== null && off !== undefined && list.length < 50000;) {
            const page = await post('pois', { offset: off });
            if (!page || !Array.isArray(page.pois)) break;
            for (const p of page.pois) list.push(p);
            off = page.next;
        }
        state.pois = list;
        state.poisLoaded = true;
        $('stat-pois').textContent = `${list.length} POIs`;
        draw();
    }

    async function loadBlips() {
        const res = await post('blips');
        const list = res && Array.isArray(res.blips) ? res.blips : (Array.isArray(res) ? res : []);
        state.blips = list;
        $('stat-blips').textContent = `${visibleBlips().length} blips`;
        draw();
    }

    async function loadAll() {
        if (!state.info || !state.img) {
            const m = await loadImage();
            if (!m) return;
        }
        await loadPois();
    }

    // ------------------------------------------------------------------ open / close

    function applySettings(s) {
        if (!s || state.settingsApplied) return;
        state.settingsApplied = true;
        state.key = String(s.key || 'M').toLowerCase();
        $('help-key').textContent = String(s.key || 'M').toUpperCase();
        state.showPois = s.showPois !== false;
        const minTier = Math.max(0, Math.min(5, Number(s.minTier) || 0));
        state.tiers = new Set([0, 1, 2, 3, 4, 5].filter((t) => t >= minTier));
        state.blipRefreshMs = Math.max(500, Number(s.blipRefreshMs) || 2000);
        if (Array.isArray(s.waypointColor) && s.waypointColor.length === 3) state.wpColor = `rgb(${s.waypointColor.map((v) => Math.round(Number(v) || 0)).join(',')})`;
        // The player's own HD choice wins over the server default (page storage, for a Day8Core without client storage).
        let saved = null;
        try { saved = localStorage.getItem('d8_map_hd'); } catch (e) { saved = null; }
        state.hd = saved === null ? s.hd === true : saved === '1';
        renderToggles();
    }

    // The choices the client kept for this player (Day8Core client storage). Anything missing or odd keeps the default.
    function applyPrefs(p) {
        if (!p || typeof p !== 'object' || state.prefsApplied) return;
        state.prefsApplied = true;
        const z = Number(p.zoom);
        if (Number.isFinite(z) && z > 0) state.zoom = state.ownZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
        ['showPois', 'showBlips', 'showNames', 'hd'].forEach((k) => { if (typeof p[k] === 'boolean') state[k] = p[k]; });
        if (typeof p.tiers === 'string') state.tiers = new Set([0, 1, 2, 3, 4, 5].filter((t) => p.tiers.includes(String(t))));
        renderToggles();
    }

    // Tell the client what the player chose now; the client writes it only when it changed.
    function rememberPrefs() {
        if (DEMO || !state.settingsApplied) return;
        const p = {
            showPois: state.showPois,
            showBlips: state.showBlips,
            showNames: state.showNames,
            hd: state.hd,
            tiers: [...state.tiers].sort().join(''),
        };
        if (state.ownZoom) p.zoom = Math.round(state.ownZoom * 100) / 100;
        post('prefs', p);
    }

    function openMap(d) {
        applySettings(d.settings);
        applyPrefs(d.prefs);
        if (d.player) state.player = { x: Number(d.player.x) || 0, z: Number(d.player.z) || 0, heading: Number(d.player.heading) || 0 };
        if (d.waypoint !== undefined) state.waypoint = d.waypoint || null;
        state.open = true;
        state.openedAt = Date.now();
        rootEl.classList.remove('hidden');
        const c = d.center && Number.isFinite(Number(d.center.x)) ? d.center : state.player;
        state.camX = Number(c.x) || 0;
        state.camZ = Number(c.z) || 0;
        // A zoom asked for by the opener wins; otherwise the player's own last zoom stays (kept between sessions too).
        if (Number(d.zoom) > 0) state.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(d.zoom)));
        else if (!(state.zoom >= MIN_ZOOM)) state.zoom = 1.5;
        $('me').textContent = 'You · ' + fmtCoord(state.player.x, state.player.z);
        renderWaypoint();
        resize();
        loadAll();
        loadBlips();
        clearInterval(state.blipTimer);
        state.blipTimer = setInterval(loadBlips, state.blipRefreshMs);
    }

    function closeMap() {
        if (state.open) rememberPrefs();
        state.open = false;
        rootEl.classList.add('hidden');
        tipEl.classList.add('hidden');
        clearInterval(state.blipTimer);
        state.blipTimer = null;
        state.hover = null;
    }

    function requestClose() {
        if (DEMO) { closeMap(); return; }
        post('close');
    }

    // ------------------------------------------------------------------ controls

    function zoomAt(sx, sy, factor) {
        const [wx, wz] = toWorld(sx, sy);
        state.zoom = state.ownZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom * factor));
        const [nx, nz] = toWorld(sx, sy);
        // Keep the point under the cursor where it is.
        state.camX += wx - nx;
        state.camZ += wz - nz;
        draw();
    }

    function focusOn(o, minZoom) {
        state.camX = o.x;
        state.camZ = o.z;
        if (minZoom && state.zoom < minZoom) state.zoom = state.ownZoom = minZoom;
        draw();
    }

    function renderToggles() {
        $('btn-pois').classList.toggle('active', state.showPois);
        $('btn-blips').classList.toggle('active', state.showBlips);
        $('btn-names').classList.toggle('active', state.showNames);
        $('btn-hd').classList.toggle('active', state.hd);
        $('tiers').innerHTML = [0, 1, 2, 3, 4, 5].map((t) =>
            `<button class="seg-btn${state.tiers.has(t) ? ' active' : ''}" data-tier="${t}"><i class="dot" style="background:${TIER_COLORS[t]}"></i>${t}</button>`).join('');
    }

    stage.addEventListener('wheel', (e) => {
        e.preventDefault();
        const [sx, sy] = eventPoint(e);
        zoomAt(sx, sy, e.deltaY < 0 ? 1.2 : 1 / 1.2);
    }, { passive: false });

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    stage.addEventListener('mousedown', (e) => {
        if (e.target !== canvas) return;
        if (e.button === 0) {
            dragging = true;
            lastX = e.clientX;
            lastY = e.clientY;
            stage.classList.add('drag');
        } else if (e.button === 2) {
            // The right button is read here directly: the page is drawn off-screen, where contextmenu may not come.
            e.preventDefault();
            rightAt = Date.now();
            rightClick(e);
        }
    });

    let rightAt = 0;
    stage.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (Date.now() - rightAt > 400 && e.target === canvas) rightClick(e);
    });

    window.addEventListener('mouseup', (e) => {
        if (e.button !== 0) return;
        dragging = false;
        stage.classList.remove('drag');
    });

    window.addEventListener('mousemove', (e) => {
        if (!state.open) return;
        if (dragging) {
            const s = scale() / dpr();
            state.camX -= (e.clientX - lastX) / s;
            state.camZ += (e.clientY - lastY) / s;
            lastX = e.clientX;
            lastY = e.clientY;
            tipEl.classList.add('hidden');
            draw();
            return;
        }
        if (e.target !== canvas) { tipEl.classList.add('hidden'); return; }
        const [sx, sy] = eventPoint(e);
        const [wx, wz] = toWorld(sx, sy);
        $('cursor').textContent = fmtCoord(wx, wz);
        const hit = pick(sx, sy);
        if (hit !== state.hover) { state.hover = hit; draw(); }
        if (hit) {
            const rect = stage.getBoundingClientRect();
            tipEl.innerHTML = `<b>${esc(hit.label || hit.name)}</b>${esc(describe(hit))}`;
            tipEl.style.left = (e.clientX - rect.left) + 'px';
            tipEl.style.top = (e.clientY - rect.top) + 'px';
            tipEl.classList.remove('hidden');
        } else {
            tipEl.classList.add('hidden');
        }
    });

    $('tiers').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tier]');
        if (!btn) return;
        const t = Number(btn.dataset.tier);
        if (state.tiers.has(t)) state.tiers.delete(t); else state.tiers.add(t);
        renderToggles();
        rememberPrefs();
        draw();
    });

    $('btn-pois').addEventListener('click', () => { state.showPois = !state.showPois; renderToggles(); rememberPrefs(); draw(); });
    $('btn-blips').addEventListener('click', () => { state.showBlips = !state.showBlips; renderToggles(); rememberPrefs(); draw(); });
    $('btn-names').addEventListener('click', () => { state.showNames = !state.showNames; renderToggles(); rememberPrefs(); draw(); });
    $('btn-hd').addEventListener('click', () => {
        state.hd = !state.hd;
        try { localStorage.setItem('d8_map_hd', state.hd ? '1' : '0'); } catch (e) { /* page storage may be off */ }
        renderToggles();
        rememberPrefs();
        state.img = null;
        loadImage();
    });
    $('btn-wp-show').addEventListener('click', () => { if (state.waypoint) focusOn(state.waypoint, 3); });
    $('btn-wp-clear').addEventListener('click', clearWaypoint);
    $('btn-close').addEventListener('click', requestClose);
    $('btn-zoom-in').addEventListener('click', () => zoomAt(canvas.width / 2, canvas.height / 2, 1.5));
    $('btn-zoom-out').addEventListener('click', () => zoomAt(canvas.width / 2, canvas.height / 2, 1 / 1.5));
    $('btn-center').addEventListener('click', () => focusOn(state.player));

    window.addEventListener('resize', () => { if (state.open) resize(); });

    window.addEventListener('keydown', (e) => {
        if (!state.open || e.repeat) return;
        // The key press that opened the map can arrive here too: ignore it for a moment.
        if (Date.now() - state.openedAt < 250) return;
        const k = String(e.key || '').toLowerCase();
        if (e.key === 'Escape' || k === state.key) {
            e.preventDefault();
            requestClose();
        } else if (k === 'c') {
            focusOn(state.player);
        }
    });

    function showPlayer(x, z, heading) {
        state.player = { x: Number(x) || 0, z: Number(z) || 0, heading: Number(heading) || 0 };
        $('me').textContent = 'You · ' + fmtCoord(state.player.x, state.player.z);
        renderWaypoint();
        draw();
    }

    // SetSpotlight from client Lua (d8-tour and other films): { place = 'center' | 'lift' | 'frame', scale,
    // safe = { top, bottom, side } } in parts of the screen. center: in the middle of the safe frame, larger; lift: where
    // it is, but above the frame's bottom edge; frame: a full-screen page inside the frame. false puts it back. Only
    // the properties it set are put back, and nothing is saved.
    function spotlight(el, opts, place) {
        if (!el) return;
        const was = el._spot || {};
        for (const k in was) {
            if (was[k][0]) el.style.setProperty(k, was[k][0], was[k][1]); else el.style.removeProperty(k);
        }
        el._spot = null;
        if (opts && typeof opts === 'object') {
            const s = opts.safe || {};
            const part = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d) * 100;
            const top = part(s.top, 0.12), bottom = part(s.bottom, 0.12), side = part(s.side, 0.04);
            const how = opts.place || place;
            let props;
            if (how === 'frame') {
                props = { position: 'fixed', top: top + 'vh', bottom: bottom + 'vh', left: side + 'vw', right: side + 'vw', width: 'auto', height: 'auto' };
            } else if (how === 'lift') {
                props = { bottom: `calc(${bottom}vh + 2vh)`, top: 'auto' };
            } else {
                const r = el.getBoundingClientRect();   // as the page draws it now
                const room = Math.min(innerHeight * (100 - top - bottom) / 100 / Math.max(1, r.height),
                    innerWidth * (100 - 2 * side) / 100 / Math.max(1, r.width));
                const k = Math.max(1, Math.min(Number(opts.scale) || 2, room * 0.92));
                props = { position: 'fixed', left: '50%', top: (top + 100 - bottom) / 2 + 'vh', right: 'auto', bottom: 'auto', margin: '0',
                    transform: `translate(-50%, -50%) scale(${k.toFixed(3)})`, 'transform-origin': '50% 50%' };
            }
            const keep = {};
            for (const k in props) {
                keep[k] = [el.style.getPropertyValue(k), el.style.getPropertyPriority(k)];
                el.style.setProperty(k, props[k], 'important');
            }
            el._spot = keep;
        }
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));   // a canvas page measures itself again
    }

    function applyTheme(theme) {
        const root = document.documentElement.style;
        const props = ['--bg', '--deep', '--panel', '--panel-alt', '--border', '--text', '--muted', '--accent', '--accent-hover'];
        if (!theme || typeof theme !== 'object') {
            props.forEach((p) => root.removeProperty(p));
            return;
        }
        if (theme.panel) { root.setProperty('--bg', theme.panel); root.setProperty('--deep', theme.panel); root.setProperty('--panel', theme.panel); }
        if (theme.panelAlt) root.setProperty('--panel-alt', theme.panelAlt);
        if (theme.border) root.setProperty('--border', theme.border);
        if (theme.text) root.setProperty('--text', theme.text);
        if (theme.muted) root.setProperty('--muted', theme.muted);
        if (theme.accent) root.setProperty('--accent', theme.accent);
        if (theme.accentBright) root.setProperty('--accent-hover', theme.accentBright);
    }

    window.addEventListener('message', (e) => {
        const d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.type === 'spotlight') { spotlight(document.getElementById('map-root'), d.opts, 'frame'); return; }
        if (d.type === 'day8:location') {   // from Day8 itself, while the map is open
            const at = d.location;
            if (state.open && at && at.pos) showPlayer(at.pos.x, at.pos.z, at.heading);
        } else if (d.action === 'open') {
            if (d.theme !== undefined) applyTheme(d.theme);
            openMap(d);
        } else if (d.action === 'theme') {
            applyTheme(d.theme);
        } else if (d.action === 'close') {
            closeMap();
        } else if (d.action === 'player' && d.player) {
            showPlayer(d.player.x, d.player.z, d.player.heading);
        } else if (d.action === 'waypoint') {
            state.waypoint = d.waypoint || null;
            renderWaypoint();
            draw();
        }
    });

    // ------------------------------------------------------------------ demo mode (browser only)

    let demo = null;
    function demoAnswer(name, body) {
        if (!demo) demo = makeDemo();
        if (name === 'mapInfo') return Object.assign({}, demo.info, { hd: body.hd === true });
        if (name === 'mapPart') return { data: demo.parts[body.part - 1] };
        if (name === 'pois') {
            const off = Number(body.offset) || 0;
            const next = off + 500 < demo.pois.length ? off + 500 : null;
            return { pois: demo.pois.slice(off, off + 500), next, total: demo.pois.length };
        }
        if (name === 'blips') return { blips: demo.blips };
        return { ok: true };
    }

    function makeDemo() {
        const size = 6144;
        const half = size / 2;
        let seed = 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

        // A generated stand-in for the world image: biome patches, a lake, roads and the radiation border.
        const N = 1024;
        const c = document.createElement('canvas');
        c.width = N;
        c.height = N;
        const g = c.getContext('2d');
        const grad = g.createLinearGradient(0, 0, N, N);
        grad.addColorStop(0, '#5d6b45');
        grad.addColorStop(0.5, '#6f7a4c');
        grad.addColorStop(1, '#8a7a56');
        g.fillStyle = grad;
        g.fillRect(0, 0, N, N);
        const biomes = ['#d9dde0', '#a98d5c', '#4f5a3a', '#6b5a4a'];
        for (let i = 0; i < 40; i++) {
            g.fillStyle = biomes[i % biomes.length];
            g.globalAlpha = 0.35;
            g.beginPath();
            g.arc(rnd() * N, rnd() * N, 40 + rnd() * 160, 0, Math.PI * 2);
            g.fill();
        }
        g.globalAlpha = 1;
        g.fillStyle = '#3f6f8f';
        g.beginPath();
        g.ellipse(N * 0.68, N * 0.3, 70, 40, 0.4, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#2b2b2b';
        g.lineWidth = 3;
        for (let i = 0; i < 8; i++) {
            g.beginPath();
            g.moveTo(rnd() * N, 0);
            g.bezierCurveTo(rnd() * N, N * 0.3, rnd() * N, N * 0.7, rnd() * N, N);
            g.stroke();
        }
        g.strokeStyle = '#8c8070';
        g.lineWidth = 1.5;
        for (let i = 0; i < 10; i++) {
            g.beginPath();
            g.moveTo(0, rnd() * N);
            g.lineTo(N, rnd() * N);
            g.stroke();
        }
        g.strokeStyle = 'rgba(200, 40, 30, 0.7)';
        g.lineWidth = 24;
        g.strokeRect(0, 0, N, N);
        const url = c.toDataURL('image/png');
        const third = Math.ceil(url.length / 3);
        const parts = [url.slice(0, third), url.slice(third, third * 2), url.slice(third * 2)];

        const pois = [];
        const names = ['house', 'store', 'gas_station', 'office', 'factory', 'school', 'church', 'motel', 'farm', 'warehouse'];
        for (let i = 0; i < 1300; i++) {
            const n = names[i % names.length];
            pois.push({
                name: `${n}_${i}`,
                label: n.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) + ' ' + (i % 40),
                x: Math.round((rnd() - 0.5) * (size - 400)),
                z: Math.round((rnd() - 0.5) * (size - 400)),
                sizeX: 20 + Math.round(rnd() * 60),
                sizeZ: 20 + Math.round(rnd() * 60),
                tier: Math.floor(rnd() * rnd() * 6),
            });
        }
        const traders = [['trader_jen', 'Trader Jen', 260, -180], ['trader_bob', 'Trader Bob', -980, 640], ['trader_hugh', 'Trader Hugh', 1500, 1220], ['trader_rekt', 'Trader Rekt', -300, -1400]];
        for (const [name, lbl, x, z] of traders) pois.push({ name, label: lbl, x, z, sizeX: 60, sizeZ: 60, tier: 1 });

        const blips = [
            { id: 'bank', label: 'Bank', icon: '', x: 40, y: 60, z: -260, color: [0.56, 0.81, 0.24] },
            { id: 'garage', label: 'Garage', icon: '', x: -140, y: 60, z: -60, color: null },
            { id: 'hospital', label: 'Hospital', icon: '', x: 420, y: 60, z: -20, color: [0.85, 0.25, 0.25] },
        ];
        return { info: { world: 'Demo World', minX: -half, maxX: half, minZ: -half, maxZ: half, size, imageParts: 3, imageKey: 'demo' }, parts, pois, blips };
    }

    if (DEMO) {
        const q = new URLSearchParams(location.search);
        window.postMessage({
            action: 'open',
            player: { x: 120, z: -340, heading: 60 },
            waypoint: { x: 520, z: 180, label: 'Waypoint' },
            zoom: Number(q.get('zoom')) || 0,
            center: false,
            settings: { key: 'M', hd: false, showPois: true, minTier: 1, blipRefreshMs: 2000, waypointColor: [227, 86, 26] },
        }, '*');
    }
})();
