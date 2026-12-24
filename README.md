# akkohe

An open configurator for the **Akko 3061S HE** keyboard. It replaces Akko Cloud Driver. There are two versions with the
same functions, except for launch actions, in English and Russian:

- **[Web version](https://ch3rrix.github.io/akkohe/)**: open the page in Chrome or Edge, nothing to install.
- **Python version**: a local program for Windows and Linux without dependencies. It works with any browser.

Not affiliated with Akko. The protocol was worked out from the official app and is described in
[`docs/akko-3061s-he-protocol.md`](docs/akko-3061s-he-protocol.md) (in Russian).

## Web version

Open https://ch3rrix.github.io/akkohe/, press “Connect keyboard” and choose “Akko Keyboard”. Close Akko Cloud Driver and
the Python version first. To look around without a keyboard, use the [demo](https://ch3rrix.github.io/akkohe/?demo).

- It needs a browser with WebHID on a computer: Chrome, Edge and similar. Firefox and Safari do not have it.
- On Linux the [udev rule](#linux) is needed too.
- The browser forgets this keyboard when it is unplugged, because the keyboard has no serial number. Choose it again then.
- The page talks to the keyboard directly. It sends nothing to the network, and its security policy forbids that.
- Copies and travel settings are kept in this browser, on this computer. They disappear if you clear the data of the site,
  so save important copies to a file. The page keeps the last 30 copies made on connection and all copies made before a
  reset, a restore or an import.
- To move from the Python version, save a full copy to a file there and restore it on the page. Otherwise the page does not
  know your travel settings, because keyboard firmware 100 cannot report them.
- Launch actions are only in the Python version: a web page cannot start programs.

## Python version

You need Python 3.9 or newer. In this folder:

```
python -m akkohe
```

The page opens at http://127.0.0.1:8361/. Close Akko Cloud Driver first: two programs at once can mix up the answers
of the keyboard. To look around without a keyboard, use `python -m akkohe --demo`.

`pip install .` adds the command `akkohe`.

### Linux

Allow your user to open the keyboard, then plug it in again:

```
sudo cp 70-akkohe.rules /etc/udev/rules.d/
sudo udevadm control --reload
sudo udevadm trigger
```

The rule gives the logged-in user direct access to this keyboard. Programs of this user can then read what is typed on it.

## What it does

- Keys: any key, combinations, media and system functions, mouse, macros, two profiles.
- Fn layers: **every key can be changed**, including the ones the official app refuses with “System keys cannot modified”.
  The built-in function can be returned with one button.
- Hall switches: actuation and release points, Rapid Trigger, bottom dead zone, for each key or for all, travel test, calibration.
- Mod-Tap, DKS, Toggle, Snap, Light Speed keys.
- Gamepad: axes, D-pad and buttons on any key, stick response curve, live check.
- Macros: recorder and editor, 50 slots.
- Lighting: all effects, per-key picture, music and screen color.
- Files: full copy and restore, configurations in the format of Akko Cloud Driver.

Before a reset, a restore or an import the program saves a copy by itself. It also saves one when it connects and the
settings differ from the last copy. The Python version keeps copies in `%APPDATA%\akkohe\backups` or
`~/.config/akkohe/backups`.

The Python version also works without the interface: `--info`, `--backup FILE`, `--restore FILE`.

## Limits

- **Travel settings cannot be read** from keyboard firmware 100. The program shows what it wrote itself, and “?” for the rest.
  The official app does the same with its own database.
- **Snap needs keyboard firmware 200 or newer.** The official app has the same limit.
- There is no firmware update, no Akko account and no online sharing of configurations.
- Settings kept only in the database of the official app are not imported. Save them there as configurations first.
- Other 3061S HE variants (IDs 1791, 1540, 1878, 2043) are included from the data of the official app, but were not tested.

- Polling rate: firmware 100 ignored a write to the inactive profile, with the same packet as in the official app.
  A write to the active profile was not tried. The program tells you if the keyboard did not accept the rate.

## What was checked

| | Real keyboard, ID 1783, firmware 100, Windows | Simulator only |
|---|---|---|
| Written, read back and restored | keys, Fn layer, options, travel preset, Light Speed keys, profile, macros, lighting, per-key colors, full restore | |
| Confirmed by pressing keys | actuation point, Rapid Trigger, Mod-Tap, DKS, both Toggle modes, WASD as a gamepad stick with the linear curve, D-pad, gamepad buttons and other axes (no problems reported), calibration and travel test (the user reported that they work, no numbers recorded) | |
| Accepted by the keyboard, effect not observed | music and screen color frames | |
| Not tried on the keyboard | | other curves, travel for all keys at once, factory reset, launch actions, Snap |

The table is about the Python version. On Linux only reading a full copy was checked with it.

The web version was checked with the same keyboard in Chrome 159 on Linux (2026-12-24):

- Its full copy is identical to the one from the Python version.
- A key, a key color and a macro were written, read back and restored. A full copy was restored.
- Mod-Tap on Caps, the travel test, and closing the page during the travel test were confirmed by the user.
- On Windows it was not tried. Everything else ran only on the simulator, where it writes the same packets as the Python
  version.

## Development

### Python version

```
python -m unittest discover -s tests
```

`protocol.py` packets and the keyboard, `keycodes.py` key values and the official file format, `service.py` state and
operations, `server.py` local web server, `hid_windows.py` and `hid_linux.py` device access, `simulator.py` a fake keyboard,
`static/` the page.

The server listens on 127.0.0.1 only and accepts changes only from its own page.

### Web version

It is in `web/`, written in TypeScript, and needs Node.js 22.12 or newer:

```
cd web
npm ci
npm run dev
npm test
npm run typecheck
npm run build
```

The files in `web/src` have the same names and tasks as those in `akkohe/`; `transport.ts` is the WebHID access and
`storage.ts` the storage of the browser. `models.json` and the udev rule are shared.

The Python code is the reference. `npm run fixtures` runs it and records its packets in `web/tests/fixtures`, and the tests
compare the web version with them. After a change in the protocol, change both versions and run it again.

GitHub Actions checks every pull request. A push to `master` also publishes the page (`.github/workflows/web.yml`).
