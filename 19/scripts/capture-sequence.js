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
// all that eases or is left behind (the ball's groove, the dust) is at
// the start as it will be at the end; the last WARM of them are drawn, for what
// the frames carry over from one to the next (the antialiasing, the near light,
// the exposure).
// BLEND frames run on past the end and are cross-faded into the first ones, for
// what does not come round exactly (the falling sand, the dust's puffs).
export const FRAMES = Math.round(TOUR_PERIOD * FPS);
export const SPEED = TOUR_PERIOD * FPS / FRAMES;
export const PREROLL = FRAMES + 150, WARM = 45, BLEND = 30;

// The camera the walk's own, behind the ball as the page has it when left to
// itself, but lowered now and then, SWING.dips times a loop, by up to SWING.down
// (m), easing down and back up and resting at its own height between; turned up
// about the ball as it goes down, so that the ball keeps its place in the picture
// and the walls rise over it, and SWING.tilt (rad) more at the lowest, for more of
// them. (Only tilted up, as at first, it lost the ball out of the bottom of the
// picture before it showed much more of the walls.) Its place is otherwise the
// walk's, so the loop closes on it as on the walk.
export const SWING = { down: .5, tilt: .08, dips: 3 };
export const dipAt = frame => ((1 - Math.cos(2 * Math.PI * SWING.dips * frame / FRAMES)) / 2) ** 2;

// The walk's time and the scene's at a frame (any integer: negative ones are the
// preroll's).
export const walkTimeAt = frame => frame / FPS * SPEED;
export const sceneTimeAt = frame => frame / FPS;
