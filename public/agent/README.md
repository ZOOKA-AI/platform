# ZOOKA agent avatar

Source: the owner's clip 1000412662.mp4 (464x832, 5.2 s, silent), sent 2 Dec 2026
as the agent icon "that runs the commands and moves up and down".

Cut: per frame with OpenCV GrabCut seeded from the white sheet (the bright window
to the right is excluded), largest shape kept, holes filled; 9 frames where the
window leaked into the shape were dropped, leaving 54 frames at 12 fps. The crop
window follows the ghost (5-frame smoothing). "ZOOKA AGENT" (Geist Black, violet
#5C2BD6) is drawn under the face on each frame, centred on the sheet row it sits
on and clipped to the sheet.

- ghost-still.webp   128 px, the first paint and the reduced-motion version
- ghost-still-96.png 96 px still
- ghost-anim.webp    animated, 54 frames
- ghost.webm         VP9 with alpha, the smallest animated version

In the chat the working avatar is 44 px and floats up and down (zk-agent-bob),
never under prefers-reduced-motion.
