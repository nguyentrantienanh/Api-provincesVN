import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
dotenv.config();

const MONGO = process.env.MONGO_URI;
await mongoose.connect(MONGO);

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

// Indexes
await Province.collection.createIndex({ code: 1 }, { unique: true });
await District.collection.createIndex({ code: 1 }, { unique: true });
await Ward.collection.createIndex({ code: 1 }, { unique: true });
await District.collection.createIndex({ province_code: 1 });
await Ward.collection.createIndex({ district_code: 1 });
await Province.collection.createIndex({ name: "text", codename: "text" });
await District.collection.createIndex({ name: "text", codename: "text" });
await Ward.collection.createIndex({ name: "text", codename: "text" });

const DIR = path.join(process.cwd(), "data");
const provinces = JSON.parse(fs.readFileSync(path.join(DIR, "provinces.flat.json")));
const districts = JSON.parse(fs.readFileSync(path.join(DIR, "districts.flat.json")));
const wards     = JSON.parse(fs.readFileSync(path.join(DIR, "wards.flat.json")));

console.log("Clearing old…");
await Province.deleteMany({});
await District.deleteMany({});
await Ward.deleteMany({});

console.log("Inserting…");
await Province.insertMany(provinces);
await District.insertMany(districts);
await Ward.insertMany(wards);

console.log("Seeded to Mongo Atlas.");
await mongoose.disconnect();
