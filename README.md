# Midway

Find a restaurant halfway between everyone, matched to the group's size, kids and dietary needs.

## How it works

1. The host names the plan, adds people and shares one link.
2. Friends open it, enter where they're coming from and what they need, and appear in the host's plan live.
3. Midway finds the middle, looks up restaurants around it and ranks them.
4. Everyone votes on the shortlist, and the host picks one.

Only the host can read starting points and individual needs. Everyone with the link sees names, votes, the shortlist and the group's combined needs. `firestore.rules` enforces this.

Without a Firebase project, Midway falls back to invite and reply links, with no voting.

**The middle** can be the *fairest* point (the longest trip is as short as possible) or the point with the *least travel* overall (each party counts by its size).

**Labels** on each need: *Listed* means the map data says so, *Likely* is a guess from the cuisine or type of place, and *Ask* means nobody has recorded it. Places listed as not meeting a need are left out. Nut allergies always say *Ask*. Never rely on Midway alone for allergies.

## Run it

It's plain HTML, CSS and JavaScript with no build step:

    python -m http.server 8000
    npm test

Tests need Node 22 or newer.

## Turn on live plans

1. In the [Firebase console](https://console.firebase.google.com), create a project on the free Spark plan. Analytics isn't needed.
2. **Authentication**: under sign-in methods, enable **Anonymous**.
3. **Firestore Database**: create a database in **production mode**, in a location near you. The location can't be changed later.
4. In Firestore's **Rules** tab, replace everything with the contents of `firestore.rules` and publish.
5. In **Project settings**, add a **Web app** and copy its `firebaseConfig` object into `js/config.js`.

The config values are public by design. The rules are what protect the data, so don't skip step 4.

## Test the access rules

With Java and `npm install --no-save firebase-tools@14 firebase@13 @firebase/rules-unit-testing@6`:

    npx firebase emulators:start --project demo-midway
    node tools/check-rules.mjs

While the emulators run, `http://localhost:8000/?emulator` uses them instead of the real project.

## Turn on Google details

Each place can have a **See Google details** button, which opens Google's own card with its hours, rating and reviews. It stays hidden until there is a key.

To try it on your computer, get a free [Maps Demo Key](https://developers.google.com/maps/documentation/javascript/demo-key) and put it in `js/google-key.local.js`, which Git ignores and only `localhost` reads:

    export const googleKey = 'your demo key';

Demo keys allow 100 requests a day, leave out reviews and photos from users, and aren't for a public site. For that:

1. In a Google Cloud project with billing, enable **Maps JavaScript API** and **Places UI Kit**, then create a key.
2. Restrict the key to your website's address and to those two APIs.
3. Lower the Places UI Kit quota to 300 requests a day. Budget alerts don't stop charges, but quotas do.
4. Put the key in `js/config.js`.

Opening a place's card uses two requests, one to find it and one to show it. Reopening it before the page reloads uses none.

Only use Google's ready-made Places UI Kit elements here. Google doesn't allow its other Places data next to a non-Google map, or in the shared plan.

## Where things are

| File | What it does |
| --- | --- |
| `js/core.js` | Midpoint, matching, ranking and link encoding |
| `js/services.js` | Calls to the outside services |
| `js/live.js` | Live plans and votes, on Firebase |
| `js/google.js` | Google details cards |
| `js/config.js` | Your Firebase settings and Google key |
| `firestore.rules` | Who can read and change shared plans |
| `js/app.js` | The screens |
| `styles.css` | Page styles; `tokens.css` holds colours, type and spacing |

## Limits

- The host manages a plan from the browser that created it. Clearing that browser's data gives up control of the plan.
- Shared plans stay online until the host chooses Stop sharing.
- Distances are straight lines, not drive times.
- Restaurant details come from [OpenStreetMap](https://www.openstreetmap.org/copyright) and can be missing or out of date.
- Place search ([Photon](https://photon.komoot.io)), restaurant search ([Overpass](https://overpass-api.de)) and map tiles are free shared services meant for light use. A busy public launch would need paid or self-hosted ones.
