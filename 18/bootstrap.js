// Import inside the startup promise so failed engine/module downloads also
// reach the visible error message instead of leaving the loading label up.
async function start() {
  const { startExperiment } = await import('./main.js');
  await startExperiment();
}

start().catch(error => {
  console.error(error);
  const status = document.querySelector('#status');
  status.hidden = false;
  status.querySelector('.text').textContent = `Unable to start: ${error.message}`;
});
