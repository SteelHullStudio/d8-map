name 'd8-map'
version '0.1.5'
author 'Steel Hull Studio'
description 'Full-screen DAY8 Minimal Dark world map: the world image, every POI by tier, server blips, your position and a personal waypoint. Built only on public natives.'
min_core_version '0.7.174'
game_version '3.5'

config 'config.lua'
ui_page 'html/index.html'

files {
    'html/index.html',
    'html/style.css',
    'html/app.js',
}

server_scripts {
    'server/main.lua',
}

client_scripts {
    'client/main.lua',
}
