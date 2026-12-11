/// <reference path="../pb_data/types.d.ts" />

// External photos: records that point at images hosted elsewhere (Panoramax,
// Wikimedia Commons) instead of storing a file. Only the server imports them
// (console command stride-import); clients cannot set source or external.
//
// external = { image, thumb, original, page, author, author_url,
//              license_name, license_url, instance, sequence }
migrate((app) => {
  const photos = app.findCollectionByNameOrId("photos");

  photos.fields.getByName("image").required = false;
  photos.fields.getByName("author").required = false;
  photos.fields.getByName("license").values = ["arr", "cc-by", "cc-by-sa", "cc0", "pd"];
  photos.fields.getByName("platform").values = ["ios", "android", "web", "external"];

  photos.fields.add(new SelectField({ name: "source", maxSelect: 1, values: ["panoramax", "commons"] }));
  photos.fields.add(new TextField({ name: "external_id", max: 200 }));
  photos.fields.add(new JSONField({ name: "external", maxSize: 8192 }));

  const noExternal = " && @request.body.source:isset = false && @request.body.external_id:isset = false && @request.body.external:isset = false";
  photos.createRule = "@request.auth.id != '' && @request.body.author = @request.auth.id && @request.body.hidden:isset = false" + noExternal;
  photos.updateRule = "author = @request.auth.id && (@request.body.author:isset = false || @request.body.author = @request.auth.id) && @request.body.hidden:isset = false" + noExternal;

  photos.indexes.push("CREATE UNIQUE INDEX idx_photos_external ON photos (source, external_id) WHERE source != ''");
  app.save(photos);
}, (app) => {
  const photos = app.findCollectionByNameOrId("photos");
  for (const r of app.findRecordsByFilter("photos", "source != ''", "", 0, 0)) app.delete(r);
  photos.indexes = photos.indexes.filter((i) => !i.includes("idx_photos_external"));
  for (const f of ["source", "external_id", "external"]) photos.fields.removeByName(f);
  photos.fields.getByName("image").required = true;
  photos.fields.getByName("author").required = true;
  photos.fields.getByName("license").values = ["arr", "cc-by", "cc-by-sa", "cc0"];
  photos.fields.getByName("platform").values = ["ios", "android", "web"];
  photos.createRule = "@request.auth.id != '' && @request.body.author = @request.auth.id && @request.body.hidden:isset = false";
  photos.updateRule = "author = @request.auth.id && (@request.body.author:isset = false || @request.body.author = @request.auth.id) && @request.body.hidden:isset = false";
  app.save(photos);
});
