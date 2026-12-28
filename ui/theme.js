'use strict';
// Runs before the stylesheets paint so a saved Light or Dark choice never flashes.
(()=>{let theme='dark';try{theme=(window.TorquePreferenceStorage||localStorage).getItem('deck-theme')||'dark';}catch{}if(theme==='light'||theme==='dark')document.documentElement.dataset.theme=theme;})();
