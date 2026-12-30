// Shows Windows-style shortcuts and wording when Nightowl isn't running on a Mac.
const IS_MAC = !/Windows|Linux/.test(navigator.userAgent);
const osText = (s) => (IS_MAC ? s : s
  .replace(/[⌘⌥⇧]+/g, (m) => (m.includes('⌘') ? 'Ctrl+' : '') + (m.includes('⌥') ? 'Alt+' : '') + (m.includes('⇧') ? 'Shift+' : ''))
  .replace(/this Mac/g, 'this computer').replace(/in Finder/g, 'in folder'));
if (!IS_MAC) {
  document.body.classList.add('not-mac');
  for (const el of document.querySelectorAll('[title]')) el.title = osText(el.title);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) walk.currentNode.nodeValue = osText(walk.currentNode.nodeValue);
}
