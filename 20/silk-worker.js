import { weaveSilk, packSilk } from './silkmap.js';

// Weaves the shells' silk (silkmap.js) off the main thread.
self.onmessage = () => {
  const woven = weaveSilk(), data = packSilk(woven);
  self.postMessage({ size: woven.size, data, baves: woven.baves }, [data.buffer]);
};
