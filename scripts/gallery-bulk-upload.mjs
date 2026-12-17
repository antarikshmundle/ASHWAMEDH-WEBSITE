#!/usr/bin/env node
/**
 * One-off bulk upload of a local photo folder to the production gallery.
 *
 *   node scripts/gallery-bulk-upload.mjs <folder> [options]            dry run (default)
 *   node scripts/gallery-bulk-upload.mjs <folder> [options] --upload   upload to production
 *
 * Options
 *   --caption "<text>"        caption for every image (default "ASHWAMEDH 2026")
 *   --status draft|published  gallery status (default draft: publish later in /admin/gallery)
 *   --source-ref "<text>"     source reference (default "Owner-provided photo folder")
 *   --source-date YYYY-MM-DD  date the photos were received (default today, IST)
 *   --max-side <px>           longest side after resizing (default 1600)
 *   --quality <1-100>         WebP quality (default 80)
 *
 * What it does
 *   1. Reads the JPEG / PNG / WebP / TIFF / AVIF / GIF (first frame) files in <folder> (not subfolders),
 *      applies EXIF rotation, resizes so the longest side is at most --max-side (never enlarges)
 *      and encodes WebP. Metadata (EXIF, GPS, camera data) is dropped.
 *   2. Checks each result against the site's upload rules (WebP bytes, at most 5 MB, at most 4096 px
 *      per side and 16 MP) and writes it to a work folder as <uuid>.webp with a manifest.
 *   3. --upload only: copies each file to Storage ashwamedh-images/gallery/<uuid>.webp with the
 *      Supabase CLI (it authenticates itself; this script never reads an API key), then inserts
 *      every cms_files + gallery_items row in ONE transaction (all or nothing), appended after the
 *      current last gallery item. No cache purge is needed: the public site has no persistent cache.
 *
 * If an upload fails, nothing is written to the database; files already copied are unreferenced
 * and /admin's media cleanup removes them after its 24-hour grace.
 */
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";

const BUCKET = "ashwamedh-images";
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_SIDE_LIMIT = 4096;
const MAX_PIXELS = 16_000_000;
const INPUT_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".tif",
  ".tiff",
  ".avif",
  ".gif",
]);
const CLI = ["supabase@3.5.0"];

function parseArgs(argv) {
  const opts = {
    folder: null,
    caption: "ASHWAMEDH 2026",
    status: "draft",
    sourceRef: "Owner-provided photo folder",
    sourceDate: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10),
    maxSide: 1600,
    quality: 80,
    upload: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--upload") opts.upload = true;
    else if (a === "--caption") opts.caption = next().trim();
    else if (a === "--status") opts.status = next();
    else if (a === "--source-ref") opts.sourceRef = next().trim();
    else if (a === "--source-date") opts.sourceDate = next();
    else if (a === "--max-side") opts.maxSide = Number(next());
    else if (a === "--quality") opts.quality = Number(next());
    else if (a.startsWith("--")) fail(`Unknown option ${a}`);
    else if (!opts.folder) opts.folder = a;
    else fail(`Unexpected argument ${a}`);
  }
  if (!opts.folder) fail("Usage: node scripts/gallery-bulk-upload.mjs <folder> [--upload] …");
  if (!opts.caption || opts.caption.length > 200) fail("--caption must be 1–200 characters");
  if (!["draft", "published"].includes(opts.status)) fail("--status must be draft or published");
  if (!opts.sourceRef || opts.sourceRef.length > 200) fail("--source-ref must be 1–200 characters");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.sourceDate)) fail("--source-date must be YYYY-MM-DD");
  if (!(opts.maxSide >= 320 && opts.maxSide <= MAX_SIDE_LIMIT)) fail("--max-side must be 320–4096");
  if (!(opts.quality >= 1 && opts.quality <= 100)) fail("--quality must be 1–100");
  return opts;
}

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

/** The DB allows 1–200 characters without slashes, backslashes or control characters. */
function safeOriginalName(name) {
  const cleaned = name.replace(/[/\\\p{Cc}]/gu, "_").trim();
  return (cleaned || "image").slice(0, 200);
}

const sql = (value) => (value === null ? "null" : `'${String(value).replace(/'/g, "''")}'`);
const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;

