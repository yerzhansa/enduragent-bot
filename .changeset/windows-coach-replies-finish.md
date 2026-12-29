---
"cycling-coach": patch
---

fix(core): start the bot on Windows by skipping the workout store's folder sync, which Windows refuses

User-facing: On Windows, the bot starts again. With an intervals.icu key set, it stopped with an error a second or two after every start.
