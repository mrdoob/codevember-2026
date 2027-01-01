# 22 / Echo

A small light skips over the black water of an endless vaulted cistern, and light is slow here: 8 m/s. Every touch of the water sends out a train of coloured pulses, spheres of light that grow through the damp air and cross the columns and vaults as rings, long after the light has moved on. The water mirrors them back, bent by its ripples. Each touch also rings, heard when its light arrives, and then echoes from bay after bay.

```sh
npm start
```

Open <http://localhost:8022/> in a WebGPU browser. There is no build step. The page loads Three.js revision `8407ba1` from jsDelivr. `npm test` runs the Node checks of the flight.

## Controls

Click (or tap) the water to send the light there; drag to look round; **M** turns the sound off and on, **H** hides the interface. In the address, `?seed=` gives the same flight every time, `&dpr=` sets the pixel ratio, `&clean` hides the interface.

## How it works

- `path.js` flies the light in arcs from touch to touch, choosing places it can reach without meeting a column, and keeps the last nine hops. The light arriving at a point now left the lamp when its distance equalled the time since times the speed of light; that moment is solved for directly (a quadratic, then Newton's method for the arc), so no history is stored.
- `light.js` does the same on the GPU, for every surface, for the lamp's mirror image in the water, and for the air. Shadows come from the cistern's plan: a ray crosses the rows of columns one by one and can meet at most one in each. The ripples focus the mirrored light into moving bands. The glow from the stone all round is an approximation: the lamp's light again, later and softer.
- `cistern.js` builds the vaults, arches, columns and water, and marches the haze. The bays move with the camera, only those in view are drawn, and far ones are coarser.
- `soundscape.js` plays each touch when its light reaches the camera, then an echo for each row of bays further off.