function runCli(args, cwd = process.cwd()) {
  const result = spawnSync("npx", [...CLI, ...args], {
    cwd,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  return { ok: result.status === 0, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

async function optimize(opts, workDir) {
  const folder = resolve(opts.folder);
  if (!statSync(folder).isDirectory()) fail(`${folder} is not a folder`);
  const names = readdirSync(folder)
    .filter((n) => INPUT_EXTENSIONS.has(extname(n).toLowerCase()))
    .filter((n) => statSync(join(folder, n)).isFile())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  const skipped = readdirSync(folder).filter(
    (n) => !INPUT_EXTENSIONS.has(extname(n).toLowerCase()) && statSync(join(folder, n)).isFile(),
  );

  const items = [];
  const errors = [];
  for (const name of names) {
    const source = join(folder, name);
    try {
      const inputBytes = statSync(source).size;
      const { data, info } = await sharp(source, { failOn: "error" })
        .rotate()
        .resize({
          width: opts.maxSide,
          height: opts.maxSide,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: opts.quality, effort: 5 })
        .toBuffer({ resolveWithObject: true });
      const isWebp =
        data.subarray(0, 4).toString("ascii") === "RIFF" &&
        data.subarray(8, 12).toString("ascii") === "WEBP";
      if (!isWebp) throw new Error("encoder did not produce WebP");
      if (data.length > MAX_BYTES) throw new Error(`still ${kb(data.length)} (> 5 MB)`);
      if (info.width > MAX_SIDE_LIMIT || info.height > MAX_SIDE_LIMIT)
        throw new Error("too large after resizing");
      if (info.width * info.height > MAX_PIXELS) throw new Error("over 16 MP after resizing");
      const id = randomUUID();
      const file = join(workDir, `${id}.webp`);
      writeFileSync(file, data);
      items.push({
        id,
        file,
        storagePath: `gallery/${id}.webp`,
        originalName: safeOriginalName(name),
        inputBytes,
        bytes: data.length,
        width: info.width,
        height: info.height,
      });
    } catch (error) {
      errors.push({ name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { folder, items, errors, skipped };
}

function buildInsertSql(opts, items) {
  const rows = items
    .map(
      (it, i) =>
        `  (${sql(it.storagePath)}, ${sql(it.originalName)}, ${it.bytes}, ${it.width}, ${it.height}, ${i})`,
    )
    .join(",\n");
  return `begin;
with incoming (path, original_name, size_bytes, width, height, ord) as (values
${rows}
), base as (
  select coalesce(max(sort_order) + 1, 0) as start from public.gallery_items
), files as (
  insert into public.cms_files (bucket, path, original_name, mime_type, size_bytes, category, alt_text, width, height)
  select ${sql(BUCKET)}, path, original_name, 'image/webp', size_bytes, 'gallery-image', null, width, height
    from incoming
  returning id, path
)
insert into public.gallery_items (file_id, caption, sort_order, status, source_kind, source_reference, source_date)
select f.id, ${sql(opts.caption)}, base.start + i.ord, ${sql(opts.status)}, 'owner-confirmed',
       ${sql(opts.sourceRef)}, date ${sql(opts.sourceDate)}
  from files f join incoming i on i.path = f.path cross join base;
commit;
`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const workDir = join(tmpdir(), `ashwamedh-gallery-${stamp}`);
  mkdirSync(workDir, { recursive: true });

  const { folder, items, errors, skipped } = await optimize(opts, workDir);
  const before = items.reduce((s, it) => s + it.inputBytes, 0);
  const after = items.reduce((s, it) => s + it.bytes, 0);

  console.log(`Folder:   ${folder}`);
  console.log(`Work dir: ${workDir}`);
  console.log(
    `Caption "${opts.caption}" · status ${opts.status} · source owner-confirmed / "${opts.sourceRef}" / ${opts.sourceDate}`,
  );
  console.log("");
  for (const it of items)
    console.log(
      `  ok   ${it.originalName}  ${kb(it.inputBytes)} -> ${kb(it.bytes)}  ${it.width}x${it.height}`,
    );
  for (const e of errors) console.log(`  FAIL ${e.name}: ${e.reason}`);
  for (const n of skipped) console.log(`  skip ${n} (not an image type this script reads)`);
  console.log("");
  console.log(
    `${items.length} ready, ${errors.length} failed, ${skipped.length} skipped · ${kb(before)} -> ${kb(after)}`,
  );

  writeFileSync(
    join(workDir, "manifest.json"),
    JSON.stringify({ opts: { ...opts, upload: undefined }, items, errors, skipped }, null, 1),
  );
  const insertSql = buildInsertSql(opts, items);
  writeFileSync(join(workDir, "insert.sql"), insertSql);

  if (!opts.upload) {
    console.log("\nDry run: nothing was uploaded. Re-run with --upload to publish to production.");
    return;
  }
  if (errors.length) fail("Some images failed to convert; fix or remove them first.");
  if (!items.length) fail("No images to upload.");

  const ref = readFileSync(resolve("supabase/.temp/project-ref"), "utf8").trim();
  if (!/^[a-z0-9]{20}$/.test(ref)) fail("supabase/.temp/project-ref is missing or invalid");

  console.log(`\nUploading ${items.length} files to ${BUCKET}/gallery/ …`);
  for (const [i, it] of items.entries()) {
    const { ok, out } = runCli(
      [
        "storage",
        "cp",
        // A bare file name: the CLI does not read Windows drive paths (C:\…) as local files.
        basename(it.file),
        `ss:///${BUCKET}/${it.storagePath}`,
        `--remote=${ref}`,
        "--experimental",
        "--content-type",
        "image/webp",
        "--cache-control",
        "max-age=86400",
        "--yes",
      ],
      workDir,
    );
    if (!ok) {
      console.error(out.trim());
      fail(
        `Upload ${i + 1}/${items.length} (${it.originalName}) failed. Nothing was written to the database; ` +
          `${i} uploaded file(s) are unreferenced and the /admin media cleanup removes them after 24 h.`,
      );
    }
    console.log(`  ${i + 1}/${items.length} ${it.storagePath}`);
  }

  console.log("\nInserting gallery rows (one transaction) …");
  const { ok, out } = runCli([
    "db",
    "query",
    `--remote=${ref}`,
    "--yes",
    "--output-format",
    "json",
    "--file",
    join(workDir, "insert.sql"),
  ]);
  if (!ok) {
    console.error(out.trim());
    fail("The database insert failed and was rolled back; the uploaded files are unreferenced.");
  }
  console.log(`Done: ${items.length} gallery items added as ${opts.status}.`);
  console.log(`Converted files and manifest: ${workDir} (${basename(workDir)})`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
