import fs from "fs";
import path from "path";
import axios from "axios";
import pRetry from "p-retry";
import Bottleneck from "bottleneck";

const OUT = path.join(process.cwd(), "data");
fs.mkdirSync(OUT, { recursive: true });

const http = axios.create({ timeout: 30000 });
const limiter = new Bottleneck({ minTime: 150 }); // tránh spam
const BASE = "http://provinces.open-api.vn/api/v1";

async function fetchJSON(pathname) {
  return pRetry(() => http.get(`${BASE}${pathname}`).then(r => r.data), { retries: 4 });
}

async function main() {
  console.log("Downloading via HTTP…");
  const [provinces, districts, wards] = await Promise.all([
    limiter.schedule(() => fetchJSON("/p/")),
    limiter.schedule(() => fetchJSON("/d/")),
    limiter.schedule(() => fetchJSON("/w/")),
  ]);

  fs.writeFileSync(path.join(OUT, "provinces.flat.json"), JSON.stringify(provinces, null, 2));
  fs.writeFileSync(path.join(OUT, "districts.flat.json"), JSON.stringify(districts, null, 2));
  fs.writeFileSync(path.join(OUT, "wards.flat.json"), JSON.stringify(wards, null, 2));

  // Build nested để hỗ trợ depth=3 nhanh
  const districtsByProvince = new Map();
  for (const d of districts) {
    if (!districtsByProvince.has(d.province_code)) districtsByProvince.set(d.province_code, []);
    districtsByProvince.get(d.province_code).push({ ...d, wards: [] });
  }
  const wardsByDistrict = new Map();
  for (const w of wards) {
    if (!wardsByDistrict.has(w.district_code)) wardsByDistrict.set(w.district_code, []);
    wardsByDistrict.get(w.district_code).push(w);
  }
  for (const arr of districtsByProvince.values()) {
    for (const d of arr) d.wards = wardsByDistrict.get(d.code) || [];
  }
  const nested = provinces.map(p => ({ ...p, districts: districtsByProvince.get(p.code) || [] }));
  fs.writeFileSync(path.join(OUT, "provinces.nested.json"), JSON.stringify(nested, null, 2));

  console.log("Saved to ./data/*.json");
}
main().catch(err => { console.error(err); process.exit(1); });
