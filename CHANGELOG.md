# Changelog

What changed for people who use the app. The part of a version becomes the notes of its release, and the app shows them with an update. A test version (beta) lists what is new since the version before it.

## [Unreleased]

## [0.3.0-beta.6] - 2027-01-01

- **Files**: a new screen in the sidebar with every file of your site, in its folders. Click one to read what is in it, such as a layout, a script or a settings file, or to see an image. You can't change files here; a page has a button to open it to write.
  - **Copy path** copies where a file is in your site, and **Copy full path** where it is on your computer. For a folder, and for more to do, use the other mouse button or the three dots.
  - **Find a file** looks for a part of a name or a folder.
  - Packages and what Git ignores are not listed.

## [0.3.0-beta.5] - 2027-01-01

- **Ask AI with a `/` in the text**: type `/ai` and what should happen on the line it is about, such as `/ai make this shorter`, and press Enter. On an empty line it writes something new, such as `/ai write a paragraph about sourdough`, and you see it while it is written. Then you keep or undo it. AI is in the menu of `/` too, which now also opens behind the words on a line.
- **Find and replace in a page**: press ⌘F (Ctrl+F), or click the magnifying glass above the text. You see how many there are, go through them, and replace one or all. You can look for the exact capitals or for whole words only.
- **Find and replace in all pages**: press ⇧⌘F (Ctrl+Shift+F), or look for it with ⌘P. You see every place first, with what it becomes, and choose which pages to change. **Undo** brings it all back. It changes the text and the written details of a page, and leaves addresses, tags and choices alone.
- **Links you could add**: the **Check** of a page shows words that are also in the title of another page, with a button to link to it. **Find pages that could link here** does the same the other way around. It compares words on your computer, without AI.
- **Pages that nothing links to**: a new choice in the **Site check**.
- **Comment on one part of a review**: under each paragraph or detail that changed is **Comment**, and you can answer what others said there. In the changed lines of a file, you can comment on one line. Comments are shown where they belong instead of all below the file, and they are on GitHub too.

## [0.3.0-beta.4] - 2027-01-01

- **Earlier chats with the AI assistant**: your chats are kept on this computer. Click **Earlier chats** above the chat to open one and go on with it, also when it was about another page or you closed the app in between. **New chat** starts again with nothing. You can delete a chat there.
- The AI assistant still knows what was said when you go on with a chat after a while. It had forgotten it.

## [0.3.0-beta.3] - 2027-01-01

- **Answers of the AI assistant are easier to read**: headings, bold, lists, tables, links and code look as they should. You saw the marks, such as `**`.
- When you take a change that the AI assistant made, you stay in the conversation. It went to Details.
- **Quote from the chat**: select words in an answer of the AI assistant and click **Quote**, or use the other mouse button. They come above the box to type in, to ask something about them.

## [0.3.0-beta.2] - 2027-01-01

- A click on the path of a page, in the menu with the three dots, no longer crashes the window. The same could happen in other menus, when you clicked next to a button or on one that is off.

- **Choose what a field starts with in a new page**, under **Starts with** in the settings of the field. It is there now for almost every type, also for tags, categories, lists, drafts, images, files, and choices with more than one answer. A date can start with the current date and time, and a yes or no with yes: those were switches at the bottom, which were easy to miss.
- A new page from a template also uses what its fields start with, for what the template leaves empty or does not have. Dates that start with the current time get it there too, instead of the date in the template.

## [0.3.0-beta.1] - 2026-12-31

- **Corrections while you write**, for pages in English: spelling, grammar, and what can be written better. A line under the words shows where. Point at it, click it or use the other mouse button to see what it can be instead. Click anywhere else to close it.
  - It works on your computer, also without internet. Your text is not sent anywhere.
  - For a typo in a short word, the word you most likely meant comes first: "of" for "fo".
  - Add names to your own words, or ignore a correction. Code, addresses and shortcodes are left alone.
  - The number of corrections is below the text: click it, or press F8, to go through them. With the arrows in the box you go to the next one or back. They are also listed under **Check**.
  - Under **App preferences** you turn it off, choose American, British, Australian, Canadian or Indian English, and change your words.
  - The app is about 20 MB larger because of it.
- **Let AI look at your whole text**, with the AI tool you already use in the app. Under **Check** there are three buttons, and what they find is marked in the text, with a better version to click:
  - **Proofread** finds mistakes that need the whole sentence to see. It works in any language.
  - **Tone** says how the page comes across, and which sentences don't fit with the rest.
  - **Sounds like AI?** points at sentences that read as if AI wrote them, says why, and offers a plainer one. It gives no score, because nobody can tell for sure from a text who wrote it.
  - Your text goes to your AI tool only when you click one of these.
