'use strict';
async function openSetupTool(page,tool){
  if(await page.locator('#setup-view').isHidden())await page.click('#robot-setup-tab');
  const tools=page.locator('#setup-tools');
  await tools.locator(`[data-flow="${tool}"]`).click();
}
module.exports={openSetupTool};
