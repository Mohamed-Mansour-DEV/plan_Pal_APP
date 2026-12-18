# DC-038 native audio: device report

**Status: NOT RUN.** No physical iPhone or Android phone was available. Simulator evidence does not count, so DC-038 stays open.

Screen: Settings → Microphone test. The build does not send audio (native sign-in is DC-036).

| # | Check | Android | iPhone |
|---|---|---|---|
| 1 | First tap asks for permission and does not start recording | not run | not run |
| 2 | Deny, deny again, then turn on in phone settings and record | not run | not run |
| 3 | Real speech is recorded and the length is right | not run | not run |
| 4 | Recording stops by itself at 30 seconds | not run | not run |
| 5 | Home button or app switch stops it, and it does not restart | not run | not run |
| 6 | Incoming phone call (full screen and banner) stops it | not run | not run |
| 7 | Unplug or disconnect a headset while recording | not run | not run |
| 8 | A quiet room for 10 seconds is not reported as a lost microphone | not run | not run |

Check 6 and 8 matter most on Android: expo-audio's stream gets no call callback, so the app treats two seconds of exact digital silence as a lost microphone. This has only been tested with generated buffers.

Still open: upload to the transcription API (needs DC-036 sign-in) and recordings of the runs above.
