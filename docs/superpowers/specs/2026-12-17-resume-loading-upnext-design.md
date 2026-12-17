# Resume prompt, loading states and "Up next"

Approved 2026-12-17. Part one of two: the rest of the app is brought onto the design rules in a second update.

## Intent

Study sessions should flow: open the iPad, pick up where you were, and move through a course folder without
fiddling. Opening a video should never look stuck. Everything new follows the owner's design rules (contrast and
44 px targets first, then their own choices, then Apple's conventions, then tips from videos).

## Goals

- When a video stopped partway is opened, the player asks: Resume or Start over. A setting chooses Ask me
  (default) / Resume automatically / Start from the beginning.
- Smart memory: resuming goes back 3 s; a stop in the first 10 s starts over; a stop in the last 10 s counts as
  watched. Asking and closing again never moves the saved spot.
- "Continue where you left off" on the start screen resumes without asking.
- The remote keeps showing nothing: its play (or toggle) answers the question with Resume and the card goes away.
- Opening a video shows its name in the video's place ("Opening …"; "Preparing …" for MKV and TS) until the first
  picture, which is revealed out of that placeholder. Buffering mid-video shows a small spinner after 0.6 s only.
- When a video in a folder ends, a setting chooses: Stop / Show the next video (default) / Play the next video
  automatically after 5 s. While "Up next" is shown, the remote's play plays the next video.

## Non-goals

Restyling the existing screens (second update). Thumbnails. Changes to the remote's commands.

## Anti-goals

Anything that covers the video because of a remote command. A spinner for quick jumps. Losing a saved spot.

## Approaches considered

1. Ask with the video paused at the saved spot, a card in the middle (chosen): the frame behind is a reminder of
   where you were, and nothing plays before you choose.
2. Resume at once with a "Start over" chip for a few seconds: no decision, but it plays before you have looked,
   and the chip would sit over the video.
3. Ask before loading the video at all: no frame to recognise, and slower.

## Decided

- Card: "You stopped at 12:34 of 45:10 · 2 days ago", a progress bar, one filled button (Resume) and a quieter
  Start over; 44 px targets, 13 px corners, tabular numbers, no long dashes.
- The video element is still played inside the tap that opened it (then paused when asking), so the remote can
  start it later on iPad Safari.
- A spinner for buffering follows Apple's own player, which ranks above the "placeholder, not spinner" tip; with
  Reduce Motion it is a still label "Reading the video".
- Old setting "Resume each video where I stopped" off becomes "Start from the beginning".

## Left to the builder

Exact markup and wording of secondary text, timings within the rules (enter ≤ 250 ms ease-out, leave shorter).
