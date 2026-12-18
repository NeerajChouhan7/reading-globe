# The Reading Globe

An interactive 3D globe of books set in real cities and small towns. Spin and zoom the world, tap a city, and browse the fiction and non-fiction set there — including Hindi, Urdu, Bengali, Marathi, Tamil and Malayalam books. Flip on **Author mode** (top right of the globe) to see the cities, towns and villages where the writers were born.

**Live site:** served with GitHub Pages from this repository.

## Files
- `index.html` — the whole site: globe (d3-geo on canvas), city panel, search, and the book list (`RAW` and `EXTRA` arrays near the top of the script).
- `world.json` — simplified Natural Earth 1:50m country outlines (TopoJSON, from `world-atlas`).

## Adding a book
Find the city in `RAW` (or add it to `EXTRA`) and add an entry:
`["Title", "Author", Year, "One-line note", "Language (optional)"]`

## Reader suggestions
Visitors can suggest a book for any city or town in the world (**Suggest a book** in the sidebar, or the link at the bottom of a city's shelf).
`api/suggest.js` (a Vercel function) checks each one:

1. The city is typed with suggestions: cities already on the globe first, then any town worldwide (GeoNames data via the free Open-Meteo geocoding API). A verified book for a new place adds it to the globe as a new dot.
2. The book is looked up on Open Library, then Google Books, to confirm it exists and get its proper title, author and year.
3. It must be linked to that city in the book's subject places, subjects or description (old names count: Bombay, Calcutta, Saigon…).
4. If it's verified and not already listed, it's committed to `suggestions.json`, which redeploys the site, so it's live in about a minute.
   If the book is real but can't be placed in the city, a GitHub issue labelled `book-suggestion` is opened for review instead.

**Setup (once):** in Vercel → Project → Settings → Environment Variables, add `GITHUB_TOKEN`: a fine-grained GitHub token for this repo only, with *Contents: read and write* and *Issues: read and write*. Redeploy.
Optional: `AUTO_PUBLISH_UNCONFIRMED_PLACE=true` publishes real books even when the city link can't be confirmed.

To approve a reviewed suggestion, paste the JSON from the issue into `suggestions.json`. To remove one, delete its entry.

## Affiliate disclosure
Book links go to Amazon.in. As an Amazon Associate I earn from qualifying purchases.
