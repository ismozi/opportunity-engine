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

1. `.env`: `OE_DASHBOARD_LAN=1`, then `pnpm dev`. It prints the pairing links (Wi-Fi and Tailscale) and an
   `oeapp://connect?u=…` app link.
2. On the phone's browser (already paired), open **Settings → Phone app → Download**, and install it (Android asks
   you to allow your browser to install apps once).
3. Open the app and paste the pairing link (the Tailscale one works anywhere on your tailnet), or open the
   `oeapp://` link on the phone.

If the dashboard answers "not paired" (token reset), the app goes back to the connect screen. "Can't reach your Mac"
offers Try again and Change server.
