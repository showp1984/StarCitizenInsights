# Changelog

## Unreleased

### Fixed

- Trips on the Journey map that never happened, such as from Nyx I to a gateway and back within seconds. A lost minus sign, a wrong digit or a missing number moved you millions of km, and the same mistake twice in a row counted as confirmed. Positions are now judged over the whole session: misread ones are put right where the readings around them allow it, and left out otherwise. Earlier sessions are put right too.
- The Journey map stuttered while the game was running. It draws far fewer lines now, and the page no longer refreshes while you move the map.
- Opening a new version while an older one was still open only brought up another window of the old one. The new version now takes its place.
- The Memory chart left out the first value of a session, when the game is still loading and uses little memory (since 0.4.1).

### Changed

- The Players and Memory charts say why their lines stop: player counts and RAM are only on the overlay, which can't be read while the game is minimized, in the background or has the overlay hidden.

## 0.4.1

### Fixed

- Spikes in the Players and Memory charts that never happened: a wrong digit could turn 551 players into 931, and the reserved memory could be taken for the memory in RAM. Player counts and memory are now checked against the readings before and after them. Earlier sessions are put right too.
- The Journey map took up to several seconds per frame when zoomed in on a session with many quantum trips. The browser was working out every dash of lines that run millions of km past the edge. Long trips are also dashed at every zoom now; some turned solid.
- The same for a planet or moon as a globe: zoomed in, its grid was drawn all the way around, and up close the map could stay empty.

## 0.4.0

### New

- **Game telemetry** (Star Citizen 5.0 and later): the Live tab can take server fps, hitches, ping, packet loss, your frame rate and VRAM straight from the game instead of reading them off the screen. Exact numbers, also while the game is in the background. Set it up on the Live tab with the passphrase from the game's options. The app only reads; it can't trigger game actions.
- The overlay still supplies the game server's name, player counts, RAM and your position, and everything else when telemetry is off. With telemetry on, the overlay needs fewer extra looks. While the game is in the background only the overlay pauses, and the Live tab says which figures that affects.
- **Crash recorder:** with telemetry on, the app keeps the last minute before a crash or freeze. The Stability tab shows VRAM, frame times, server fps and ping second by second, and lists what changed first. Recordings of sessions that end normally are deleted.
- **Frame time chart** on the Live tab, with telemetry on: how long each frame takes, and how much of that the CPU and the GPU need.
- **Nyx on the Journey map:** Nyx I (new in Star Citizen 5.0), Levski, the People's Service Stations, the QV Breaker stations, the Glaciem transit points and the gateways to Pyro and Stanton. Positions from the Star Citizen Wiki API.
- **Pyro on the Journey map:** Pyro IV was 43 million km from where it is and now circles Pyro V, and four Lagrange points were off by 130,000 to 1.2 million km (Pyro I L1, II L1, III L1 and VI L1). New are Fuego, seven more stations and the gateways to Stanton and Nyx. Stations in Pyro have their names throughout the app.
- Places the app had no name for show the game's own name once telemetry has seen them.

### Fixed

- Coming back to the app from the game, the Live tab (and the Journey tab while it follows your session) showed old figures for up to 15 seconds. It now updates as soon as its window shows again.
- Zooming in on the Journey map lost planets, stations and Lagrange points away from the middle (Pyro V, Nyx I, ArcCorp and others). The wheel now heads for what's under the pointer, and you no longer have to hit it exactly.
- Time on Nyx I counted as open space, because OCR reads the overlay's "nyx1" as "nyxl" (the same went for Pyro I). Earlier sessions show their stops on Nyx I now too.
- Sessions could show a "Castra" star system, which isn't in the game. It's what the game's files call Nyx's gateway to Stanton. The gateways between Stanton and Nyx now have the names the game shows.

## 0.3.3

