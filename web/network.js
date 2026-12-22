// A saved Wi-Fi name is a reminder. The browser cannot see or change the
// computer’s current network. Opening a tab never confirms a connection.
export function setupNetwork({robots, open}) {
  const find = id => document.getElementById(id);
  const popover = find('wifi-popover'), status = find('wifi-scan-message');
  find('robot-network').parentElement.hidden = true;
  find('robot-address-fields').insertAdjacentHTML('afterend', `
    <div id="web-network-field" hidden>
      <label for="web-robot-ssid">Wi-Fi name <span>Optional</span></label>
      <input id="web-robot-ssid" autocomplete="off" spellcheck="false" placeholder="Network name only">
    </div>`);
  status.insertAdjacentHTML('beforebegin', `
    <div id="web-network" hidden>
      <label for="web-network-robot">Saved Wi-Fi and robot</label>
      <select id="web-network-robot"></select>
      <div class="button-row">
        <button type="button" id="web-network-copy" class="secondary">Copy Wi-Fi name</button>
        <button type="button" id="web-network-open" class="primary">Open robot</button>
      </div>
    </div>`);
  const panel = find('web-network'), select = find('web-network-robot');
  const copy = find('web-network-copy'), launch = find('web-network-open');
  let choices = [], revision = 0;
  function reset() {
    revision++;
    status.textContent = '';
  }
  function refresh() {
    reset();
    if (popover.hidden) return;
    const last = select.value;
    choices = robots.list().filter(robot => {
      if (!robot.ssid) return false;
      try {
        const url = new URL(robot.url);
        return ['http:', 'https:'].includes(url.protocol) && url.hostname !== 'usb.control-hub';
      } catch { return false; }
    });
    panel.hidden = !choices.length;
    // Two robots named after the same Wi-Fi are told apart by their addresses.
    select.replaceChildren(...choices.map(r => new Option(r.ssid + ' · ' + (r.ssid === r.name ? new URL(r.url).host : r.name), r.id)));
    if (choices.some(r => r.id === last)) select.value = last;
    if (!choices.length) {
      status.textContent = 'Add a Wi-Fi name in Settings → Saved robots to see it here.';
      status.tabIndex = -1;
      status.focus();
    } else select.focus();
  }
  select.onchange = reset;
  async function act(button) {
    const robot = choices.find(r => r.id === select.value);
    if (!robot || popover.hidden) return;
    reset();
    const current = revision;
    let message;
    try {
      if (button === copy) {
        await navigator.clipboard.writeText(robot.ssid);
        message = 'Wi-Fi name copied.';
      } else {
        const opened = await open({id:robot.id});
        // open() answers with nothing for a tab, else with how Drive's Driver Station opened, whatever kind the robot was saved as.
        if (!opened) message = 'Robot address opened in a new tab.';
        else if (opened.opened === false) message = opened.error || 'Torque could not open the Driver Station. Go to Drive to see why.';
        else message = 'Opening the Driver Station in Drive.';
      }
    } catch (error) {
      message = button === copy ? 'Could not copy. Choose ' + robot.ssid + ' in your Wi-Fi settings.' :
        error.message || 'Could not open the robot address. Check pop-up permissions.';
    }
    if (revision === current) status.textContent = message;
  }
  copy.onclick = () => act(copy);
  launch.onclick = () => act(launch);
  // The shared renderer handles opening, Escape, outside clicks and focus return.
  new MutationObserver(refresh).observe(popover, {attributes:true, attributeFilter:['hidden']});
}
