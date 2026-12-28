# Midway

Find a restaurant halfway between everyone, matched to the group's size, kids and dietary needs.

## How it works

1. The host names the plan and adds people, or sends an invite link.
2. Friends open the invite, enter where they're coming from and what they need, and send back a reply link.
3. Midway finds the middle, looks up restaurants around it and ranks them.
4. The host picks one and shares it with the group.

**The middle** can be the *fairest* point (the longest trip is as short as possible) or the point with the *least travel* overall (each party counts by its size).

**Labels** on each need: *Listed* means the map data says so, *Likely* is a guess from the cuisine or type of place, and *Ask* means nobody has recorded it. Places listed as not meeting a need are left out. Nut allergies always say *Ask*. Never rely on Midway alone for allergies.

## Run it

It's plain HTML, CSS and JavaScript with no build step:

    python -m http.server 8000
    npm test

Tests need Node 22 or newer.

## Where things are

| File | What it does |
| --- | --- |
| `js/core.js` | Midpoint, matching, ranking and link encoding |
| `js/services.js` | Calls to the outside services |
| `js/app.js` | The screens |
| `styles.css` | Page styles; `tokens.css` holds colours, type and spacing |

## Limits

- There's no server. Plans live in the host's browser, and replies travel inside links.
- Distances are straight lines, not drive times.
- Restaurant details come from [OpenStreetMap](https://www.openstreetmap.org/copyright) and can be missing or out of date.
- Place search ([Photon](https://photon.komoot.io)), restaurant search ([Overpass](https://overpass-api.de)) and map tiles are free shared services meant for light use. A busy public launch would need paid or self-hosted ones.
