'use strict';

async function openCalibrationSection(page, section, {all = false} = {}) {
  const root = page.locator('#calibrate-view');
  if (!await root.isVisible()) await page.evaluate(() => window.deck.page('calibrate'));
  const nested = root.locator('#cal-robot-' + section);
  if (!await nested.isVisible()) await root.getByRole('tab', {name: 'Robot', exact: true}).click();
  // Older editor fixtures still exercise the Setup deep links, no longer tuning tabs.
  if(section==='electronics'||section==='mechanisms'){
    await page.evaluate(step=>simulation.flow(step),section==='mechanisms'?'tune':'electronics');
    await root.locator('#cal-panel-'+section).waitFor();
  }else await nested.click();
  if (section === 'mechanisms' && all) {
    const expand = root.locator('#cal-mech-all[aria-expanded=false]:visible');
    if (await expand.count()) await expand.click();
  }
}

module.exports = {openCalibrationSection};
