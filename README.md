<p align="center"><img src="assets/icon.png" width="120" alt="Tuya Easy"></p>

# homebridge-tuya-easy

<p align="center">
<a href="https://www.npmjs.com/package/homebridge-tuya-easy"><img alt="npm version" src="https://badgen.net/npm/v/homebridge-tuya-easy/beta"></a>
<a href="https://github.com/Abdulazizruh/homebridge-tuya-easy/actions/workflows/ci.yml"><img alt="tests" src="https://github.com/Abdulazizruh/homebridge-tuya-easy/actions/workflows/ci.yml/badge.svg"></a>
<a href="LICENSE"><img alt="license" src="https://badgen.net/badge/license/MIT/blue"></a>
<a href="https://nodejs.org"><img alt="node" src="https://badgen.net/badge/node/22%20%7C%2024%20%7C%2026/green"></a>
</p>

Tuya and Smart Life plugs, switches and dimmers in Apple Home, controlled locally over your home network. [بالعربية](README.ar.md)

| | |
|---|---|
| **No developer account** | **No Tuya IoT project, no Access ID, no trial to renew.** You link your own Tuya or Smart Life account once, by scanning a code with the app |
| **Nothing typed per device** | The plugin brings your devices by itself: names, rooms, kinds, data points and the local key each one needs |
| **Local control** | After the link, every command goes Apple Home → Homebridge → the device, directly on your home network. It keeps working when the internet is down |
| **Away from home** | With an Apple home hub at home (Apple TV, HomePod), like any Apple Home accessory |
| **Its own space** | Its own child bridge, its own files and its own names. It never reads or writes another Tuya plugin's data unless you press the button that reads it |

## What it shows in Apple Home (0.1)

| Device | In Apple Home |
|---|---|
| Plug, wall socket | An outlet |
| Socket with several switches or a USB port | One accessory that opens on round buttons, like a power strip: one for each switch and one for the USB port, each named after the device ("Kitchen Toaster USB") |
| Wall switch | A switch for each gang |
| Dimmer, simple light | A light with its brightness |
| "Inching" (auto-off) of a plug | Optional switch that turns the feature on and off (trial; the time stays as set in the Tuya app) |

A socket with a USB port in Apple Home: one round button for the socket, one for the USB port, and the optional auto-off switch.
<p align="center"><img src="assets/screenshots/home-round-buttons.png" width="260" alt="A socket with a USB port in Apple Home, on round buttons"></p>

Other kinds (sensors, air conditioners, curtains, devices behind a Zigbee or Bluetooth hub) are listed in the settings as not supported yet.

## Setup

1. In Homebridge, open **Plugins**, search for **Tuya Easy** and install it. Run it as a **child bridge**.
2. Open the plugin's settings. The page reads from top to bottom:
   1. **How your devices are reached**: choose *Local only*.
   2. **Link your account, once**: in the Tuya or Smart Life app open *Me → Settings → Account and Security → User Code*, type that code in the settings, press **Show the code to scan**, scan it with the app and confirm.
   3. **Bring my devices**: the plugin reads your devices from the account, then listens for each on your home network. Tick the ones you want, rename them if you like, and press **Add the ticked devices**.
3. Restart the child bridge and add it to Apple Home with its own code.

The settings page once the account is linked and the devices are added: each device with its address on your network and whether it is connected.
<p align="center"><img src="assets/screenshots/settings-page.png" width="300" alt="The settings page with the account linked and the devices connected"></p>

A device that is switched off when you bring your devices can still be added; it connects by itself when it is back. An IP address that changes is followed.

## Names

- A device shows the name exactly as you typed it.
- Each part of a device with several parts carries the device's name first, so a voice command reaches one device.
- A name you change in Apple Home is kept across restarts and updates.
- The last name you gave a device is remembered in the plugin's own folder, so a device removed and added again comes back with it.

The options open under the device itself. Each part has a box for the word that follows the device's name: type "USB" beside the USB port, and leave the box empty for the part that carries the device's name alone.
<p align="center"><img src="assets/screenshots/device-options.png" width="320" alt="The options of a socket with a USB port: a word for each part"></p>

## Where your data is

Everything the plugin keeps is in one folder inside the Homebridge storage folder, `tuya-easy/`: the account link, the local keys, the last address of each device and the names. Your password is never asked for. **Delete this plugin's data** on the settings page removes that folder and nothing else.

## Other ways to add a device (optional)

- **By hand**: a device ID and its 16-character local key.
- **From another Tuya plugin on the same Homebridge**: read only when you press the button, never written to.


<p align="center"><img src="assets/screenshots/other-ways.png" width="320" alt="Other ways to add a device: by hand, or from another Tuya plugin"></p>

## Notes

- The account link is the one Tuya offers to Home Assistant through its device-sharing service; this plugin uses it the same way. It is an unofficial project, not affiliated with Tuya.
- A device's local key changes when the device is reset and paired again in the app. Press **Bring again** to fetch the new one.
- 0.1 is a trial (beta) release. Local first with the cloud as a fallback, and more kinds of device, come in later versions; see the [changelog](CHANGELOG.md).

## Thanks

Built on [tuyapi](https://github.com/codetheweb/tuyapi) for the local protocol, and on the request format of Tuya's [tuya-device-sharing-sdk](https://github.com/tuya/tuya-device-sharing-sdk). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT
