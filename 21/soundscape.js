// The nut and bolt heard close to, in a small studio's short, dry room. The
// sound itself is made on the audio thread (sound-worklet.js): the parts
// ringing at their modes, struck by the thread's rubbing and rattling, the
// clank on the head, the click off the end, the creak and the crack. Here:
// the room (a short reverb), a limiter, and what the page tells it each
// frame (how fast the two turn on each other, how hard the hand pulls,
// whether the nut is down on the head) and of each event.
// Browsers start audio only after a gesture: start() is called from the first
// pointer or key press.

// The room in `context`: what is played into `input` heard in it, through
// `master` (silent until turned up) and the limiter. (Also the video's,
// rendered offline: scripts/render-audio.js.)
export function createRoom(context) {
  const master = context.createGain(); master.gain.value = 0;
  const floor = context.createBiquadFilter(); floor.type = 'highpass'; floor.frequency.value = 80;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -6; limiter.knee.value = 4; limiter.ratio.value = 12; limiter.attack.value = .001; limiter.release.value = .12;
  master.connect(floor).connect(limiter).connect(context.destination);
  const input = context.createGain(); input.connect(master);
  const reverb = context.createConvolver(); reverb.buffer = impulse(context);
  const send = context.createGain(); send.gain.value = .22;
  input.connect(send).connect(reverb).connect(master);
  return { input, master };
}
// The room's sound: a short, dark tail, early reflections off the table and
// the stands.
function impulse(context, seconds = .5) {
  const rate = context.sampleRate, length = Math.round(rate * seconds), buffer = context.createBuffer(2, length, rate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let y = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate, cutoff = 2500 + 8000 * Math.exp(-t / .04), a = 1 - Math.exp(-2 * Math.PI * cutoff / rate);
      y += a * ((Math.random() * 2 - 1) - y);
      data[i] = y * Math.exp(-t / (seconds / 6.9)) * (t < .003 ? t / .003 : 1) * .5;
    }
  }
  return buffer;
}

export function createSoundscape() {
  let context = null, node = null, master, enabled = true;
  let metals = { nut: 'steel', bolt: 'steel' };

  function build() {
    context = new AudioContext({ latencyHint: 'interactive' });
    const room = createRoom(context), dry = room.input;
    master = room.master;
    context.audioWorklet.addModule(new URL('./sound-worklet.js', import.meta.url)).then(() => {
      node = new AudioWorkletNode(context, 'bolt-sound', {
        numberOfInputs: 0, outputChannelCount: [2], processorOptions: { seed: Math.floor(Math.random() * 1e9) }
      });
      node.connect(dry);
      node.port.postMessage({ type: 'metals', ...metals });
    }).catch(error => console.warn('No sound:', error));
  }

  function setMetals(next) {
    metals = { ...next };
    node?.port.postMessage({ type: 'metals', ...metals });
  }
  function event({ type, strength }) {
    if (node && enabled) node.port.postMessage({ type, strength });
  }
  // Each frame: how fast they turn on each other (rad/s), how hard the hand
  // pulls (0 to 1), whether the nut is down on the head.
  function update(slip, load = 0, seated = false) {
    if (!node || !enabled) return;
    const t = context.currentTime, p = node.parameters;
    p.get('speed').setTargetAtTime(slip, t, .015);
    p.get('load').setTargetAtTime(load, t, .04);
    p.get('seated').setTargetAtTime(seated ? 1 : 0, t, .01);
  }

  return {
    get context() { return context; },
    start() {
      if (!context) build();
      if (context.state === 'suspended') context.resume();
      if (enabled) master.gain.setTargetAtTime(1, context.currentTime, .1);
    },
    setEnabled(on) {
      enabled = on;
      if (!context) return;
      master.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, .05);
    },
    setMetals, event, update,
    suspend() { context?.suspend(); },
    resume() { if (context && enabled) context.resume(); }
  };
}
