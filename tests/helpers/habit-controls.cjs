// Exercise the same explicit expand action used by a person before navigation.
async function openHabitControls(page, {keyboard=false}={}) {
  const panel = page.locator('details.habit-toolbar');
  await panel.waitFor({state:'attached'});
  if (!await panel.evaluate(element => element.open)) {
    const summary=panel.locator(':scope > summary');
    if(keyboard)await summary.press('Enter');else await summary.click();
  }
}
module.exports = {openHabitControls};