- **More ways to rewrite with AI**: select a sentence or a paragraph and choose Rewrite, Sound more human, or another tone, such as friendly or professional.
- **App preferences** has a menu on the left, as Site settings has. It lists every section and marks the one you are looking at.
- **Check for updates on the first screen**, under the version of the app. When there is a new one, you download and install it from there too.
- **Choose what a new page starts with**: under Site settings → Basics → New pages, pick one of your templates. The box for a new page then has it chosen already. This is kept in `frontMatter.templates.default`, which only this app reads.
- **Suggestions of AI for a field** are in a box of their own, with a button to close it. When you pick a title or a description, the others go away. For tags and categories they stay, so you can pick more.
- A shortcode with a long text, such as a quote, wraps in the text and shows its first three lines. It made the text wider than the window. Pieces of the names of its values, such as "typ" of `type`, are no longer shown.
- **Close the panel next to the text** for more room to write, with the button at the top right of a page or with ⌥⌘B (Ctrl+Alt+B). The app remembers it. The panel opens by itself when you go to something in it, such as a field.
- The line under the toolbar goes all the way to the panel next to the text. It stopped just before it.
- **Tab puts an item of a list a level deeper**, and Shift+Tab brings it back. What is under the item goes with it, and numbers are counted again. It works for more items at once when you select them. To leave the text with Tab from a list, press Escape first.
- Enter behind a link in a list or a quote starts a new line and keeps the link whole. It cut the link in two. The same goes for bold and other marked text there.
- When you type `[words]()` and then the address between the brackets, all of it ends up in the link. After the first letter the rest came behind it. The same goes for an image and a shortcode.
- **Insert link** lists your newest pages first. With more than 50 pages, the ones you wrote last were often not in the list until you searched for them.
- **Media opens where you left it**: in the same folder, also after you were in a page or closed the app. The house in front of the folders brings you to the start, and so does a click on Media when it is open.
- **Sort your media**: last modified first, or by name. Last modified is what you see at first, and the app remembers what you choose. It is also in the window to choose an image.
- **Choosing an image for a page works like the Media screen.** You see your folders and go through them, and the next time it opens where you were.
  - Drop an image in the window, or upload it. Then you can give it another name, fill in its details, crop it or run your own media scripts on it, before you click **Use this image**.
  - Double-click an image to use it right away.
  - An image you add here is in the folder of your site at once, and no longer only when you save the page.
- After you rename an image or another file, the window says so and closes after two seconds. When you started from the menu on the file, it opened again with the new name.
- After you switch to another branch, the window for it stays closed. It could come back when the site was read again.
- When you move a file to another folder, the latest years and months come first in the list of folders.
- The list of a dropdown has the look of the app, in light and dark.

## [0.2.0] - 2026-12-31

- When an answer to a review is not taken, such as when something was added since you opened it, the reason stays on the screen. It went away after a moment.

## [0.2.0-beta.3] - 2026-12-30

- **Setting up a site is easier.**
  - Every kind of field can be made in the form now, also blocks, another page, an entry of a data file and a file. Blocks have a screen of their own.
  - Drag fields to another place, duplicate them, copy them to another page type, or add a ready-made set.
  - Ask for a web address, a length or your own pattern in a field, with your own message.
  - Saving says in words what changes. The lines of the file are under Show details.
  - Images have their own place in the settings, with your list of sizes. All settings has names you can read, and hides what only VS Code uses.
  - When a folder with pages is not shown, the app offers to add it.
- **More kinds of fields.**
  - Long lists have a box to search in: choices, other pages and entries of a data file.
  - A choice can also allow something that is not in the list. What a writer types can be added to the list for next time.
  - Text with formatting in a field, kept as Markdown or HTML. `wysiwyg` from the VS Code extension works here now.
  - A web address: paste a link or find a page by its title, and open it with a button.
  - A color, with a picker.
  - A list of small groups, such as links or questions with answers, without making a block first. In VS Code you can sort such a list, but not fill it in.
