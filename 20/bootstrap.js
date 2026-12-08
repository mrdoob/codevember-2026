import { startExperiment } from './main.js';
startExperiment().catch(error => {
  console.error(error);
  window.startError = String(error?.stack ?? error);
  const status = document.querySelector('#status');
  status.hidden = false;
  status.querySelector('.text').textContent = `Unable to start: ${error.message}`;
});
