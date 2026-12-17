# DC-035 physical device smoke test

Status: NOT RUN. Fill in one column per phone.

## Android
1. Open the pull request's CI run and download `plan-pal-android-apks`.
2. Install the file from the `release` folder on the phone (allow installs from this source).
   It runs without a computer. The `debug` APK is the development build and needs `npm start` on a computer.

These APKs use a public debug key. Use them for testing only.

## iOS
Needs a Mac with Xcode (`npx expo run:ios --device`) or an owner-provided EAS project, plus Apple signing.

## Checks
| Check | Android | iPhone |
|---|---|---|
| Device and OS version | | |
| Commit | | |
| Installs and opens on Today | | |
| Four tabs switch | | |
| Settings opens and Back returns (iOS: edge swipe) | | |
| New task opens and closes with Back / swipe down | | |
| Keyboard does not cover Notes or the buttons | | |
| Nothing hidden behind notch, status bar or home indicator | | |
| Portrait only; light and dark follow the system | | |
| Largest system text size stays usable | | |
| Tester and date | | |
