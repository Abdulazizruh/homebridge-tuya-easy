<p align="center"><img src="assets/icon.png" width="120" alt="Tuya Easy"></p>

# homebridge-tuya-easy

<p align="center">
<a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge"><img alt="certified by homebridge" src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-tuya-easy.json&style=flat"></a>
<a href="https://www.npmjs.com/package/homebridge-tuya-easy"><img alt="npm version" src="https://badgen.net/npm/v/homebridge-tuya-easy"></a>
<a href="https://github.com/Abdulazizruh/homebridge-tuya-easy/actions/workflows/ci.yml"><img alt="tests" src="https://github.com/Abdulazizruh/homebridge-tuya-easy/actions/workflows/ci.yml/badge.svg"></a>
<br>
<a href="https://www.npmjs.com/package/homebridge-tuya-easy"><img alt="downloads a month" src="https://badgen.net/npm/dm/homebridge-tuya-easy"></a>
<a href="https://www.npmjs.com/package/homebridge-tuya-easy"><img alt="total downloads" src="https://badgen.net/npm/dt/homebridge-tuya-easy"></a>
<br>
<a href="https://github.com/Abdulazizruh/homebridge-tuya-easy/stargazers"><img alt="stars" src="https://badgen.net/github/stars/Abdulazizruh/homebridge-tuya-easy"></a>
<a href="https://github.com/Abdulazizruh/homebridge-tuya-easy/issues"><img alt="open issues" src="https://badgen.net/github/open-issues/Abdulazizruh/homebridge-tuya-easy"></a>
<a href="LICENSE"><img alt="license" src="https://badgen.net/npm/license/homebridge-tuya-easy"></a>
<br>
<a href="https://github.com/Abdulazizruh/homebridge-tuya-easy/commits/main"><img alt="last commit" src="https://badgen.net/github/last-commit/Abdulazizruh/homebridge-tuya-easy"></a>
<br>
<a href="https://nodejs.org"><img alt="node" src="https://badgen.net/npm/node/homebridge-tuya-easy"></a>
<br>
<a href="#matter-optional"><img alt="Matter: supported, alone or beside HomeKit" src="https://badgen.net/badge/Matter/supported%2C%20alone%20or%20beside%20HomeKit/blue"></a>
<a href="#readme"><img alt="HomeKit supported" src="https://badgen.net/badge/HomeKit/supported/blue"></a>
</p>

Tuya and Smart Life devices in Apple Home, over HomeKit or Matter, controlled locally over your home network, with Tuya's cloud as an optional fallback. [بالعربية](README.ar.md)

| | |
|---|---|
| **No developer account** | **No Tuya IoT project, no Access ID, no trial to renew.** You link your own Tuya or Smart Life account once, by scanning a code with the app |
| **Nothing typed per device** | The plugin brings your devices by itself: names, rooms, kinds, data points and the local key each one needs |
| **Local keys by themselves** | The key each device needs for local control comes from your own account when you link it. **No developer account, no other Tuya plugin, no key-extraction tool and no key typed by hand** |
| **Local control** | After the link, every command goes Apple Home → Homebridge → the device, directly on your home network. It keeps working when the internet is down |
| **Cloud as a fallback, if you choose it** | A device that cannot be reached at home (out of reach, behind a Zigbee or Bluetooth hub, or battery powered) goes through Tuya's cloud instead of showing "No Response", and comes back to the home network by itself |
| **HomeKit or Matter** | Each device is shown through HomeKit, through Matter, or both: your choice, for all devices or one by one. Over Matter the same devices reach Google Home, Alexa and SmartThings too, and Apple Home shows a plug's power on its tile. [More](#matter-optional) |
| **Away from home** | With an Apple home hub at home (Apple TV, HomePod), like any Apple Home accessory |
| **Its own space** | Its own child bridge, its own files and its own names. It never reads or writes another Tuya plugin's data unless you press the button that reads it |

## What it shows in Apple Home