- **Fields from the VS Code extension that were missing or only partly there.**
  - JSON fields with a `dataType` have the form of your data, for each record: add, sort, change and delete them. Before, you had to type JSON.
  - An entry of a data file can bring more than its key along (`dataFileAdditionalFields`).
  - In a list of texts you can change a text where it is, and sort them.
  - `encodeEmoji` works: you see the emoji, and the file has the code.
  - A slug with `editable: false` can't be typed, but its button still works. On other fields the setting no longer locks them, as in VS Code.
  - Fields that come from a block (`fieldCollection`) also show inside a group.
  - A new block starts with the defaults of its fields. A default can have `{{fm.name}}`, for another field of the page, and `{{date|yyyy}}`.
  - A field that is hidden by a change you make is emptied, as in VS Code. Change it back, and what was in it is there again.
  - The settings of a field also have: how a date is written, steps of a number, one value without a list, and whether capitals matter in a condition.
- **Links follow a page** that you rename or move. The check of a page shows which pages link to it.
- **Site check** in the sidebar looks at every page at once: broken links, missing images and descriptions, and empty fields.
- **Tables**: add, move, sort and remove rows and columns.
- **Raw** moved from above the text to the details of a page. It swaps the fields for the front matter as it is written in the file, with the text still next to it.
- **Check** has a title above what it found, by how much it matters, and warnings are amber instead of grey.
- Checkboxes and radio buttons have the look of the app, in light and dark.
- `frontMatter.validation.enabled` works here too: turned off, nothing is said about values that don't fit.
- When you write at the end of a page, the line you are on no longer goes behind the bar with the number of words.

## [0.2.0-beta.2] - 2026-12-30

- When you undid something, or took away what you just typed, right while the page was being saved, that could be lost: it came back, or stayed in the file while it was gone from the screen. Redo could stop working too.

## [0.2.0-beta.1] - 2026-12-30

- **Reviews, for teams on GitHub.** Let someone look at changes before they are online. The publish screen asks once whether you want that; yes counts for everyone who works on the site. What you send becomes a pull request, and the app shows whether it is approved, changes are asked for, or it is in.
  - **Reviews** in the sidebar shows what waits for you. Read what changed in each page, or how it reads, without changing your own folder. Then comment, ask for changes, approve, or merge it.
  - **On the site** runs your site with the changes of a review, in a copy on your computer. The app asks first, as it runs the code of the review, and shows which code files are different.
  - Opening and answering reviews from the app needs [GitHub's own tool](https://cli.github.com), signed in. Without it, the app sends the changes and gives you the link to finish on GitHub.
  - It also works when the content is in a repository of its own. Each repository gets its own review, the content goes in first, and then the app sets the site to use the new content.
  - Whether your site has reviews is under Site settings, Reviews.
  - A site that can't have reviews, such as one that is not on GitHub, says so next to the setting.
- **More to do with your media.** Each file has a menu, under its button or the other mouse button: view it in full, copy its path, show it in Finder, rename, crop, or delete it.
  - **Resize** an image to one of a few sizes, or a size you type. Your own list of sizes is in the site settings.
  - **Convert** an image to WebP, JPEG or PNG. The pages that show it, and its details, follow to the new file.
  - **Optimize** writes a JPEG or WebP image again with less detail, when that makes it smaller.
  - You see the new size before you save, can keep the original, and can do it for a whole selection.
- **Site settings** lists the sections of a long form under its name, and marks the one you are looking at.
- A setting that you turn off is left out of the settings file when off is what it is anyway, instead of written as `false`.
- **Test versions** can be installed directly: from the releases page, or with `brew install --cask estruyf/tap/front-matter@beta`. The app then keeps getting them, until you choose released versions in the preferences.
- The bottom of the sidebar no longer gets cut off when there are changes from others to bring in.

## [0.1.0] - 2026-12-30

The first version of Front Matter as an app of its own, for Macs with Apple silicon. You don't need VS Code for it.

- **Your site is a folder.** Open one, get one from GitHub, or start a new site. It reads the same `frontmatter.json` as the VS Code extension.
- **Write and manage pages.** Forms for the front matter, a Markdown editor with a preview, and a list and calendar of all pages.
- **See your own site next to the text.** The app starts your site's dev server for you.
- **Media, tags, snippets and site data** each have their own screen.
- **Publish with Git.** See what changed, leave out what has to wait, and combine a page that someone else changed too.
- **Your own AI tool** can suggest fields, change text and translate, such as Claude Code or GitHub Copilot CLI.
- **Feedback.** Report a problem or an idea from the app. You read it over and send it on GitHub.
- **Updates.** The app says when there is a new version, and installs it when you choose to.
