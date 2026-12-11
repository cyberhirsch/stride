// Importers for photos hosted elsewhere. Records keep only metadata and the
// image URLs; the files stay on Panoramax / Wikimedia Commons.

const UA = "Stride/0.1 (https://github.com/cyberhirsch/stride)";
const DIAG_35MM = 43.27;

function get(url) {
  const res = $http.send({ url, method: "GET", headers: { "User-Agent": UA, "Accept": "application/json" }, timeout: 60 });
  if (res.statusCode !== 200) throw new Error(`${res.statusCode} from ${url}`);
  return res.json;
}

function num(v) {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v).trim();
  if (s.includes("/")) {
    const [a, b] = s.split("/").map(Number);
    return b ? a / b : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Map a source license string to Stride's license values; null = not reusable. */
function mapLicense(s) {
  const l = String(s || "").toLowerCase().replace(/\s+/g, "-");
  if (!l) return null;
  if (l.includes("-nc") || l.includes("-nd")) return null;
  if (l.startsWith("cc-by-sa")) return "cc-by-sa";
  if (l.startsWith("cc-by")) return "cc-by";
  if (l.startsWith("cc0") || l.startsWith("cc-zero")) return "cc0";
  if (l.startsWith("pd") || l.startsWith("public-domain")) return "pd";
  if (l.startsWith("etalab") || l.startsWith("licence-ouverte")) return "cc-by"; // attribution-only, CC BY compatible
  return null;
}

/** Horizontal field of view from the 35 mm equivalent focal length (diagonal convention). */
function fovFrom35(f35, w, h) {
  if (!f35 || !w || !h) return null;
  const d = Math.hypot(w, h);
  return (2 * Math.atan((DIAG_35MM * (w / d)) / (2 * f35)) * 180) / Math.PI;
}

function exifDate(s) {
  const m = /^(\d{4}):(\d\d):(\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(String(s || ""));
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}.000Z` : null;
}

function stripHtml(s) {
  return String(s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function upsert(app, source, item) {
  const photos = app.findCollectionByNameOrId("photos");
  let r;
  try {
    r = app.findFirstRecordByFilter("photos", "source = {:s} && external_id = {:id}", { s: source, id: item.external_id });
    return "skipped";
  } catch (_) {
    r = new Record(photos);
  }
  r.set("source", source);
  r.set("platform", "external");
  r.set("has_tilt", false);
  for (const [k, v] of Object.entries(item)) {
    if (v !== null && v !== undefined) r.set(k, v);
  }
  app.save(r);
  return "added";
}

// ---------------------------------------------------------------- Panoramax

const PANORAMAX = "https://api.panoramax.xyz/api";

function panoramaxItem(f) {
  const p = f.properties || {};
  const exif = p.exif || {};
  const io = p["pers:interior_orientation"] || {};
  const fov = num(io.field_of_view);
  if (fov !== null && fov >= 180) return null; // 360° / fisheye: not a pinhole photo
  if (exif["Xmp.GPano.ProjectionType"] === "equirectangular") return null;
  if (p["geovisio:status"] && p["geovisio:status"] !== "ready") return null;
  const license = mapLicense(p.license);
  if (!license) return null;
  const a = f.assets || {};
  const image = (a.sd || a.hd || {}).href;
  if (!image) return null;

  const [lon, lat] = f.geometry.coordinates;
  const [w, h] = io.sensor_array_dimensions || [null, null];
  const f35 = num(exif["Exif.Photo.FocalLengthIn35mmFilm"]);
  const azimuth = num(p["view:azimuth"]);
  const via = (f.links || []).find((l) => l.rel === "via");
  const lic = (f.links || []).find((l) => l.rel === "license");
  const producers = (f.providers || []).map((x) => x.name).filter(Boolean);
  const author = stripHtml(exif["Exif.Image.Artist"]) || producers[producers.length - 1] || p["geovisio:producer"] || "";
  const device = [io.camera_manufacturer, io.camera_model].filter(Boolean).join(" ");

  return {
    external_id: f.id,
    license,
    lat, lon,
    captured_at: p.datetime,
    gps_accuracy: num(p["quality:horizontal_accuracy"]),
    altitude: num(exif["Exif.GPSInfo.GPSAltitude"]),
    heading: azimuth === null ? null : ((azimuth % 360) + 360) % 360,
    has_heading: azimuth !== null,
    focal_length_mm: num(io.focal_length),
    focal_length_35mm: f35,
    fov_h: fov !== null ? fov : fovFrom35(f35, w, h),
    width: w, height: h,
    device,
    external: {
      image,
      thumb: (a.thumb || {}).href || image,
      original: (a.hd || {}).href || image,
      page: `https://explore.panoramax.fr/?pic=${f.id}`,
      author,
      license_name: p.license,
      license_url: lic ? lic.href : "",
      instance: via ? via.instance_name || via.href : "",
      sequence: f.collection || "",
    },
  };
}

const PAGE = 1000;