| Device | In Apple Home |
|---|---|
| Plug, wall socket | An outlet |
| Plug that measures power | Watts, volts, amps and kWh, in apps that show Eve's values (Eve, Controller for HomeKit). Apple's own Home app does not show them. The kWh total is added up by the plugin from the device's own reports, so amounts reported while the device could not be reached are not in it: take it as a close figure, not a meter's reading |
| Socket with several switches or a USB port | One accessory that opens on round buttons, like a power strip: one for each switch and one for the USB port, each named after the device ("Kitchen Toaster USB") |
| Wall switch | A switch for each gang |
| Dimmer, simple light | A light with its brightness |
| Inching (auto-off) of a plug | Optional switch that turns it on and off, and optionally the minutes left until it goes off. Its time is set in the device's options |

A socket with a USB port in Apple Home: one round button for the socket, one for the USB port, and the optional Inching switch.
<p align="center"><img src="assets/screenshots/home-round-buttons.png" width="260" alt="A socket with a USB port in Apple Home, on round buttons"></p>

### More kinds, as a trial (0.2)

These follow Tuya's published standard functions for each kind. They are marked **Trial** in the settings until owners confirm them on real devices; if one does not behave, please [report it](https://github.com/Abdulazizruh/homebridge-tuya-easy/issues).

| Device | In Apple Home |
|---|---|
| Colour and white bulbs, light strips | Light with brightness, warmth and colour |
| Air conditioner, heater, thermostat | Heater/cooler: power, mode, set temperature, room temperature, fan steps, swing. A device that takes half degrees can be made to move by whole degrees ("Temperature step in Apple Home" in its options); the step is never finer than the device takes |
| Fan (and its light) | Fan with speed, swing and direction |
| Curtain, blind, window | Window covering with position ("reverse" in its options if open and closed are the wrong way round) |
| Garage door | Garage door opener |
| Air purifier | Child lock, and the filter's life with a change notice when the device gives it as a percent. Air purifier with speed and auto/manual, and air quality where it measures it |
| Humidifier, dehumidifier | Humidifier/dehumidifier with the humidity to keep |
| Water valve, irrigation | Valve |
| Sensors: door, motion, presence, leak, gas, smoke, CO, CO2, temperature, humidity, light, PM2.5 | The matching HomeKit sensor, with battery level |
| Bulb whose warmth can change | **Adaptive Lighting**, when ticked in its options: Apple Home then moves its warmth through the day (HomeKit) |
| Star projector (galaxy lamp) | Three parts: the background as a colour light, the lasers as a light with their brightness, and the star rotation as a fan whose speed is the rotation speed. The fan's switch is the projector's own. Known models only, marked as a trial |
| Wireless button, scene switch | A button for each key: one press, two presses and a long press each run a scene or an automation, with the battery level. Reached through the cloud (choose the cloud as a fallback) |
| Infrared remote hub | **Taught from the settings page:** type a name, press "Learn", point the original remote at it. Each button it was taught is a switch in Apple Home that sends the signal, for scenes, automations and Siri. The hub is reached on the home network |

Battery sensors and devices behind a Zigbee or Bluetooth hub cannot be reached on the home network: they need **Local first, cloud as a fallback** in step 1 of the settings. Cameras, locks and infrared remotes are listed as not supported yet.

The settings page says how each device is reached at this moment: **Connected** on the home network, **Connected · cloud** through Tuya's cloud.
<p align="center"><img src="assets/screenshots/via-cloud.png" width="320" alt="Devices reached through the cloud, each marked Connected · cloud"></p>

## Setup

1. In Homebridge, open **Plugins**, search for **Tuya Easy** and install it. Run it as a **child bridge**.
2. Open the plugin's settings. The page reads from top to bottom:
   1. **How your devices are reached**: choose *Local only*, or *Local first, cloud as a fallback* if you have battery sensors or devices behind a hub.
   2. **Link your account, once**: in the Tuya or Smart Life app open *Me → Settings → Account and Security → User Code*, type that code in the settings, press **Show the code to scan**, scan it with the app and confirm.
   3. **Bring my devices**: the plugin reads your devices from the account, then listens for each on your home network. Tick the ones you want, rename them if you like, and press **Add the ticked devices**.
3. Restart the child bridge and add it to Apple Home with its own code.

After that first start, what you change in the settings (a name, a part, a device added or removed, how devices are reached) reaches Apple Home by itself within a few seconds. The bridge is not restarted, and the devices you did not touch keep their connection.

