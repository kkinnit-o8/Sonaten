# Sonaten

A practice tracker for the third movement (Presto agitato) of Beethoven's
Moonlight Sonata, Op. 27 No. 2. It installs on your phone like an app and works
offline.

- The movement is split into 18 parts. You can rename them, change their bars,
  add new ones and delete them.
- For each part you log the tempo you can play it at and see how it develops.
- For each part you can record or add videos.
- You can listen to every part, also the ones you add, and to the whole movement.
  The recording is saved on your device (8 MB) soon after the first start, and
  then plays offline too.
- The progress bar shows the whole piece: how close every bar is to your target
  tempo, 160 quarter notes per minute unless you change it in Settings. A part
  can also have a target of its own.

## Put it online

1. In this repository on GitHub, open **Settings**, then **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Choose the branch with these files and the folder **/ (root)**, then **Save**.

After a minute or two the app is at `https://<your user name>.github.io/Sonaten/`.
There is nothing to build. Every push to that branch updates the app, and the app
tells you when a new version is ready.

## Install it on your phone

- **iPhone or iPad:** open the address in Safari, tap Share, then Add to Home
  Screen. Do this before you add anything: the installed app does not share its
  data with Safari, and Safari deletes what a page has saved after a week
  without a visit.
- **Android:** open the address in Chrome and tap Install.

## Where your data is

Tempos and videos are stored only on your device. Nothing is uploaded, and other
people who open the address see an empty app of their own. That also means:

- Your phone and your computer do not share data.
- Deleting the app deletes the videos in it.

Use **Settings > Backup** now and then. The backup is a zip file with your
videos in it, and it can be restored on any device.

## How progress is counted

A part's progress is its best logged tempo divided by its target, up to 100%.
The whole piece is the average over all 200 bars, so long parts count for more.
Bars that are not in any part count as 0%.

The first and second endings are both bar 65, as in the Henle edition. If your
score ends at bar 201, subtract one from its bar numbers after bar 65.

## Working on the code

Plain HTML, CSS and JavaScript modules, without a build step.

```sh
npm start          # serves the app at http://localhost:8080
npm test           # logic, zip files and the offline file list
npm run test:e2e   # the whole app in Chromium; needs Playwright and ffmpeg
BROWSER=webkit npm run test:e2e   # the same in Safari's engine
```

| File | What it does |
| --- | --- |
| `js/app.js` | Pages and everything you can tap |
| `js/overlay.js` | The dialog and the short messages at the bottom |
| `js/model.js` | Progress, dates and other pure logic |
| `js/score.js` | Sections, starting parts and default target |
| `js/db.js` | Storage in IndexedDB |
| `js/backup.js`, `js/zip.js` | Backup and restore |
| `js/listen.js` | The player at the bottom, and saving the recording |
| `js/recording.js` | When each bar starts in the recording |
| `js/charts.js` | The outline of the music and the tempo chart |
| `js/video.js` | Length and preview picture of a video |
| `sw.js` | Offline use and updates. New files must be added to its list. |

### Using another recording

It has to be an MP3 file with a constant bit rate and without tags, because
browsers jump to the wrong place in other files. Give it a new name, because
devices keep the old one by name. Then change `PIANIST`, `FILE`, `FILE_SIZE`,
`STARTS` and `END` in `js/recording.js`. `STARTS` has the start of every bar in the
order they are played, so bars 2–64 are there twice. If the pianist leaves out the
repeat, change `PLAYED` as well. Settings and the credits below say where the
recording comes from.

## Credits

The recording is by Paul Pitman, made for [Musopen](https://musopen.org) and in
the public domain. It comes from
[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Moonlight_Sonata_Presto.ogg)
and was trimmed and made a little louder for the app.

The outline of the music shows the lowest and highest note of every bar, read
from the [Mutopia Project](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=276)
edition by Chris Sawer and Stewart Holmes (CC BY-SA 2.5). The fonts are Bodoni
Moda and Schibsted Grotesk, both under the SIL Open Font License in `fonts/`.
