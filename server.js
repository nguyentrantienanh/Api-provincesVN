import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import lunr from "lunr";
import { remove as removeDiacritics } from "diacritics";
import dotenv from "dotenv";
dotenv.config();

const app = express();
app.use(cors());

const MONGO = process.env.MONGO_URI;
const PORT = process.env.PORT || 4000;

// Schemas (có thể dùng cho các route nâng cao sau này)
const opt = { versionKey: false };
const Province = mongoose.model("Province", new mongoose.Schema({
  code: Number, codename: String, division_type: String, name: String, phone_code: Number
}, opt));
const District = mongoose.model("District", new mongoose.Schema({
  code: Number, codename: String, division_type: String, name: String, province_code: Number
}, opt));
const Ward = mongoose.model("Ward", new mongoose.Schema({
  code: Number, codename: String, division_type: String, name: String, district_code: Number
}, opt));

// Đọc dữ liệu in-memory từ file để trả nhanh
const DIR = path.join(process.cwd(), "data");
const provinces = JSON.parse(fs.readFileSync(path.join(DIR, "provinces.flat.json")));
const districts = JSON.parse(fs.readFileSync(path.join(DIR, "districts.flat.json")));
const wards     = JSON.parse(fs.readFileSync(path.join(DIR, "wards.flat.json")));
const nested    = JSON.parse(fs.readFileSync(path.join(DIR, "provinces.nested.json")));

const pByCode = new Map(provinces.map(p => [p.code, p]));
const dByCode = new Map(districts.map(d => [d.code, d]));
const wByCode = new Map(wards.map(w => [w.code, w]));

const norm = (s="") => removeDiacritics(String(s).toLowerCase().trim());
const parseIntOr = (x, def) => { const n = Number(x); return Number.isInteger(n) ? n : def; };
const err422 = (res, msg) => res.status(422).json({ detail: msg });
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function withDepthProvince(p, depth=1) {
  if (depth <= 1) return { ...p, districts: [] };
  const ds = districts.filter(d => d.province_code === p.code);
  if (depth === 2) return { ...p, districts: ds.map(d => ({ ...d, wards: [] })) };
  return { ...p, districts: ds.map(d => ({ ...d, wards: wards.filter(w => w.district_code === d.code) })) };
}
function withDepthDistrict(d, depth=1) {
  if (depth <= 1) return { ...d, wards: [] };
  return { ...d, wards: wards.filter(w => w.district_code === d.code) };
}

// Lunr search indexes
function buildIndex(data, idField, fields) {
  return lunr(function () {
    this.ref(idField);
    fields.forEach(f => this.field(f));
    this.field("_norm");
    data.forEach(doc => this.add({ ...doc, _norm: fields.map(f => norm(doc[f]||"")).join(" ") }));
  });
}
const provinceIdx = buildIndex(provinces, "code", ["name", "codename"]);
const districtIdx = buildIndex(districts,  "code", ["name", "codename"]);
const wardIdx     = buildIndex(wards,     "code", ["name", "codename"]);

// --------- ROUTES (đồng bộ tài liệu gốc) ---------
app.get("/", (req, res) => {
  const depth = clamp(parseIntOr(req.query.depth, 1), 1, 3);
  if (!Number.isInteger(depth)) return err422(res, "depth must be integer 1..3");
  if (depth === 3) return res.json(nested);
  res.json(provinces.map(p => withDepthProvince(p, depth)));
});

app.get("/p/", (req, res) => {
  res.json(provinces.map(p => ({ ...p, districts: [] })));
});

app.get("/p/search/", (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return err422(res, "q is required");
  let results;
  try { results = provinceIdx.search(q); }
  catch {
    const nq = norm(q);
    results = provinces.filter(p => norm(p.name).includes(nq) || String(p.codename).includes(nq))
                       .slice(0, 50).map(p => ({ ref: p.code }));
  }
  res.json(results.map(r => {
    const p = pByCode.get(Number(r.ref));
    return { code: p.code, name: p.name, matches: {} };
  }));
});

app.get("/p/:code", (req, res) => {
  const code = parseIntOr(req.params.code, NaN);
  if (!Number.isInteger(code)) return err422(res, "code must be integer");
  const depth = clamp(parseIntOr(req.query.depth, 1), 1, 3);
  const p = pByCode.get(code);
  if (!p) return res.status(404).json({ detail: "Not found" });
  res.json(withDepthProvince(p, depth));
});

app.get("/d/", (req, res) => {
  res.json(districts.map(d => ({ ...d, wards: [] })));
});

app.get("/d/search/", (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return err422(res, "q is required");
  const pFilter = req.query.p ? parseIntOr(req.query.p, NaN) : null;

  let ids;
  try { ids = districtIdx.search(q).map(r => Number(r.ref)); }
  catch {
    const nq = norm(q);
    ids = districts.filter(d => norm(d.name).includes(nq) || String(d.codename).includes(nq))
                   .slice(0, 100).map(d => d.code);
  }
  let arr = ids.map(id => dByCode.get(id)).filter(Boolean);
  if (Number.isInteger(pFilter)) arr = arr.filter(d => d.province_code === pFilter);

  res.json(arr.map(d => ({ code: d.code, name: d.name, matches: {} })));
});

app.get("/d/:code", (req, res) => {
  const code = parseIntOr(req.params.code, NaN);
  if (!Number.isInteger(code)) return err422(res, "code must be integer");
  const depth = clamp(parseIntOr(req.query.depth, 1), 1, 2);
  const d = dByCode.get(code);
  if (!d) return res.status(404).json({ detail: "Not found" });
  res.json(withDepthDistrict(d, depth));
});

app.get("/w/", (req, res) => { res.json(wards); });

app.get("/w/search/", (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return err422(res, "q is required");
  const dFilter = req.query.d ? parseIntOr(req.query.d, NaN) : null;
  const pFilter = req.query.p ? parseIntOr(req.query.p, NaN) : null;

  let ids;
  try { ids = wardIdx.search(q).map(r => Number(r.ref)); }
  catch {
    const nq = norm(q);
    ids = wards.filter(w => norm(w.name).includes(nq) || String(w.codename).includes(nq))
               .slice(0, 200).map(w => w.code);
  }

  let arr = ids.map(id => wByCode.get(id)).filter(Boolean);
  if (Number.isInteger(dFilter)) {
    arr = arr.filter(w => w.district_code === dFilter);
  } else if (Number.isInteger(pFilter)) {
    const dCodes = new Set(districts.filter(d => d.province_code === pFilter).map(d => d.code));
    arr = arr.filter(w => dCodes.has(w.district_code));
  }

  res.json(arr.map(w => ({ code: w.code, name: w.name, matches: {} })));
});

app.get("/w/:code", (req, res) => {
  const code = parseIntOr(req.params.code, NaN);
  if (!Number.isInteger(code)) return err422(res, "code must be integer");
  const w = wByCode.get(code);
  if (!w) return res.status(404).json({ detail: "Not found" });
  res.json(w);
});

app.get("/version", (req, res) => {
  res.json({ data_version: "v1-http-mirror" });
});

(async () => {
  await mongoose.connect(MONGO);
  app.listen(PORT, () => console.log("VN Admin Areas API running on :" + PORT));
})();