Where the two things are in the Tuya or Smart Life app: the **User Code** at the bottom of *Account and Security*, and the scan button at the top of the *Me* tab.
<p align="center"><img src="assets/screenshots/user-code.png" width="260" alt="The User Code line at the bottom of Account and Security in the Tuya app"></p>
<p align="center"><img src="assets/screenshots/scan-button.png" width="320" alt="The scan button at the top of the Me tab in the Tuya app"></p>

The settings page once the account is linked and the devices are added: each device with its address on your network and whether it is connected.
<p align="center"><img src="assets/screenshots/settings-page.png" width="300" alt="The settings page with the account linked and the devices connected, each marked with how it is shown: here, over Matter"></p>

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

- **By hand**: a device ID and its 16-character local key, as a plug, a switch with up to 4 buttons or a dimmer, and as a trial a white light, a colour light or a curtain. Any other kind is added from the account.
- **From another Tuya plugin on the same Homebridge**: read only when you press the button, never written to.


<p align="center"><img src="assets/screenshots/other-ways.png" width="320" alt="Other ways to add a device: by hand, or from another Tuya plugin"></p>

## The device's own settings

Some settings live in the device itself and have no place in Apple Home: what a plug does when power returns, its indicator light, its child lock, its timer (set it in minutes, see the time left, stop it) and how long its auto-off waits. When your account says a device has one, it shows in that device's **Options** with the device's own choices, and is sent through your account like the Tuya app does. These settings therefore need the internet, even under **Local only**: commands from Apple Home stay on the home network, while a device's own settings, and looking up a key the device changed, go through your account. With **Local first, cloud as a fallback**, a command that fails on the home network is sent through the cloud at once.

<p align="center"><img src="assets/screenshots/own-settings.png" width="300" alt="A plug's own settings: after a power cut, the indicator light, the child lock, the timer and the auto-off time"></p>

## A report for support

**A report for support**, near the bottom of the settings page, describes each device: its kind, protocol, functions and data points, what the plugin uses and what it leaves unused, and, while Homebridge runs, what the device sends at home that its account does not list. Attach it to an issue when a device does not work or is of a kind not covered yet. It holds no keys, no account, no addresses and no device names.

## Matter (optional)

Homebridge 2 can run a Matter server next to HomeKit for each bridge. Where it is switched on for this plugin's bridge, the same devices can be shown over Matter too, for Apple Home, Google Home, Alexa, SmartThings and other Matter controllers. HomeKit stays exactly as it is until you choose otherwise.

1. In Homebridge: **Plugins**, this plugin, **Settings**, **Child Bridge Settings**, tick **Enable Matter**, save and restart the bridge. On the Homebridge status page, the Matter mark beside **Tuya Easy** then turns green. With Matter on, the bridge takes a few seconds longer to start (Homebridge loads Matter first); control afterwards is as quick as before.
2. In this plugin's settings page, under **Matter (optional)**, choose how all devices are shown: **HomeKit** (as always), **HomeKit and Matter**, or **Matter alone**. Any single device can have its own choice under **Shown through** in its Options.
3. Link the Matter bridge from the other app with the pairing code Homebridge shows under this plugin's **Bridge Settings**.
4. **A second app** (Google Home, Alexa, SmartThings): Homebridge's code is used once, for the first app. For the next one take a new code from the first: in Apple Home, **Home Settings**, **Home Hubs & Bridges**, this bridge, **Turn On Pairing Mode**, and enter that code in the other app where it adds a Matter device. The state is one everywhere; each app needs its own Matter hub at home. Apple Home may list the bridge as "Matter Accessory"; its name is changed on that same page, to "Tuya Easy Matter" for instance, to tell it from the HomeKit bridge.

<p align="center"><img src="assets/screenshots/matter-enable.png" width="300" alt="Enable Matter switched on in the child bridge settings, with the Matter pairing code below it"> <img src="assets/screenshots/matter-choice.png" width="300" alt="The Matter section of the settings page: HomeKit, HomeKit and Matter, or Matter alone"></p>

