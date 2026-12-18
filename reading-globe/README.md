# The Reading Globe

An interactive 3D globe of books set in real cities and small towns. Spin and zoom the world, tap a city, and browse the fiction and non-fiction set there — including Hindi, Urdu, Bengali, Marathi, Tamil and Malayalam books. Flip on **Author mode** (top right of the globe) to see the cities, towns and villages where the writers were born, and use the palette button for a pastel style.

**Live site:** served with GitHub Pages from this repository.

## Files
- `index.html` — the whole site: globe (d3-geo on canvas), city panel, search, and the book list (`RAW` and `EXTRA` arrays near the top of the script).
- `world.json` — simplified Natural Earth 1:50m country outlines (TopoJSON, from `world-atlas`).

## Adding a book
Find the city in `RAW` (or add it to `EXTRA`) and add an entry:
`["Title", "Author", Year, "One-line note", "Language (optional)"]`

## Affiliate disclosure
Book links go to Amazon.in. As an Amazon Associate I earn from qualifying purchases.
