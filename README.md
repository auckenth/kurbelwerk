# Kurbelwerk

Android app (Capacitor, TypeScript, Preact) for riding planned intervals.icu workouts on an FTMS smart trainer. It loads your plan and FTP from intervals.icu, controls the resistance and uploads the ride, including heart rate variability, to intervals.icu and Strava.

![Riding a threshold workout](docs/ride.png)

![Calendar with planned workouts](docs/calendar.png)

The screenshots show the demo mode with simulated data.

## Supported trainers

The app controls trainers through the Bluetooth standard FTMS (Fitness Machine Service), which most current smart trainers support. So far it has only been tested on a single trainer, so reports about other models are welcome.

For Tacx it depends on the model, according to [Garmin's compatibility table](https://developer.garmin.com/tacx-trainer/overview):

| Tacx model | FTMS control |
| --- | --- |
| NEO 3M, NEO Bike Plus, FLUX 2, FLUX S | Yes |
| NEO Bike Smart | With firmware 4.5.0 or later |
| NEO 2T, NEO 2, NEO, Flow, Vortex, Bushido, Genius, Magnum, Alpine | No |

Trainers that only support ANT+ do not work. Heart rate sensors need standard Bluetooth heart rate; DFA α1 also requires RR intervals, which chest straps usually provide.

## Setup

There is no ready-made APK to download; build the app as described under [Development](#development).

1. **intervals.icu**: copy the API key from the settings ("Developer Settings") and enter it in the app.
2. **Strava**: create your own application at <https://www.strava.com/settings/api> (requires a Strava subscription) with the callback domain `localhost`. Enter the client ID and client secret in the app and connect.
3. **Sensors**: tap the trainer or HR sensor on the start screen and pair it. From then on the app connects by itself.

Credentials are stored only in the app's private storage, never in this project.

## Languages

German, English, Italian, Spanish and French. The app follows the device language and falls back to English; the language can also be chosen in the settings.

Each language has its own file in `src/i18n`. `de.ts` defines which texts exist, and the type check fails if another language is missing one. To add a language, create its file and register it in `src/i18n/index.ts`.

## Development

```powershell
npm install
npm run dev          # in the browser; http://localhost:5173/?demo simulates sensors and plan
npm test             # session flow, resistance control, Bluetooth formats, FIT file, uploads, languages
npm run android:apk  # requires JDK 21 and the Android SDK (platform 37)
```

`JAVA_HOME` must point to the JDK and `ANDROID_HOME` to the Android SDK (or set `sdk.dir` in `android/local.properties`).

The APK is then written to `android/app/build/outputs/apk/debug/`.

## Behaviour

- **ERG**: the trainer receives the target power and holds it regardless of cadence.
- **Torque**: torque stays constant, so power rises linearly with cadence. 200 W at 80 rpm become 250 W at 100 rpm. The reference is the cadence given in the workout, otherwise the value from the settings.
- **FTP adjustment** only changes the targets for the rest of the workout. TSS is still calculated with the FTP from intervals.icu.
- **Start** is always manual. **Pause** follows your pedalling: when the cranks have been still for three seconds the workout pauses, and it resumes when you start pedalling again. A pause set by button lasts until you press start. After the plan ends, recording continues at 50 % FTP until you end the workout.
- **DFA α1** is calculated every 2 s from the last two minutes of RR intervals (box sizes 4 to 16, overlapping, half-life 40 s) and starts over after a pause; the first value appears after 90 s. Missing and misplaced beats are repaired, and short heart rate dips, such as when drinking, are excluded. Other programs may therefore show slightly different values. The limits 0.75 and 0.5 are common reference values, not personal thresholds.
- **RR intervals** are written to the FIT file as `hrv` messages, each received beat exactly once and in order.
- Rides are saved locally every 15 s. The app retries loading the plan and uploading rides by itself as soon as it is online again.

## Structure

| Folder | Contents |
| --- | --- |
| `src/core` | Workout model, session flow, metrics, resistance control |
| `src/ble` | Bluetooth formats, connections, simulator |
| `src/services` | intervals.icu, Strava, FIT export, storage |
| `src/i18n` | Texts in all languages |
| `src/ui` | User interface |
| `icon` | App icon as SVG and PNG |
| `docs` | Screenshots |

## License

The source code is available under the [MIT License](LICENSE). Dependencies keep their own licenses. In particular, FIT files are written with the Garmin FIT SDK, which is installed through npm and is subject to Garmin's FIT Protocol License Agreement. Check its terms before distributing builds of the app.

Kurbelwerk is an independent project and is not affiliated with or endorsed by intervals.icu, Strava, Garmin or any trainer manufacturer. All names and trademarks belong to their owners. DFA α1 and all other values are for training purposes only and are not medical advice.
