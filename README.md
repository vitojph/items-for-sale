# Items for sale

I'm moving and I'm selling and eventually giving away some things (two beds, a couch, a standing desk, random, clothes).

I want to create a simple static website with pics and brief descriptions of the items. I was planning to publish it on netlify or github pages, so that I can easily push changes to the listings by keeping the same public url.

Other items we're selling in Facebook Market can be found here: <https://docs.google.com/spreadsheets/d/1tkMzD-MtxNheBQp0qjcR2JZqo4TYr5Ru2xX1CI90DkM/edit?gid=0#gid=0>

## Updating listings

1. Add or edit a folder under `items/<slug>/` with a `description.md` file and your photos (`.jpg`, `.jpeg`, `.png`, `.webp`).
2. Plain one-line `description.md` files work as-is. You can also add optional YAML frontmatter at the top:

   ```markdown
   ---
   title: Standing desk
   price: $150
   status: available
   cover: photo-main.jpg
   photos:
     - photo-main.jpg
     - photo-side.jpg
   order: 1
   link: https://example.com/listing
   ---
   Adjustable standing desk in good condition.
   ```

   Supported statuses: `available` (default), `pending`, `free`, and `sold` (shows a muted Sold badge on the card). Use `photos` to specify an explicit gallery/lightbox photo order (any unlisted photos in the folder are appended after them). If `cover` is omitted, the build uses the first photo in `photos` or picks the first full-room photo skipping `detail*` close-ups.
3. Site title, intro text, optional pickup note, contact settings, and the Google Sheet link live in `site.json`.
4. Preview or test locally with Node 20+:

   ```bash
   npm install
   npm run build
   npm test
   npm run preview
   ```

5. Push to `main` to rebuild and publish automatically on Netlify (configured in `netlify.toml`), keeping the same public URL.