- Overlay reading: when a capture is still missing something after the second look, a third keeps only pixels of exactly the overlay's colors. The overlay is drawn untinted; the ship banner, mission pop-ups, other players' name tags and a bright sky are tinted and drop out.
- Ping and server fps are read more reliably: OCR splits them around the decimal point ("110. 9ms") or reads the 1 after it as I, and sometimes loses the middle of the line so the bandwidth figure follows "ping". A server fps is only taken from its frame time when the two agree to the rounding.
- On 200 saved captures where a read had missed something, checked by eye: 745 of 977 server values right instead of 652, and 11 wrong instead of 46 (ping 155 right and 2 wrong, was 116 and 31).

## 0.3.2

- Overlay reading: when the ship banner, player tags or pop-ups cover the overlay, the second look now keeps only the overlay's own text, picked out by its colors and its black drop shadow. On 200 captures that had missed something it read the server fps, server name, player counts, ping, position and memory more often (server name 143 instead of 107, ping 148 instead of 127), with fewer extra looks.

## 0.3.1

- Fixed: a session that started in Nyx showed as Pyro (Game.log calls that loading screen Pyro's). The star system now also comes from the places where Game.log saw you open your inventory and from the station and hangar names on the overlay.
- Nyx's map shows its star and your track only: the map data's Nyx predates the system's current layout.

## 0.3.0

- New **Journey** tab: where you were during a session, on a 3D map of the star system drawn from your positions on the info overlay (left-drag to turn and tilt, right-drag to move, wheel to zoom, as on the game's star map), with your stops and trips (quantum travel, jumps, flights, relogs) in a timeline. Planets and moons open as a globe with outposts, stations and other named places; a time slider shows where you were at any moment. It follows the session you're playing.
- Overlay readings now keep your position in the star system and relative to the planet, moon, Lagrange or jump point you're near, and which system you're in.
- Stops are named from the overlay's location line, the places Game.log saw you open your inventory, or the nearest named place. Logs are read once more on the first start to note those places with their times.
- Map data for Stanton, Pyro and Nyx from the starnav community data (MIT).
- Video memory (VRAM): read from the info overlay with the game's RAM use. The Live tab charts RAM, reserved memory and VRAM over the session; the Performance tab adds VRAM to the memory chart and a typical VRAM peak.

## 0.2.1

- Live tab: reworded labels and the summary line, tiles regrouped (server, players, connection, your frame rate). Health scores are now labelled Good, Fair, Poor and Bad.

## 0.2.0

- New **Live** tab for the session you're playing, refreshed every 15 seconds: server health, server fps, players on the shard and on your game server, ping, packet loss, hitches and server restarts, read from the game's info overlay (`r_displayinfo 3`).
- Game servers on your shard with their health, and a shard health score derived from them.
- Which game server you were on, where and for how long, as server meshing moves you between them: at a station, in open space near a Lagrange point, or near a planet or moon.
- Reads the overlay even when your ship's name banner covers part of it, and drops numbers that contradict themselves rather than showing them.
- Place names for Pyro stations (Checkmate, Starlight Service Station), outposts, and the planets and moons of Stanton.
- New **Shards & servers** tab: every shard you've joined, every game server you've been on, server fps by time of day and health by region.
- Shard joins now record the full shard name; the app notes your last known location.
- Overlay reading can be switched off or set to 10, 15, 30 or 60 seconds.
- Fixed chart time labels overlapping when a chart has hundreds of points.

## 0.1.0

First release.

- Standalone Windows app (`StarCitizenInsights.exe`): no install, opens in its own window, quits after the window closes.
- Finds Star Citizen through the RSI Launcher's log or the usual folders on any drive; asks for the folder when it can't.
- Eight pages: Overview, Stability, Performance, Loading & servers, Combat, Ships, Missions & money, Sessions.
- Reads LIVE, PTU and TECH-PREVIEW logs, including `logbackups`, and counts copies of the same session once.
- Classifies crashes from the game's crash reports (GPU crash, access violation, deadlock, out of memory, …).
- Splits combat into ship combat and on foot, against NPCs and against players.
- Counts each logged event once, even when a corrupted log repeats it.
- Never stores other players' names.
