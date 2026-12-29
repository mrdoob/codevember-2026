# 22 / Echo

A small light bounces round a concrete room, and its light is slow: 9 m/s, so it takes two seconds to cross from end to end. The room is lit by where the light was, not by where it is. Every bounce changes the light's colour and flashes; the flash sweeps over the floor, the columns and the walls as a widening front, and comes back off them as fainter, later echoes. Each bounce also rings a bell, heard when its flash reaches the camera, and then again from every wall.

```sh
npm start
```

Open <http://localhost:8022/> in a WebGPU browser. There is no build step. The page loads Three.js revision `8407ba1` from jsDelivr. `npm test` runs the Node checks of the flight.

## Controls

Click (or tap) to send the light there; drag to look round; **M** turns the sound off and on, **H** hides the interface. In the address, `?seed=` gives the same flight every time, `&dpr=` sets the pixel ratio, `&clean` hides the interface.

## How it works

- `path.js` keeps the last 16 straight legs of the flight. For any point, the light arriving there now left at the moment when its distance equals the time since times the speed of light: on a straight leg, a quadratic with one answer, so no history has to be sampled.
- `light.js` does the same on the GPU, with soft shadows from the columns and balls worked out from their shapes. The light sent back by the walls is gathered in 12 × 7 × 18 probes, 72 rays each a frame, each ray looking as far into the past as it is long. That makes the first echo's delay right; later ones are fed back through the probes a frame at a time, so they come a little early.
- `concrete.js` is the room: the shuttering's panels and tie holes, the polished floor's traced reflections, and the haze.
- `soundscape.js` mirrors each bounce in every wall and pair of walls, and plays the bell from each image as late as its way is long.
