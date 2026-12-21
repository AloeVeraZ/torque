// Inspect the browser surface only. Never enumerate devices, open a picker or
// sample a controller just because someone opened Settings.
const features = {
  usb: ['Control Hub over USB', n => n.usb?.requestDevice],
  hid: ['Axon programmer', n => n.hid?.requestDevice],
  serial: ['SWYFT programmer', n => n.serial?.requestPort],
  camera: ['Webcam', n => n.mediaDevices?.getUserMedia],
  gamepad: ['Gamepad', n => n.getGamepads],
  folder: ['Folder picker', (_, w) => w.showDirectoryPicker]
};

// iPhone and iPad (iPadOS shows itself as a Mac with touch) can't reach a robot from any browser: the sentence to show there, else null.
export function iosRobot(nav = globalThis.navigator) {
  return /iPhone|iPad|iPod/.test(nav?.userAgent) || nav?.platform === 'MacIntel' && nav?.maxTouchPoints > 1 ?
    'iPhone and iPad can’t connect to a robot from a website, in any browser. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android.' : null;
}

export function capability(key, env = globalThis) {
  const [label, method] = features[key];
  const result = (status, message) => ({label, status, available:status === 'available', message});
  if (env.isSecureContext === false) return result('insecure', 'Open Torque over HTTPS or on localhost.');
  const policy = env.document?.permissionsPolicy || env.document?.featurePolicy;
  try {
    // Unknown directives can return false even when the API is usable.
    if (key !== 'folder' && policy?.allowsFeature && (!policy.features || policy.features().includes(key)) && !policy.allowsFeature(key))
      return result('blocked', 'The page Torque is opened in doesn’t let it use this. Open Torque in its own tab, or ask whoever runs that page to allow it.');
  } catch { /* Policy introspection is optional. */ }
  try {
    if (typeof method(env.navigator, env.window) !== 'function') {
      const ios = iosRobot(env.navigator);
      if (['usb','hid','serial'].includes(key) && ios)
        return result('missing', key === 'usb' ? ios : 'iPhone and iPad browsers cannot connect directly to USB devices. Use Chrome on a computer or Chromebook.');
      return result('missing', key === 'folder' ? 'Unavailable. Use downloads instead.' :
        'Unavailable in this browser. Try a current desktop version of Chrome or Edge.');
    }
  } catch {
    return result('blocked', 'The browser blocked access. Check site permissions for Torque.');
  }
  return result('available', key === 'gamepad' ? 'Available. Press a button with Torque in focus.' : 'Available.');
}

export function setupCapabilities(parent) {
  const note = document.createElement('p'), list = document.createElement('dl');
  note.textContent = 'These checks show browser support only. Devices and permissions are unverified.';
  for (const key of Object.keys(features)) {
    const {label, status, message} = capability(key);
    const term = document.createElement('dt'), description = document.createElement('dd');
    term.textContent = label;
    description.dataset.capability = key;
    description.dataset.status = status;
    description.textContent = message;
    list.append(term, description);
  }
  parent.append(note, list);
}