<p align="center"><img src="assets/screenshots/matter-second-app.png" width="300" alt="The bridge in Apple Home, under Home Hubs & Bridges, named Tuya Easy Matter, with Turn On Pairing Mode marked"> <img src="assets/screenshots/matter-bridges.png" width="300" alt="The Bridges card on the Homebridge status page, with the Matter mark green beside Tuya Easy"></p>

The name, the parts and the options of a device are the same either way, and there is one state: switched from one side, it changes on the other. A device with several parts (a socket with its USB ports, a switch with three buttons) is one accessory holding them, as in HomeKit; in its Options it can be set to show each part as its own accessory. A new accessory over Matter lands in the room the other app chooses (the default room in Apple Home), and is moved from there once. Shown over Matter: plugs and switches (with power, voltage, current and energy where the plug measures them), lights (brightness, warmth, colour), air conditioners and heaters, curtains, fans, valves, and contact, motion, presence, leak, temperature and humidity sensors. HomeKit only: time left on a timer, garage doors, air purifiers, humidifiers and the remaining sensors. For a device shown over Matter alone, time left still shows in HomeKit when it is set to "Its own accessory".

Where a plug measures power, the Home app shows it on the tile next to On:

<p align="center"><img src="assets/screenshots/matter-power.png" width="640" alt="Plugs in the Apple Home app over Matter, with the power drawn shown on the tile: On, 1.75 kW and On, 58 W"></p>

A device shown both ways and linked to Apple Home both ways appears there twice. For Apple Home through Matter, choose **Matter alone** for that device: it leaves HomeKit and comes back in Apple Home as a new accessory, so its room, scenes and automations are set again.

Homebridge's Matter support is new and is not certified; some apps warn about that when linking.

## Integration with desktop apps

For desktop apps that run Homebridge with this plugin inside them. In Homebridge itself nothing of this is used.

- The code is in `src/hostControl.js`. It works only when the app has put `globalThis.easyBridge` (with `register(pluginName, provider)`) in the same process before the plugin starts; without it, the plugin does nothing more than it does in Homebridge.
- The app is given each device with the UUID of its accessory and every function it has: switches and USB ports, a light's brightness, warmth and colour, an air conditioner's mode, temperature, fan and swing, the device's own settings (child lock, power-on state, indicator light, timer, auto-off), readings, and the buttons taught to an infrared remote. Each function says whether it is shown in Apple Home now.
- A command goes through the device's open connection, the way one from Apple Home does. No connection is opened to a device or to the cloud, no file is written, nothing is written to the log, and there is no setting for it.

## Troubleshooting

### A part shows "No Response" in the Home app although it is switched off in the settings page

The plugin has removed it; the Home app is showing its own kept copy. The Eve app shows what the plugin really offers, if you want to be sure. The plugin tells Apple Home by itself after any part is removed. If the part stays, try these in order and stop at the one that works:

1. Press **Refresh the Home app** in the settings page (under "Support and troubleshooting"), then close the Home app fully and open it again.
2. Restart the home hub (HomePod or Apple TV).
3. Switch the part on and press Save, wait ten seconds, then switch it off and save again.
4. Remove this one device from Homebridge's kept accessories ("Remove single cached accessory") and restart the plugin's bridge. The device comes back as new: put it back in its room, scenes and automations.
5. The last resort: remove the plugin's bridge from the Home app and add it again. Every device comes back as new, with no rooms, scenes or automations.

## Notes

- The account link is the one Tuya offers to Home Assistant through its device-sharing service; this plugin uses it the same way. It is an unofficial project, not affiliated with Tuya.
- A device's local key changes when the device is reset and paired again in the app. The plugin notices the refusals and fetches the new key from your account by itself; **Bring again** does the same at once.
- Kinds of device marked **Trial** in the settings have not been confirmed on real devices yet; see the [changelog](CHANGELOG.md).

## Thanks

Built on [tuyapi](https://github.com/codetheweb/tuyapi) for the local protocol, on the request format of Tuya's [tuya-device-sharing-sdk](https://github.com/tuya/tuya-device-sharing-sdk), and on the function codes listed by [@homebridge-plugins/homebridge-tuya](https://github.com/homebridge-plugins/homebridge-tuya) for each kind of device. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT
