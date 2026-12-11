/// <reference path="../pb_data/types.d.ts" />

// Photos hosted elsewhere (Panoramax, Wikimedia Commons).
//
//   docker exec stride-pb /pb/pocketbase stride-import panoramax <minLon,minLat,maxLon,maxLat> [max] \
//     --dir=/pb_data --hooksDir=/pb/pb_hooks --migrationsDir=/pb/pb_migrations
//   docker exec stride-pb /pb/pocketbase stride-import commons <lat,lon> <radius m> [max] ...
//
// Re-running skips photos already imported (source + external_id).
$app.rootCmd.addCommand(new Command({
  use: "stride-import",
  short: "Import external photos: panoramax <bbox> [max] | commons <lat,lon> <radius> [max]",
  run: (cmd, args) => {
    const ext = require(`${__hooks}/stride/external.js`);
    const nums = (s) => String(s || "").split(",").map(Number);
    let n;
    if (args[0] === "panoramax") {
      const bbox = nums(args[1]);
      if (bbox.length !== 4 || bbox.some((x) => !Number.isFinite(x))) throw new Error("bbox: minLon,minLat,maxLon,maxLat");
      n = ext.importPanoramax($app, bbox, Number(args[2]) || 500);
    } else if (args[0] === "commons") {
      const [lat, lon] = nums(args[1]);
      const radius = Number(args[2]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(radius > 0)) throw new Error("usage: commons <lat,lon> <radius m> [max]");
      n = ext.importCommons($app, lat, lon, radius, Number(args[3]) || 500);
    } else {
      throw new Error("usage: stride-import panoramax <minLon,minLat,maxLon,maxLat> [max] | commons <lat,lon> <radius m> [max]");
    }
    console.log(`imported ${n.added}, already there ${n.skipped}, not usable ${n.rejected}, failed ${n.failed}`);
  },
}));

// Client uploads must carry a file; only imports may omit it.
onRecordCreateRequest((e) => {
  if (!e.record.getString("source") && !e.record.getString("image")) {
    throw new BadRequestError("image is required");
  }
  e.next();
}, "photos");
