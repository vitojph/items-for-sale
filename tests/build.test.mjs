import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  buildSite,
  formatSlugTitle,
  orderPhotos,
  parseDescription,
  renderHtml,
  sanitizePublicSite,
  selectCoverPhoto,
} from "../scripts/build.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1tkMzD-MtxNheBQp0qjcR2JZqo4TYr5Ru2xX1CI90DkM/edit?gid=0#gid=0";

async function collectFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectFiles(fullPath)));
    } else {
      out.push(fullPath);
    }
  }
  return out;
}

test("parseDescription handles plain one-line description.md without frontmatter", () => {
  const parsed = parseDescription(
    "IKEA bed frame (KLEPPSTAD) + spring mattress (HAUGESUND), Full/Double\n",
    "full-bed"
  );
  assert.equal(parsed.slug, "full-bed");
  assert.equal(parsed.title, "Full bed");
  assert.equal(parsed.price, null);
  assert.equal(parsed.status, "available");
  assert.equal(parsed.cover, null);
  assert.equal(parsed.order, null);
  assert.equal(parsed.link, null);
  assert.equal(
    parsed.description,
    "IKEA bed frame (KLEPPSTAD) + spring mattress (HAUGESUND), Full/Double"
  );
  assert.equal(formatSlugTitle("queen-bed"), "Queen bed");
});

test("parseDescription parses optional YAML frontmatter fields", () => {
  const raw = [
    "---",
    'title: "KIVIK Sofa"',
    "price: $350",
    "status: sold",
    "cover: PXL_20261207_151005465.MP.jpg",
    "order: 2",
    "link: https://example.com/sofa",
    "---",
    "Gray-turquoise chaise sofa in great condition.",
  ].join("\n");

  const parsed = parseDescription(raw, "sofa");
  assert.equal(parsed.title, "KIVIK Sofa");
  assert.equal(parsed.price, "$350");
  assert.equal(parsed.status, "sold");
  assert.equal(parsed.cover, "PXL_20261207_151005465.MP.jpg");
  assert.equal(parsed.order, 2);
  assert.equal(parsed.link, "https://example.com/sofa");
  assert.equal(parsed.description, "Gray-turquoise chaise sofa in great condition.");
});

test("selectCoverPhoto skips detail* close-ups unless explicitly overridden", () => {
  const sofaFiles = [
    "detail1.png",
    "detail2.png",
    "PXL_20261207_151005465.MP.jpg",
    "PXL_20261207_151405653.MP.jpg",
    "PXL_20261209_185635806.PORTRAIT.jpg",
  ];
  assert.equal(selectCoverPhoto(sofaFiles), "PXL_20261207_151005465.MP.jpg");
  assert.equal(selectCoverPhoto(sofaFiles, "detail2.png"), "detail2.png");
  assert.equal(selectCoverPhoto(["detail1.png", "detail2.png"]), "detail1.png");

  const ordered = orderPhotos(sofaFiles, "PXL_20261207_151005465.MP.jpg");
  assert.equal(ordered[0], "PXL_20261207_151005465.MP.jpg");
  assert.equal(ordered.length, 5);
});

test("parseDescription and orderPhotos apply explicit YAML photos order and append unlisted files", () => {
  // Intent: explicit gallery/lightbox photo ordering requested for queen-bed and sofa.
  const blockYaml = [
    "---",
    "photos:",
    "  - overall.jpg",
    "  - missing.jpg",
    "  - closeup.jpg",
    "---",
    "Queen bed",
  ].join("\n");
  const parsedBlock = parseDescription(blockYaml, "queen-bed");
  assert.deepEqual(parsedBlock.photoOrder, ["overall.jpg", "missing.jpg", "closeup.jpg"]);

  const inlineYaml = [
    "---",
    'photos: ["first.jpg", "second.jpg", "first.jpg"]',
    "---",
    "Sofa",
  ].join("\n");
  const parsedInline = parseDescription(inlineYaml, "sofa");
  assert.deepEqual(parsedInline.photoOrder, ["first.jpg", "second.jpg"]);

  const files = ["closeup.jpg", "extra.jpg", "overall.jpg"];
  const cover = selectCoverPhoto(files, parsedBlock.cover, parsedBlock.photoOrder);
  assert.equal(cover, "overall.jpg");
  assert.deepEqual(orderPhotos(files, cover, parsedBlock.photoOrder), [
    "overall.jpg",
    "closeup.jpg",
    "extra.jpg",
  ]);
  assert.deepEqual(orderPhotos(files, "closeup.jpg", parsedBlock.photoOrder), [
    "closeup.jpg",
    "overall.jpg",
    "extra.jpg",
  ]);
});

