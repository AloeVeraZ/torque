// A team can pass a robot folder between systems with different rules for
// case, composed Unicode, and trailing periods. Never use this key as a path.
export function nameKey(name) {
  return name.normalize('NFKC').trim().replace(/[. ]+$/, '').toLowerCase();
}

const reserved = new Set(['starter mecanum demo','reset','torque models','torque.json','torque autosave.json']);
// saved: a folder already on disk under this name keeps opening, so it skips what only stops a new one.
export function nameProblem(name, saved = false) {
  if (typeof name !== 'string' || !name.trim()) return 'Enter a robot name.';
  if (name.length > 40) return 'Use 40 characters or fewer.';
  const normalized = name.normalize('NFKC');
  if (name !== name.trim() || normalized.startsWith('.') || normalized.endsWith('.'))
    return 'Avoid spaces or periods at the start or end of the name.';
  if (/[<>:"/\\|?*\x00-\x1f\x7f\ud800-\udfff]/u.test(normalized))
    return 'Use a name without slashes, quotes, angle brackets, colons, pipes, question marks or asterisks.';
  const key = nameKey(name);
  if (reserved.has(key)) return 'Torque reserves this name. Choose a different robot name.';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(\.|$)/.test(key))
    return 'Windows reserves this name. Choose a different robot name.';
  if (saved) return '';
  // Chrome refuses to make a folder with these names, and one refused name stops every save of the folder.
  if (/^~|~$/.test(name)) return 'Avoid a ~ at the start or end of the name.';
  if (/[\p{Cc}\p{Cf}\p{Noncharacter_Code_Point}]/u.test(name))
    return 'Remove joined emoji and invisible characters from the name. If you pasted it, type it instead.';
  if (/\.(lnk|url|scf|\{[^.]*\})$|^clock\$$/i.test(name)) return 'Your browser reserves this name. Choose a different robot name.';
  return '';
}

// No new project or directory is created while someone is still typing.
// Check again on submit in case another team member added a folder.
export function askSetupName({title, action, initial, validate, starter}) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'web-utility';
    dialog.setAttribute('aria-labelledby', 'web-setup-name-title');
    dialog.innerHTML = `<h2 id="web-setup-name-title"></h2>
      <form>
        <label for="web-setup-name">Setup name</label>
        <input id="web-setup-name" maxlength="40" aria-describedby="web-setup-name-error" autocomplete="off" autofocus>
        ${starter ? `<label for="web-chassis">Starter chassis</label>
        <select id="web-chassis"><option value="mecanum">Starter Mecanum</option><option value="swerve">Starter Swerve</option></select>
        <div hidden><label for="web-pods">Swerve pods</label>
        <select id="web-pods"><option value="4">4 · Coaxial</option><option value="3">3 · Kiwi</option><option value="2">2 · Differential</option></select></div>` : ''}
        <p class="notice bad" role="alert" id="web-setup-name-error" hidden></p>
        <div class="button-row">
          <button type="button" class="secondary">Cancel</button>
          <button type="submit" class="primary"></button>
        </div>
      </form>`;
    if (starter) {
      const chassis = dialog.querySelector('#web-chassis'), pods = dialog.querySelector('#web-pods');
      chassis.onchange = pods.onchange = () => {
        pods.parentElement.hidden = chassis.value !== 'swerve';
        starter.pods = pods.parentElement.hidden ? 0 : Number(pods.value);
      };
    }
    const input = dialog.querySelector('input');
    const error = dialog.querySelector('[role=alert]');
    const submit = dialog.querySelector('button.primary');
    dialog.querySelector('h2').textContent = title;
    submit.textContent = action;
    input.value = initial;
    function show(message) {
      error.hidden = !message;
      error.textContent = message;
      input.setAttribute('aria-invalid', String(!!message));
    }
    function check() {
      const message = validate(input.value.trim());
      show(message);
      return !message;
    }
    dialog.querySelector('button.secondary').onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue || null);
    };
    input.oninput = check;
    dialog.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const requested = input.value.trim();
      submit.disabled = true;
      input.readOnly = true;
      try {
        await window.TorqueWorkspace?.refreshNames();
        if (dialog.open && input.value.trim() === requested && check()) dialog.close(requested);
      } catch {
        show('Torque could not check your robot folder. Reconnect the drive and try again.');
      } finally {
        submit.disabled = false;
        input.readOnly = false;
        if (dialog.open) input.focus();
      }
    };
    document.body.append(dialog);
    check();
    dialog.showModal();
    input.select();
  });
}
