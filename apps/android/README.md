# Android app

A ~30 KB app around your own dashboard: one WebView on `http://<your Mac>:3000`, plus native haptics and system bars
in the dashboard's colors (`window.OEApp`, used by `apps/dashboard/app/components/feel.tsx`). It stores only the
dashboard's address and the pairing cookie; it never talks to anything else. Links outside the dashboard open in
your browser.

## Build (on the Mac that runs the dashboard)

Once per machine (≈1.5 GB):

```bash
brew install openjdk@17
brew install --cask android-commandlinetools
yes | sdkmanager --sdk_root=/opt/homebrew/share/android-commandlinetools --licenses
sdkmanager --sdk_root=/opt/homebrew/share/android-commandlinetools "platform-tools" "platforms;android-35" "build-tools;35.0.0"
```

Then, after any change here:

```bash
pnpm android:build
```

No Gradle: `build.sh` runs aapt2 → javac → d8 → zipalign → apksigner from the SDK and writes
`data/android/opportunity-engine.apk`. It signs with a key made once in `~/.opportunity-engine/android.keystore`
(outside the repo), so a new build installs over the old one. `ANDROID_HOME`, `JAVA_HOME` and
`OE_ANDROID_KEYSTORE` override the defaults.

## Install and pair

1. `.env`: `OE_DASHBOARD_LAN=1`, then `pnpm start` (the production build: `pnpm dev`'s development server is
   several times slower on a phone). It prints the pairing links (Wi-Fi and Tailscale) and an
   `oeapp://connect?u=…` app link.
2. On the phone's browser (already paired), open **Settings → Phone app → Download**, and install it (Android asks
   you to allow your browser to install apps once).
3. Open the app and paste the pairing link (the Tailscale one works anywhere on your tailnet), or open the
   `oeapp://` link on the phone.

If the dashboard answers "not paired" (token reset), the app goes back to the connect screen. "Can't reach your Mac"
offers Try again and Change server, and retries by itself every 5 s: it goes away as soon as the dashboard answers.

## Test it on an emulator (or your phone)

`pnpm android:check` installs a debug build (`pnpm android:build --debug`: same app, its WebView open to adb) and
drives it with real touches, measuring inside the app's WebView: every screen fits the width with no script errors,
in light and dark; tabs, the back key, the first look, reels playing and swiping, and the offline screen recovering.
It prints PASS/FAIL, frame times, and saves screenshots to `data/android-check/`. It never decides a pitch.

Once per machine, an emulator (≈2 GB):

```bash
sdkmanager --sdk_root=/opt/homebrew/share/android-commandlinetools "emulator" "system-images;android-35;google_apis;arm64-v8a"
avdmanager create avd -n oe-test -k "system-images;android-35;google_apis;arm64-v8a"
```

(`avdmanager` and `sdkmanager` need `JAVA_HOME=/opt/homebrew/opt/openjdk@17`. Pixel-7-like screen: set
`hw.lcd.width=1080`, `hw.lcd.height=2400`, `hw.lcd.density=420`, `hw.ramSize=4096`, `hw.gpu.mode=host` in
`~/.android/avd/oe-test.avd/config.ini`.) Then:

```bash
/opt/homebrew/share/android-commandlinetools/emulator/emulator -avd oe-test -no-snapshot-save
OE_DASHBOARD_PORT=3100 OE_DASHBOARD_LAN=1 OE_DASHBOARD_TOKEN=<any 32+ chars> pnpm start:demo
pnpm android:check --pair <that token>
```

The emulator reaches the Mac at `10.0.2.2` (the default `--url http://10.0.2.2:3100`). Use demo data, never a copy
of `data/oe.sqlite`. The emulator finds bugs; it can't judge smoothness (its GPU is emulated: frame times sit near
17–20 ms whatever the page does). For that, run the same check on your phone over wireless debugging (Developer
options → Wireless debugging → pair with `adb pair`, then `adb connect`), with `--url` set to the address the phone
uses.
