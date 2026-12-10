import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
const VALID_STATUSES = new Set(["available", "pending", "free", "sold"]);

export function formatSlugTitle(slug) {
  const words = slug.trim().split(/[-_\s]+/).filter(Boolean);
  if (words.length === 0) return slug;
  const joined = words.join(" ");
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

function unquoteYamlValue(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function safeHttpUrl(value) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function parseFrontmatterList(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const inner =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const seen = new Set();
  const items = [];
  for (const part of inner.split(",")) {
    const val = unquoteYamlValue(part);
    if (val && !seen.has(val)) {
      seen.add(val);
      items.push(val);
    }
  }
  return items;
}

export function parseDescription(raw, slug) {
  const normalized = raw.replace(/\r\n/g, "\n");
  const meta = {};
  let listKey = null;
  let body = normalized;

  if (normalized.startsWith("---\n")) {
    const endIdx = normalized.indexOf("\n---", 4);
    if (endIdx !== -1) {
      const afterFence = normalized.slice(endIdx + 4);
      if (afterFence === "" || afterFence.startsWith("\n")) {
        const frontmatterBlock = normalized.slice(4, endIdx);
        for (const line of frontmatterBlock.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;

          if (listKey && /^-\s+/.test(trimmed)) {
            const item = unquoteYamlValue(trimmed.slice(1));
            if (item && !meta[listKey].includes(item)) {
              meta[listKey].push(item);
            }
            continue;
          }

          listKey = null;
          const colonIdx = trimmed.indexOf(":");
          if (colonIdx === -1) continue;
          const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
          const rawVal = trimmed.slice(colonIdx + 1);
          if (key === "photos") {
            const parsedList = parseFrontmatterList(rawVal);
            meta.photos = parsedList;
            if (!rawVal.trim()) {
              listKey = "photos";
            }
            continue;
          }
          const val = unquoteYamlValue(rawVal);
          if (val !== "") {
            meta[key] = val;
          }
        }
        body = afterFence.replace(/^\n/, "");
      }
    }
  }

  const rawStatus = meta.status ? meta.status.toLowerCase() : "available";
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : "available";

  let order = null;
  if (meta.order !== undefined) {
    const parsed = Number(meta.order);
    if (Number.isFinite(parsed)) {
      order = parsed;
    }
  }

  return {
    slug,
    title: meta.title || formatSlugTitle(slug),
    price: meta.price || null,
    status,
    cover: meta.cover || null,
    photoOrder: Array.isArray(meta.photos) && meta.photos.length > 0 ? meta.photos : null,
    order,
    link: safeHttpUrl(meta.link),
    description: body.trim(),
  };
}

function sortNatural(values) {
  return [...values].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
  );
}

export function selectCoverPhoto(filenames, explicitCover = null, preferredOrder = null) {
  if (!Array.isArray(filenames) || filenames.length === 0) {
    return null;
  }
  if (explicitCover && filenames.includes(explicitCover)) {
    return explicitCover;
  }
  if (Array.isArray(preferredOrder) && preferredOrder.length > 0) {
    const firstPreferred = preferredOrder.find((name) => filenames.includes(name));
    if (firstPreferred) {
      return firstPreferred;
    }
  }
  const naturalSorted = sortNatural(filenames);
  const nonDetail = naturalSorted.find((name) => !/^detail/i.test(path.basename(name)));
  return nonDetail || naturalSorted[0];
}

export function orderPhotos(filenames, coverFilename, preferredOrder = null) {
  const naturalSorted = sortNatural(filenames);
  let ordered = naturalSorted;
  if (Array.isArray(preferredOrder) && preferredOrder.length > 0) {
    const available = new Set(naturalSorted);
    const seen = new Set();
    const explicit = [];
    for (const name of preferredOrder) {
      if (available.has(name) && !seen.has(name)) {
        seen.add(name);
        explicit.push(name);
      }
    }
    ordered = [...explicit, ...naturalSorted.filter((name) => !seen.has(name))];
  }
  if (!coverFilename || !ordered.includes(coverFilename) || ordered[0] === coverFilename) {
    return ordered;
  }
  return [coverFilename, ...ordered.filter((name) => name !== coverFilename)];
}

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderCardBadges(item) {
  const parts = [];
  if (item.price) {
    parts.push(`<span class="badge badge-price">${escapeHtml(item.price)}</span>`);
  }
  if (item.status && item.status !== "available") {
    const label = item.status.charAt(0).toUpperCase() + item.status.slice(1);
    parts.push(`<span class="badge badge-${escapeHtml(item.status)}">${escapeHtml(label)}</span>`);
  }
  return parts.length ? `<div class="card-badges">${parts.join("")}</div>` : "";
}

export function sanitizePublicSite(site) {
  const contactMode =
    site && site.contact && site.contact.mode === "email-contact" && site.contact.email
      ? "email-contact"
      : "no-public-contact";
  const contact =
    contactMode === "email-contact"
      ? { mode: "email-contact", email: String(site.contact.email).trim() }
      : { mode: "no-public-contact" };

  const spreadsheetUrl = safeHttpUrl(site && site.spreadsheet && site.spreadsheet.url);
  const spreadsheet = spreadsheetUrl
    ? {
        label: (site.spreadsheet && site.spreadsheet.label) || "More items on Facebook Marketplace",
        linkText: (site.spreadsheet && site.spreadsheet.linkText) || "Open Google Sheet",
        url: spreadsheetUrl,
      }
    : null;

  return {
    title: (site && site.title) || "Items for sale",
    intro: (site && site.intro) || "",
    pickupNote: (site && site.pickupNote) || "",
    contact,
    spreadsheet,
  };
}

function renderCard(item, index, contact) {
  const cover = item.photos[0];
  const loadingAttr = index < 3 ? "eager" : "lazy";
  const photoCountLabel = item.photos.length === 1 ? "1 photo" : `${item.photos.length} photos`;
  const primaryActionLabel = item.photos.length > 0 ? "View photos" : "View details";
  const emailAction =
    contact && contact.mode === "email-contact" && contact.email
      ? `<a class="btn btn-secondary" href="mailto:${escapeHtml(contact.email)}?subject=${encodeURIComponent(
          `Interested in: ${item.title}`
        )}">Email</a>`
      : "";

  const photoMarkup = cover
    ? `<button type="button" class="card-photo-btn" data-open-item="${escapeHtml(item.slug)}" aria-label="View ${escapeHtml(item.title)} (${photoCountLabel})">
        <picture class="card-photo">
          <source type="image/webp" srcset="${escapeHtml(cover.thumbWebp)}">
          <img src="${escapeHtml(cover.thumbJpeg)}" alt="${escapeHtml(item.title)}" width="${cover.thumbWidth}" height="${cover.thumbHeight}" loading="${loadingAttr}" decoding="async">
        </picture>
        <span class="photo-count" aria-hidden="true">${item.photos.length}</span>
      </button>`
    : "";

  return `<article class="item-card" id="card-${escapeHtml(item.slug)}" data-slug="${escapeHtml(item.slug)}" data-status="${escapeHtml(item.status)}">
      ${photoMarkup}
      <div class="card-body">
        <div class="card-header">
          <h2 class="card-title">
            <button type="button" class="card-title-btn" data-open-item="${escapeHtml(item.slug)}">${escapeHtml(item.title)}</button>
          </h2>
          ${renderCardBadges(item)}
        </div>
        <p class="card-description">${escapeHtml(item.description)}</p>
        <div class="card-actions">
          <button type="button" class="btn btn-primary" data-open-item="${escapeHtml(item.slug)}">${primaryActionLabel}</button>
          <button type="button" class="btn btn-secondary" data-copy-slug="${escapeHtml(item.slug)}">Copy link</button>
          ${emailAction}
        </div>
      </div>
    </article>`;
}

export function renderHtml(template, { site, items }) {
  const publicSite = sanitizePublicSite(site);
  const pickupNote = publicSite.pickupNote
    ? `<p class="pickup-note">${escapeHtml(publicSite.pickupNote)}</p>`
    : "";

  const cardsHtml = items.map((item, idx) => renderCard(item, idx, publicSite.contact)).join("\n      ");

  const spreadsheetSection =
    publicSite.spreadsheet && publicSite.spreadsheet.url
      ? `<section class="sheet-banner" aria-label="Additional items spreadsheet">
      <p class="sheet-banner-text">${escapeHtml(publicSite.spreadsheet.label)}</p>
      <a class="btn btn-primary" href="${escapeHtml(publicSite.spreadsheet.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(publicSite.spreadsheet.linkText)}</a>
    </section>`
      : "";

  const catalogPayload = JSON.stringify({ site: publicSite, items }).replace(/</g, "\\u003c");
  const replacements = {
    "{{TITLE}}": escapeHtml(publicSite.title),
    "{{META_DESCRIPTION}}": escapeHtml(publicSite.intro || publicSite.title),
    "{{INTRO}}": escapeHtml(publicSite.intro),
    "{{PICKUP_NOTE}}": pickupNote,
    "{{CARDS}}": cardsHtml,
    "{{SPREADSHEET_SECTION}}": spreadsheetSection,
    "{{CATALOG_JSON}}": catalogPayload,
  };

  return template.replace(
    /\{\{(TITLE|META_DESCRIPTION|INTRO|PICKUP_NOTE|CARDS|SPREADSHEET_SECTION|CATALOG_JSON)\}\}/g,
    (token) => replacements[token]
  );
}

async function processPhoto(inputPath, outDir, slug, index) {
  const baseName = `photo-${String(index + 1).padStart(2, "0")}`;

  // sharp().rotate() auto-orients using EXIF orientation and strips all metadata
  // (EXIF/GPS/XMP) and trailing Pixel Motion Photo MP4 payloads on re-encode.
  const thumbPipeline = sharp(inputPath)
    .rotate()
    .resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true });

  const thumbWebpName = `${baseName}-800.webp`;
  const thumbJpegName = `${baseName}-800.jpg`;
  const thumbWebpInfo = await thumbPipeline.clone().webp({ quality: 74 }).toFile(path.join(outDir, thumbWebpName));
  await thumbPipeline.clone().jpeg({ quality: 78, mozjpeg: true }).toFile(path.join(outDir, thumbJpegName));

  const fullPipeline = sharp(inputPath)
    .rotate()
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });

  const fullWebpName = `${baseName}-1600.webp`;
  const fullJpegName = `${baseName}-1600.jpg`;
  const fullWebpInfo = await fullPipeline.clone().webp({ quality: 76 }).toFile(path.join(outDir, fullWebpName));
  await fullPipeline.clone().jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(outDir, fullJpegName));

  const encodedSlug = encodeURIComponent(slug);
  return {
    sourceFile: path.basename(inputPath),
    thumbWebp: `./images/${encodedSlug}/${thumbWebpName}`,
    thumbJpeg: `./images/${encodedSlug}/${thumbJpegName}`,
    thumbWidth: thumbWebpInfo.width,
    thumbHeight: thumbWebpInfo.height,
    fullWebp: `./images/${encodedSlug}/${fullWebpName}`,
    fullJpeg: `./images/${encodedSlug}/${fullJpegName}`,
    fullWidth: fullWebpInfo.width,
    fullHeight: fullWebpInfo.height,
  };
}