/** Import flat (non-360°) pictures inside bbox [minLon, minLat, maxLon, maxLat]. */
function importPanoramax(app, bbox, max) {
  const n = { added: 0, skipped: 0, rejected: 0, failed: 0 };
  let seen = 0;
  // the search answers at most PAGE items without a next link: split full boxes
  const visit = (box, depth) => {
    if (seen >= max) return;
    const page = get(`${PANORAMAX}/search?bbox=${box.join(",")}&limit=${PAGE}&filter=field_of_view%3C180`);
    const feats = page.features || [];
    if (feats.length >= PAGE && depth < 8) {
      const [w, s, e, nn] = box, mx = (w + e) / 2, my = (s + nn) / 2;
      for (const q of [[w, s, mx, my], [mx, s, e, my], [w, my, mx, nn], [mx, my, e, nn]]) visit(q, depth + 1);
      return;
    }
    for (const f of feats) {
      if (seen >= max) break;
      seen++;
      const item = panoramaxItem(f);
      if (!item) { n.rejected++; continue; }
      try {
        n[upsert(app, "panoramax", item)]++;
      } catch (err) {
        n.failed++;
        console.log("panoramax", f.id, err);
      }
    }
  };
  visit(bbox, 0);
  return n;
}

// ---------------------------------------------------------------- Commons

const COMMONS = "https://commons.wikimedia.org/w/api.php";

function commonsItem(page) {
  const ii = (page.imageinfo || [])[0];
  if (!ii || ii.mime !== "image/jpeg") return null;
  const cam = (page.coordinates || []).find((c) => c.type === "camera");
  if (!cam) return null; // object location only: not where the photo was taken
  const meta = {};
  for (const m of ii.commonmetadata || []) meta[m.name] = m.value;
  if (!meta.Model) return null; // scans, maps, drawings
  const ext = ii.extmetadata || {};
  const v = (k) => (ext[k] ? ext[k].value : "");
  if (String(v("NonFree")).toLowerCase() === "true") return null;
  const license = mapLicense(v("License") || v("LicenseShortName"));
  if (!license) return null;
  const w = ii.width, h = ii.height;
  if (Math.max(w, h) / Math.min(w, h) > 2.2) return null; // panoramas

  const f35 = num(meta.FocalLengthIn35mmFilm);
  const dir = num(meta.GPSImgDirection);
  const clean = (u) => String(u || "").split("?")[0];
  const display = clean(ii.thumburl || ii.url);
  const artist = v("Artist");
  const href = /href="([^"]+)"/.exec(artist);

  return {
    external_id: String(page.pageid),
    title: stripHtml(v("ObjectName")).slice(0, 200),
    license,
    lat: cam.lat, lon: cam.lon,
    captured_at: exifDate(meta.DateTimeOriginal) || exifDate(meta.DateTime) || ii.timestamp,
    altitude: num(meta.GPSAltitude),
    heading: dir === null ? null : ((dir % 360) + 360) % 360,
    has_heading: dir !== null,
    focal_length_mm: num(meta.FocalLength),
    focal_length_35mm: f35,
    fov_h: fovFrom35(f35, w, h),
    width: w, height: h,
    device: [meta.Make, meta.Model].filter(Boolean).join(" ").slice(0, 200),
    external: {
      image: display,
      thumb: display.replace(/\/\d+px-/, "/500px-"),
      original: clean(ii.url),
      page: ii.descriptionurl,
      author: stripHtml(artist).slice(0, 200),
      author_url: href ? (href[1].startsWith("//") ? "https:" + href[1] : href[1]) : "",
      license_name: v("LicenseShortName"),
      license_url: v("LicenseUrl"),
      instance: "commons",
    },
  };
}

/** Import geotagged camera photos within radius metres (≤ 10000) of lat, lon. */
function importCommons(app, lat, lon, radius, max) {
  const n = { added: 0, skipped: 0, rejected: 0, failed: 0 };
  const base = `${COMMONS}?action=query&format=json&formatversion=2&generator=geosearch` +
    `&ggscoord=${lat}|${lon}&ggsradius=${Math.min(radius, 10000)}&ggsnamespace=6&ggslimit=${Math.min(max, 500)}` +
    `&prop=imageinfo|coordinates&coprop=type&colimit=max&iiurlwidth=1600` +
    `&iiprop=url|size|mime|timestamp|commonmetadata|extmetadata` +
    `&iiextmetadatafilter=Artist|License|LicenseShortName|LicenseUrl|ObjectName|NonFree`;
  // geosearch returns one batch; continuation only completes the page props
  const pages = {};
  let cont = "";
  for (let i = 0; i < 50; i++) {
    const res = get(base + cont);
    for (const page of (res.query && res.query.pages) || []) {
      const have = pages[page.pageid] || (pages[page.pageid] = { pageid: page.pageid });
      if (page.imageinfo) have.imageinfo = page.imageinfo;
      if (page.coordinates) have.coordinates = (have.coordinates || []).concat(page.coordinates);
    }
    if (!res.continue) break;
    cont = Object.entries(res.continue).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join("");
  }
  for (const page of Object.values(pages)) {
    const item = commonsItem(page);
    if (!item) { n.rejected++; continue; }
    try {
      n[upsert(app, "commons", item)]++;
    } catch (err) {
      n.failed++;
      console.log("commons", page.pageid, err);
    }
  }
  return n;
}

module.exports = { importPanoramax, importCommons, panoramaxItem, commonsItem, mapLicense };
