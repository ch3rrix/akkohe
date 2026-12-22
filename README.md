# akkohe

An open, local configurator for the **Akko 3061S HE** keyboard. It replaces Akko Cloud Driver on Windows and Linux.
It is written in Python without dependencies, and the interface opens in your browser (English and Russian).

Not affiliated with Akko. The protocol was worked out from the official app and is described in
[`docs/akko-3061s-he-protocol.md`](../docs/akko-3061s-he-protocol.md) (in Russian).

## Start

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
settings differ from the last copy. Copies are in `%APPDATA%\akkohe\backups` or `~/.config/akkohe/backups`.

Without the interface: `--info`, `--backup FILE`, `--restore FILE`.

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

On Linux the tests and the simulator run, but no real keyboard was connected there.

## Development

```
python -m unittest discover -s tests
```

`protocol.py` packets and the keyboard, `keycodes.py` key values and the official file format, `service.py` state and
operations, `server.py` local web server, `hid_windows.py` and `hid_linux.py` device access, `simulator.py` a fake keyboard,
`static/` the page.

The server listens on 127.0.0.1 only and accepts changes only from its own page.