export async function buildSite({
  rootDir = ROOT_DIR,
  itemsDir = path.join(rootDir, "items"),
  srcDir = path.join(rootDir, "src"),
  distDir = path.join(rootDir, "dist"),
  siteConfigPath = path.join(rootDir, "site.json"),
} = {}) {
  const site = JSON.parse(await fs.readFile(siteConfigPath, "utf8"));
  const template = await fs.readFile(path.join(srcDir, "template.html"), "utf8");

  await fs.rm(distDir, { recursive: true, force: true });
  await fs.mkdir(path.join(distDir, "images"), { recursive: true });
  await fs.mkdir(path.join(distDir, "data"), { recursive: true });

  const entries = await fs.readdir(itemsDir, { withFileTypes: true });
  const itemDirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  const items = [];
  for (const slug of itemDirs) {
    const dirPath = path.join(itemsDir, slug);
    const files = await fs.readdir(dirPath);

    const descPath = path.join(dirPath, "description.md");
    let rawDescription = "";
    try {
      rawDescription = await fs.readFile(descPath, "utf8");
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }

    const { photoOrder, ...itemMeta } = parseDescription(rawDescription, slug);
    const imageFiles = files.filter((file) =>
      IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase())
    );
    const coverFile = selectCoverPhoto(imageFiles, itemMeta.cover, photoOrder);
    const orderedFiles = orderPhotos(imageFiles, coverFile, photoOrder);

    const itemImageOutDir = path.join(distDir, "images", slug);
    await fs.mkdir(itemImageOutDir, { recursive: true });

    const photos = [];
    for (let i = 0; i < orderedFiles.length; i += 1) {
      const photo = await processPhoto(path.join(dirPath, orderedFiles[i]), itemImageOutDir, slug, i);
      photos.push(photo);
    }

    items.push({
      ...itemMeta,
      photos,
    });
  }

  items.sort((a, b) => {
    const aHasOrder = a.order !== null;
    const bHasOrder = b.order !== null;
    if (aHasOrder && bHasOrder && a.order !== b.order) return a.order - b.order;
    if (aHasOrder !== bHasOrder) return aHasOrder ? -1 : 1;
    return a.slug.localeCompare(b.slug, undefined, { numeric: true, sensitivity: "base" });
  });

  const publicSite = sanitizePublicSite(site);
  const html = renderHtml(template, { site: publicSite, items });

  await Promise.all([
    fs.writeFile(path.join(distDir, "index.html"), html, "utf8"),
    fs.copyFile(path.join(srcDir, "styles.css"), path.join(distDir, "styles.css")),
    fs.copyFile(path.join(srcDir, "app.js"), path.join(distDir, "app.js")),
    fs.writeFile(path.join(distDir, "data", "catalog.json"), JSON.stringify({ site: publicSite, items }, null, 2), "utf8"),
    fs.writeFile(path.join(distDir, ".nojekyll"), "", "utf8"),
  ]);

  return { site: publicSite, items, distDir };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const result = await buildSite();
  const totalPhotos = result.items.reduce((sum, item) => sum + item.photos.length, 0);
  console.log(`Built ${result.items.length} items and ${totalPhotos} photos into ${result.distDir}`);
}
