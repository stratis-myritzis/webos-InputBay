<img src="app/largeIcon.png" alt="InputBay icon" width="96" align="right">

# InputBay

Manage USB keyboards, mice and gamepads on a rooted LG webOS TV, and make
them behave in [Moonlight](https://github.com/mariotaku/moonlight-tv)
game streaming.

Plug in a device and InputBay shows what the TV detected, lets you test
its input, and saves a per-device profile that Moonlight applies every time
it starts. You don't need to edit config files or reinstall Moonlight.

## Features

- **Live device list.** Shows only connected USB input devices and updates
  within a second when one is plugged in or removed.
- **Interface detection.** Shows whether a device appears as a gamepad,
  mouse, keyboard or other HID, and flags devices that are only partly
  initialized (for example, a receiver whose gamepad interface is missing).
- **Input test.** Reads events directly from the device so you can check
  that buttons, sticks and keys reach the TV. Keyboard tests report activity
  only, never the keys typed.
- **Moonlight gamepad profiles.**
  - **Driver choice:** use SDL's HIDAPI driver or the Linux input driver. Many
    generic controllers behave better on the latter.
  - **Control mapping:** press a button or move a stick to bind it to any
    standard control. Axes can be inverted. Unmapped controls keep their
    defaults.
- **One profile per connection type.** Profiles are keyed by USB ID and
  interface count, so a controller used through its cable and through its
  wireless receiver can have separate profiles.
- **Non-invasive.** Moonlight's executable is never modified. Removing the
  last profile restores Moonlight's original launch entry.

Keyboards and mice work in Moonlight without a profile.

## Requirements

- An LG webOS TV with root access and
  [Homebrew Channel](https://www.webosbrew.org/) running as root. Developed
  on webOS 3.x (LG OLED B7, Chromium 38, Node.js 0.12 services). Newer webOS
  versions are untested.
- [Moonlight for webOS](https://github.com/mariotaku/moonlight-tv), opened at
  least once so that its app account exists.

No PC, SSH or developer tools are needed to install a released IPK.

## Install

1. Download `InputBay-<version>.ipk` from the
   [releases](../../releases) page, and optionally check it against the
   `.sha256` file next to it.
2. Install it on the TV, for example with
   [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop) or
   `ares-install`.
3. Open **InputBay** and choose **Run setup**.

### What setup does

webOS runs developer-app services in a jail that can't read input devices or
change other apps. Setup asks Homebrew Channel to run the bundled
`setup.sh` as root once. It copies InputBay's small service launcher to
`/var/lib/webosbrew/inputbay/` after verifying its checksum, and registers it
as the way to start the InputBay service. The launcher then runs the service
as **Moonlight's own app user**, never as root.

Installing an update restores webOS's default service registration.
InputBay detects this on launch and repeats setup automatically.

## Usage

1. Open **InputBay** and plug in the device. It appears under
   **USB devices**.
2. Select it and choose **Test input** to confirm the TV receives events.
3. For a gamepad, open **Moonlight** and try it. If it misbehaves:
   - **Enable for Moonlight** applies the recommended settings, if any are
     known for the device.
   - **Driver** switches between SDL HIDAPI and Linux input.
   - **Map controls** fixes individual buttons, sticks and triggers.
4. Reopen Moonlight to apply changes. The first profile ever saved needs one
   TV restart; the app tells you when.

**Remove profile** returns a device to Moonlight's defaults.

## How it works

| Part | Role |
| --- | --- |
| `app/` | The TV app (ES5, plain HTML/CSS/JS for Chromium 38), including first-run setup. |
| `service/index.js` | JS service: device list, live change notifications, input tests, setup status. |
| `service/inventory.js` | Reads USB devices from sysfs and input interfaces from `/proc/bus/input/devices`. Holds an optional table of device-specific names and recommended settings. |
| `service/profiles.js` | Stores profiles and applies them to Moonlight, running as Moonlight's own app user. |
| `service/sdl-probe.py` | Uses Moonlight's bundled SDL to read a gamepad's identity and mapping and to capture controls. |
| `service/setup.sh` | One-time root setup, run through Homebrew Channel. |
| `native/moonlight-launch.c` | Launcher that adds the profile's SDL settings and starts Moonlight. |
| `native/service-launch.c` | Starts the JS service as Moonlight's app user. |

On webOS, Moonlight's access to the hardware video decoder is tied to its
executable path, so the real binary must stay at `bin/moonlight`. Profiles
are therefore applied by pointing Moonlight's `appinfo.json` `main` entry at
`bin/inputbay-launch`. The launcher reads `bin/inputbay.conf`, sets
`SDL_HIDAPI_IGNORE_DEVICES` and `SDL_GAMECONTROLLERCONFIG`, and runs
`bin/moonlight` unchanged. The TV reads `appinfo.json` at boot, which is why
the first profile needs a restart.

To ship recommended settings for a device that needs them, add an entry to
the `known` table in `service/inventory.js`, keyed by `vvvv:pppp/interfaces`
or by `vvvv:pppp` for all interface counts.

## Building

Building needs Linux or WSL with Node.js 20+, the
[webOS CLI](https://github.com/webos-tools/cli) (`@webos-tools/cli`), and
`arm-linux-gnueabi-gcc` for the two native launchers.

```bash
nvm use
npm test            # unit tests, shell syntax checks, package validation
npm run release     # dist/InputBay-<version>.ipk and its .sha256
```

The version comes from `app/appinfo.json`. Packaging generates
`build-info.js` with the launcher checksum that setup verifies.

### Developing on a TV

Configure the TV in the webOS CLI as a device named `b7`, or set
`WEBOS_DEVICE`.

```bash
npm run package     # write an IPK to dist/
npm run deploy      # package, install, run setup over SSH, and launch
npm run inspect     # forward the app's Web Inspector (Ctrl+C to stop)
npm run tv:info     # check root SSH and read the TV's model and version
npm run tv:ssh      # interactive root SSH
```

`TV_SSH_TARGET` sets the SSH destination for `tv:ssh`.

Keep everything in `app/` and `service/` ES5-compatible: the B7 generation
runs Chromium 38 and Node.js 0.12. Device credentials belong in the webOS CLI
configuration under `~/.webos/`, never in this repository.

## Credits

- [**webos-gamepad**](https://github.com/Superd22/webos-gamepad) by Superd22,
  a webOS app for pairing Bluetooth HID devices (mice, keyboards, gamepads)
  for use in native apps such as Moonlight and RetroArch. It is the prior
  work and inspiration for this project, which focuses on USB devices and
  Moonlight profiles.
- [**Moonlight for webOS**](https://github.com/mariotaku/moonlight-tv) by
  Mariotaku, the streaming client these profiles configure.
- [**SDL**](https://www.libsdl.org/) and the community
  [SDL_GameControllerDB](https://github.com/mdqinc/SDL_GameControllerDB),
  which handle the gamepad mappings.
- [**webOS Homebrew**](https://www.webosbrew.org/), for Homebrew Channel and
  the documentation that makes native development on these TVs possible.
