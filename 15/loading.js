export function createLoadingScreen() {
  const status = document.querySelector('#status');
  const text = status.querySelector('.text'), line = status.querySelector('.line');
  let completed = 0;

  return {
    update(fraction, message) {
      // Weighted preparation stages, not a download estimate or a timer.
      completed = Math.max(completed, Math.min(1, fraction));
      text.textContent = message;
      line.style.setProperty('--progress', completed);
    },
    finish() { status.hidden = true; },
    fail(message) {
      status.hidden = false; line.hidden = true;
      text.textContent = message;
    }
  };
}
