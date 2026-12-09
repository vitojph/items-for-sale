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

// Intent (ITFS-4): existing one-line description.md files work unchanged without frontmatter.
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

// Intent (ITFS-4): optional YAML frontmatter supports title, price, status, cover, order, and link.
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

// Intent (ITFS-4): default cover selection skips detail* close-up filenames so full room photos lead.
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

// Intent (ITFS-4): sold items render a muted Sold badge with no top category bar, and missing prices omit the price pill.
test("renderHtml renders Sold badge when status is sold and omits price pill when price is missing", async () => {
  const template = await fs.readFile(path.join(ROOT_DIR, "src", "template.html"), "utf8");
  const site = JSON.parse(await fs.readFile(path.join(ROOT_DIR, "site.json"), "utf8"));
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
        description: "Electric standing desk",
        photos: [
          {
            sourceFile: "desk.jpg",
            thumbWebp: "./images/desk/photo-01-800.webp",
            thumbJpeg: "./images/desk/photo-01-800.jpg",
            thumbWidth: 800,
            thumbHeight: 600,
            fullWebp: "./images/desk/photo-01-1600.webp",
            fullJpeg: "./images/desk/photo-01-1600.jpg",
            fullWidth: 1600,
            fullHeight: 1200,
          },
        ],
      },
    ],
  });

  assert.match(html, /data-status="sold"/);
  assert.match(html, /class="badge badge-sold">Sold</);
  assert.doesNotMatch(html, /badge-price/);
  assert.doesNotMatch(html, /mailto:/);
});

// Intent (ITFS-4 criteria 1 & 2): build emits 3 items and 11 photos into dist/, strips EXIF/GPS and Motion Photo MP4 trailers, keeps WebP under 3 MB, uses relative paths, and links to the Google Sheet.
test("buildSite builds all 3 repository items, strips EXIF/GPS and Motion Photo MP4, and emits relative links", async () => {
  const tempDist = await fs.mkdtemp(path.join(os.tmpdir(), "itfs-dist-"));
  try {
    const { items } = await buildSite({ rootDir: ROOT_DIR, distDir: tempDist });

    assert.equal(items.length, 3);
    assert.deepEqual(
      items.map((item) => item.slug),
      ["full-bed", "queen-bed", "sofa"]
    );
    assert.deepEqual(
      items.map((item) => item.photos.length),
      [2, 4, 5]
    );

    const sofa = items.find((item) => item.slug === "sofa");
    assert.ok(sofa);
    assert.ok(
      !/^detail/i.test(sofa.photos[0].sourceFile),
      `Expected sofa cover to skip detail* close-ups, got ${sofa.photos[0].sourceFile}`
    );

    const imageFiles = await collectFiles(path.join(tempDist, "images"));
    // 11 source photos * 4 variants (800/1600 x WebP/JPEG) = 44 files
    assert.equal(imageFiles.length, 44);

    let totalWebpBytes = 0;
    for (const filePath of imageFiles) {
      const buf = await fs.readFile(filePath);
      const meta = await sharp(buf).metadata();

      assert.equal(meta.exif, undefined, `Expected 0 EXIF metadata in ${path.basename(filePath)}`);
      assert.ok(
        meta.orientation === undefined || meta.orientation === 1,
        `Expected upright orientation in ${path.basename(filePath)}, got ${meta.orientation}`
      );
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

    const html = await fs.readFile(path.join(tempDist, "index.html"), "utf8");
    assert.ok(html.includes("./styles.css"), "Expected relative stylesheet URL");
    assert.ok(html.includes("./app.js"), "Expected relative script URL");
    assert.ok(html.includes(EXPECTED_SHEET_URL), "Expected Google Sheet link in dist/index.html");
    assert.doesNotMatch(html, /href="\/styles\.css"|src="\/app\.js"|src="\/images\//);
    assert.doesNotMatch(html, /export\?format=csv/);
    assert.doesNotMatch(html, /mailto:/);

    const catalogJson = JSON.parse(
      await fs.readFile(path.join(tempDist, "data", "catalog.json"), "utf8")
    );
    assert.equal(catalogJson.items.length, 3);
    for (const item of catalogJson.items) {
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