test("renderHtml renders Sold badge, preserves dollar patterns and literal tokens, and sanitizes public site config", async () => {
  const template = await fs.readFile(path.join(ROOT_DIR, "src", "template.html"), "utf8");
  const site = {
    title: "Items for sale",
    intro: "Moving sale",
    pickupNote: "",
    contact: { mode: "no-public-contact", email: "private@example.com" },
    spreadsheet: {
      label: "More items",
      linkText: "Open Sheet",
      url: "javascript:alert(1)",
    },
  };

  const sanitized = sanitizePublicSite(site);
  assert.deepEqual(sanitized.contact, { mode: "no-public-contact" });
  assert.equal(sanitized.spreadsheet, null);

  const html = renderHtml(template, {
    site,
    items: [
      {
        slug: "desk",
        title: "Standing desk",
        price: null,
        status: "sold",
        cover: null,
        order: 1,
        link: null,
        description: "Price was $$100, $& $' $` and literal {{TITLE}} token",
        photos: [],
      },
    ],
  });

  assert.match(html, /data-status="sold"/);
  assert.match(html, /class="badge badge-sold">Sold</);
  assert.doesNotMatch(html, /badge-price/);
  assert.doesNotMatch(html, /mailto:/);
  assert.doesNotMatch(html, /private@example\.com/);
  assert.doesNotMatch(html, /javascript:alert/);
  assert.ok(html.includes("View details"));
  assert.doesNotMatch(html, /View photos/);
  assert.ok(html.includes("Price was $$100, $&amp; $&#39; $` and literal {{TITLE}} token"));

  const jsonMatch = html.match(/<script id="catalog-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(jsonMatch);
  const embedded = JSON.parse(jsonMatch[1]);
  assert.equal(embedded.items[0].description, "Price was $$100, $& $' $` and literal {{TITLE}} token");
  assert.deepEqual(embedded.site.contact, { mode: "no-public-contact" });
  assert.equal(embedded.site.spreadsheet, null);
});

test("buildSite auto-orients EXIF-rotated photos into upright dimensions and URL-encodes slugs", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "itfs-orient-"));
  try {
    const itemsDir = path.join(tempRoot, "items");
    const slugDir = path.join(itemsDir, "my desk");
    const distDir = path.join(tempRoot, "dist");
    await fs.mkdir(slugDir, { recursive: true });
    await fs.writeFile(path.join(slugDir, "description.md"), "Sideways desk photo\n", "utf8");

    // Raw 1200x600 JPEG tagged with EXIF orientation 6 (90 deg CW); upright pixels must be 600x1200.
    await sharp({
      create: { width: 1200, height: 600, channels: 3, background: { r: 80, g: 120, b: 160 } },
    })
      .jpeg({ quality: 85 })
      .withMetadata({ orientation: 6 })
      .toFile(path.join(slugDir, "rotated.jpg"));

    const { items } = await buildSite({
      rootDir: ROOT_DIR,
      itemsDir,
      distDir,
    });

    assert.equal(items.length, 1);
    const photo = items[0].photos[0];
    assert.equal(photo.thumbWebp, "./images/my%20desk/photo-01-800.webp");
    assert.equal(photo.fullWebp, "./images/my%20desk/photo-01-1600.webp");
    assert.equal(photo.thumbWidth, 400);
    assert.equal(photo.thumbHeight, 800);
    assert.equal(photo.fullWidth, 600);
    assert.equal(photo.fullHeight, 1200);

    const outMeta = await sharp(path.join(distDir, "images", "my desk", "photo-01-1600.webp")).metadata();
    assert.equal(outMeta.width, 600);
    assert.equal(outMeta.height, 1200);
    assert.equal(outMeta.exif, undefined);
    assert.equal(outMeta.xmp, undefined);
    assert.equal(outMeta.iptc, undefined);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("buildSite includes the desk and gaming chair alongside existing listings, strips image metadata, and emits relative links", async () => {
  const tempDist = await fs.mkdtemp(path.join(os.tmpdir(), "itfs-dist-"));
  try {
    const { items } = await buildSite({ rootDir: ROOT_DIR, distDir: tempDist });

    const expectedListings = [
      ["desk", 4],
      ["full-bed", 2],
      ["queen-bed", 3],
      ["sofa", 5],
      ["standing-desk", 5],
    ];
    assert.deepEqual(
      items.map(({ slug, photos }) => [slug, photos.length]),
      expectedListings
    );

    // Intent: include the TROTTEN desk and HUVUDSPELARE gaming chair listing with its four photos in natural order.
    const desk = items.find((item) => item.slug === "desk");
    assert.ok(desk);
    assert.equal(desk.title, "Desk");
    assert.equal(desk.status, "available");
    assert.equal(
      desk.description,
      "Ikea TROTTEN desk, 47x27 in, beige/white + HUVUDSPELARE gaming chair, black"
    );
    assert.deepEqual(
      desk.photos.map((photo) => photo.sourceFile),
      [
        "PXL_20261211_185902412.MP.jpg",
        "PXL_20261211_185919365.PORTRAIT.jpg",
        "PXL_20261211_185952849.MP.jpg",
        "PXL_20261211_190004642.MP.jpg",
      ]
    );

    // Intent: queen-bed overall view first, duplicate pic #2 removed, frame closeup at the end.
    const queenBed = items.find((item) => item.slug === "queen-bed");
    assert.ok(queenBed);
    assert.deepEqual(
      queenBed.photos.map((photo) => photo.sourceFile),
      [
        "PXL_20261209_141554503.MP.jpg",
        "PXL_20261209_141645060.MP.jpg",
        "PXL_20261209_141554501.MP.jpg",
      ]
    );

    // Intent: sofa moves pic #5 to the beginning while keeping remaining photos in order.
    const sofa = items.find((item) => item.slug === "sofa");
    assert.ok(sofa);
    assert.deepEqual(
      sofa.photos.map((photo) => photo.sourceFile),
      [
        "PXL_20261209_185635806.PORTRAIT.jpg",
        "PXL_20261207_151005465.MP.jpg",
        "detail1.png",
        "detail2.png",
        "PXL_20261207_151405653.MP.jpg",
      ]
    );

    const imageFiles = await collectFiles(path.join(tempDist, "images"));
    const expectedPhotos = expectedListings.reduce((total, [, count]) => total + count, 0);
    assert.equal(imageFiles.length, expectedPhotos * 4);

    let totalWebpBytes = 0;
    for (const filePath of imageFiles) {
      const buf = await fs.readFile(filePath);
      const meta = await sharp(buf).metadata();

      assert.equal(meta.exif, undefined, `Expected 0 EXIF metadata in ${path.basename(filePath)}`);
      assert.equal(meta.xmp, undefined, `Expected 0 XMP metadata in ${path.basename(filePath)}`);
      assert.equal(meta.iptc, undefined, `Expected 0 IPTC metadata in ${path.basename(filePath)}`);
      assert.equal(
        buf.indexOf(Buffer.from("ftypmp42")),
        -1,
        `Expected no Motion Photo MP4 trailer in ${path.basename(filePath)}`
      );
      assert.equal(
        buf.indexOf(Buffer.from("ftypisom")),
        -1,
        `Expected no ISO BMFF MP4 trailer in ${path.basename(filePath)}`
      );

      if (filePath.endsWith(".webp")) {
        totalWebpBytes += buf.length;
      }
    }

    assert.ok(
      totalWebpBytes < 3 * 1024 * 1024,
      `Expected combined WebP size under 3 MB, got ${(totalWebpBytes / (1024 * 1024)).toFixed(2)} MB`
    );

    // Intent: keep both intro sentences in one paragraph with no line breaks and show Victor's phone contact below it without enabling site-wide contact.
    const expectedIntro =
      "We're moving and we're giving away some of our stuff. Items will be available end of December in the Monroe Center area (Hoboken, NJ).",
      ";
    const expectedContactNote = "Reach out to Victor (650-239-6772).";
    const html = await fs.readFile(path.join(tempDist, "index.html"), "utf8");
    assert.ok(html.includes("./styles.css"), "Expected relative stylesheet URL");
    assert.ok(html.includes("./app.js"), "Expected relative script URL");
    assert.ok(html.includes(EXPECTED_SHEET_URL), "Expected Google Sheet link in dist/index.html");
    assert.ok(
      html.includes(
        '<p class="site-intro">We&#39;re moving and we&#39;re giving away some of our stuff. Items will be available end of December in the Monroe Center area (Hoboken, NJ).</p>'
      ),
      "Expected single-paragraph intro copy without line breaks in dist/index.html"
    );
    assert.ok(
      html.includes('<p class="pickup-note">Reach out to Victor (650-239-6772).</p>'),
      "Expected phone contact note below intro in dist/index.html"
    );
    assert.ok(
      html.indexOf('class="site-intro"') < html.indexOf('class="pickup-note"'),
      "Expected phone contact note to appear after intro paragraph"
    );
    assert.ok(html.includes('id="card-desk"'), "Expected Desk card in dist/index.html");
    assert.ok(
      html.includes("Ikea TROTTEN desk, 47x27 in, beige/white + HUVUDSPELARE gaming chair, black"),
      "Expected desk and gaming chair description in dist/index.html"
    );
    assert.doesNotMatch(html, /href="\/styles\.css"|src="\/app\.js"|src="\/images\//);
    assert.doesNotMatch(html, /export\?format=csv/);
    assert.doesNotMatch(html, /mailto:/);

    const catalogJson = JSON.parse(
      await fs.readFile(path.join(tempDist, "data", "catalog.json"), "utf8")
    );
    assert.equal(catalogJson.site.intro, expectedIntro);
    assert.equal(catalogJson.site.pickupNote, expectedContactNote);
    assert.deepEqual(catalogJson.site.contact, { mode: "no-public-contact" });
    assert.equal(catalogJson.items.length, expectedListings.length);
    for (const item of catalogJson.items) {
      assert.equal("photoOrder" in item, false);
      for (const photo of item.photos) {
        assert.ok(photo.thumbWebp.startsWith("./images/"));
        assert.ok(photo.thumbJpeg.startsWith("./images/"));
        assert.ok(photo.fullWebp.startsWith("./images/"));
        assert.ok(photo.fullJpeg.startsWith("./images/"));
      }
    }

    await fs.access(path.join(tempDist, ".nojekyll"));
  } finally {
    await fs.rm(tempDist, { recursive: true, force: true });
  }
});
