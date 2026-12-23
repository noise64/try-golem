// "../" leads from the page's mount to the deployment's root, where the counter's API is.
const counter = '../counters/web';
const value = document.getElementById('value');
const log = document.getElementById('log');

const show = async (response) => {
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  value.textContent = await response.json();
};

document.getElementById('increment').onclick = async () => show(await fetch(`${counter}/increment`, { method: 'POST' }));

document.getElementById('stream').onclick = () => {
  const started = performance.now();
  const events = new EventSource('ticks');
  events.onmessage = (event) => { log.textContent += `${event.data} at ${Math.round(performance.now() - started)} ms\n`; };
  events.onerror = () => events.close();
};

show(await fetch(`${counter}/value`));
