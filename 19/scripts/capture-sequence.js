import { TOUR_PERIOD } from '../viewer.js';

export const FPS = 30;
export const SIZE = 1024;
export const RENDER_SIZE = 1536;
// The page's lens is 52° tall on a wide screen; the square video takes 60° so it
// shows about as much across.
export const FOV = 60;

// The whole walk, once round, as one seamless loop: FRAMES frames, the walk's clock
// stretched by a few millionths to end on a whole frame. Before the first, PREROLL
// frames (a whole loop and a few seconds) are only worked out, not drawn, so that
// all that eases or is left behind (the camera's arm, the groove, the dust) is at
// the start as it will be at the end; the last WARM of them are drawn, for what
// the frames carry over from one to the next (the antialiasing, the near light,
// the exposure).
// BLEND frames run on past the end and are cross-faded into the first ones, for
// what does not come round exactly (the falling sand, the dust's puffs).
export const FRAMES = Math.round(TOUR_PERIOD * FPS);
export const SPEED = TOUR_PERIOD * FPS / FRAMES;
export const PREROLL = FRAMES + 150, WARM = 45, BLEND = 30;

// The camera behind the ball, turned slowly as someone might turn it as the walk
// goes on (viewer.js, turn), from the walk's own view: aside by up to ORBIT.aside
// (rad) either way, ORBIT.asides times a loop (a sine), and up by ORBIT.up and down
// by ORBIT.down, ORBIT.ups times a loop (a cosine, so the two seldom come round
// together), so that now the walls high over it show and now it is seen a little
// from above. (Round it twice a loop, as at first, the camera spent half the walk
// looking sideways into the walls.)
export const ORBIT = { aside: .45, asides: 2, up: .3, down: .45, ups: 3 };
const swing = (ORBIT.up + ORBIT.down) / 2, middle = (ORBIT.up - ORBIT.down) / 2;
export const spinAt = frame => ORBIT.aside * Math.sin(2 * Math.PI * ORBIT.asides * frame / FRAMES);
// (Phased to start near the walk's own view.)
export const tiltAt = frame => middle + swing * Math.cos(2 * Math.PI * ORBIT.ups * frame / FRAMES + Math.acos(-middle / swing));

// The walk's time and the scene's at a frame (any integer: negative ones are the
// preroll's).
export const walkTimeAt = frame => frame / FPS * SPEED;
export const sceneTimeAt = frame => frame / FPS;
