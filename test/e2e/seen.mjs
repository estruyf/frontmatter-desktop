// Every page of the site that was opened stays loaded behind its tab. A person only sees one, so
// the tests only find what is in that one. The names on the tabs are also the names in the list,
// so a test about tabs looks in the tab bar itself.

export function onlySeen(page) {
  const all = page.locator.bind(page);
  const inSight = all(':not(.tab-page[hidden] *)');
  const notOnTab = all(':not(.tab-page[hidden] *):not(.page-tabs *)');
  page.locator = (...args) => all(...args).and(inSight);
  for (const by of ['getByLabel', 'getByText', 'getByRole']) {
    const find = page[by].bind(page);
    page[by] = (...args) => find(...args).and(notOnTab);
  }
  page.frameLocator = (selector) => page.locator(selector).contentFrame();
  return page;
}
