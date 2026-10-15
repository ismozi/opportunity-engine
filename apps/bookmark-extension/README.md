# X bookmarks companion

This local Chrome extension reads the rendered **X Bookmarks** page, including post text, creator credit,
photo URLs and video thumbnails. It scrolls the page when you click Import in Opportunity Engine. It uses your
existing browser sign-in. No X API, subscription, model call, server, cookie access, or automatic background sync.

1. Open `chrome://extensions` in desktop Chrome, enable Developer mode, and click **Load unpacked**.
2. Select this folder (`apps/bookmark-extension`). Or download/unzip the companion from the app's Inspiration page.
3. In the same Chrome profile, open `https://x.com/i/bookmarks` and sign in normally.
4. Open `http://127.0.0.1:3000/inspiration` (your dashboard's port is supported too), refresh if it was already open,
   then click **Import bookmarks**. X becomes active briefly while the extension scrolls; the library returns when done.
5. Use **Import more** to continue down the page, or **Refresh recent** to start at the top. Imports deduplicate and
   preserve your selections and notes. A pass is bounded to 100 posts / 18 visible-page reads.

Only imported references are stored in the local app's SQLite database. Saved references remain when a subsequent
import doesn't contain them. Removing from Library clears the selection; it doesn't remove a bookmark from X.
The extension never clicks X's post, like, follow or bookmark controls. It has no cookie, webRequest or storage
permission and never reads browser credentials or X's hidden application state.

X often uses `blob:` video streams. These cannot be imported as reusable media URLs from rendered DOM; those cards
show their thumbnail and **Watch on X** to hear/watch the original. Direct CDN MP4s, when present in the DOM, play in
the library with sound controls. CDN URLs may expire; refresh recent or re-import their position to renew them.
The source links remain. This library does not download or archive originals, and does not yet steer films.

Import works on desktop Chrome at loopback URLs only (`127.0.0.1` or `localhost`). The phone app can browse, curate
and annotate the imported collection on its paired dashboard. To disconnect, disable/remove this extension in
Chrome; the private library remains. X UI changes can require updating the DOM selectors. Reload the extension
after updating these files, then refresh the dashboard tab.
