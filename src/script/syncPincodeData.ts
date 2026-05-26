import axios from "axios";
import fs from "fs";
import path from "path";

interface SourceRecord {
  circlename?: string;
  regionname?: string;
  divisionname?: string;
  officename?: string;
  pincode?: string | number;
  officetype?: string;
  delivery?: string;
  deliverystatus?: string;
  taluk?: string;
  district?: string;
  districtname?: string;
  statename?: string;
  latitude?: string;
  longitude?: string;
}

interface DataGovResponse {
  title?: string;
  source?: string;
  org?: string[];
  updated_date?: string;
  total?: number | string;
  count?: number | string;
  records?: SourceRecord[];
}

interface PincodeOffice {
  officename: string;
  pincode: string;
  officetype: string;
  deliverystatus: string;
  divisionname: string;
  regionname: string;
  circlename: string;
  taluk: string;
  districtname: string;
  statename: string;
  latitude: number | null;
  longitude: number | null;
}

interface PincodeEntry {
  pincode: string;
  city: string;
  state: string;
  district: string;
  stateNames: string[];
  districtNames: string[];
  taluks: string[];
  offices: PincodeOffice[];
}

const RESOURCE_ID = "6176ee09-3d56-4a3b-8115-21841576b2f6";
const SOURCE_URL = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
const CATALOG_URL =
  "https://www.data.gov.in/catalog/all-india-pincode-directory-through-webservice";
const MIRROR_REPOSITORY = "https://github.com/aniket-thapa/india-pincode-api";
const DEFAULT_CSV_URL =
  "https://raw.githubusercontent.com/aniket-thapa/india-pincode-api/main/data.csv";
const DEFAULT_LIMIT = 10000;

const apiKey = process.env.DATA_GOV_API_KEY;
const csvUrl = process.env.PINCODE_CSV_URL || DEFAULT_CSV_URL;
const syncSource = process.env.PINCODE_SYNC_SOURCE || "csv";
const outputPath =
  process.env.PINCODE_DATA_OUTPUT ||
  path.resolve(process.cwd(), "src/data/pincodes.json");

const normalizeString = (value: unknown): string => String(value ?? "").trim();

const toTitleCase = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
    .replace(/\bS\.o\b/gi, "S.O")
    .replace(/\bB\.o\b/gi, "B.O")
    .replace(/\bH\.o\b/gi, "H.O");

const addUnique = (values: string[], value: string) => {
  if (value && !values.includes(value)) values.push(value);
};

const getPreferredOffice = (entry: PincodeEntry): PincodeOffice | undefined =>
  entry.offices.find((office) => office.deliverystatus === "Delivery") ||
  entry.offices[0];

const toCoordinate = (value: unknown): number | null => {
  const normalized = normalizeString(value);
  if (!normalized || normalized.toUpperCase() === "NA") return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
};

const mapRecord = (record: SourceRecord): PincodeOffice | null => {
  const pincode = normalizeString(record.pincode).padStart(6, "0");
  if (!/^\d{6}$/.test(pincode)) return null;

  return {
    officename: normalizeString(record.officename),
    pincode,
    officetype: normalizeString(record.officetype),
    deliverystatus: normalizeString(record.deliverystatus || record.delivery),
    divisionname: normalizeString(record.divisionname),
    regionname: normalizeString(record.regionname),
    circlename: normalizeString(record.circlename),
    taluk: normalizeString(record.taluk),
    districtname: normalizeString(record.districtname || record.district),
    statename: normalizeString(record.statename),
    latitude: toCoordinate(record.latitude),
    longitude: toCoordinate(record.longitude),
  };
};

const fetchPage = async (offset: number, limit: number): Promise<DataGovResponse> => {
  const response = await axios.get<DataGovResponse>(SOURCE_URL, {
    timeout: 60000,
    params: {
      "api-key": apiKey,
      format: "json",
      offset,
      limit,
    },
  });

  return response.data;
};

const parseCsv = (csv: string): SourceRecord[] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    const nextChar = csv[index + 1];

    if (char === '"' && inQuotes && nextChar === '"') {
      field += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(field);
      field = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      field = "";
      continue;
    }

    field += char;
  }

  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  const [headers = [], ...dataRows] = rows;
  return dataRows.map((dataRow) =>
    headers.reduce<SourceRecord>((record, header, index) => {
      record[header.trim() as keyof SourceRecord] = dataRow[index] || "";
      return record;
    }, {})
  );
};

const fetchCsvRecords = async (): Promise<{
  records: SourceRecord[];
  metadata: Partial<DataGovResponse>;
}> => {
  const response = await axios.get<string>(csvUrl, {
    responseType: "text",
    timeout: 120000,
  });

  const records = parseCsv(response.data);
  return {
    records,
    metadata: {
      title: "All India Pincode Directory",
      source: "data.gov.in",
      org: ["Ministry of Communications", "Department of Posts"],
      total: records.length,
    },
  };
};

const fetchDataGovRecords = async (limit: number): Promise<{
  records: SourceRecord[];
  metadata: Partial<DataGovResponse>;
}> => {
  if (!apiKey) {
    throw new Error("DATA_GOV_API_KEY is required when PINCODE_SYNC_SOURCE=datagov");
  }

  const records: SourceRecord[] = [];
  let metadata: DataGovResponse | null = null;
  const pincodes: Record<string, PincodeEntry> = {};
  let total = 0;

  for (let offset = 0; ; ) {
    const page = await fetchPage(offset, limit);
    metadata = metadata || page;
    total = Number(page.total || total);

    const pageRecords = page.records || [];
    if (pageRecords.length === 0) break;

    records.push(...pageRecords);

    const nextOffset = offset + pageRecords.length;

    console.log(
      `Fetched ${Math.min(nextOffset, total || nextOffset)}/${total || "unknown"} office records`
    );

    if (total && nextOffset >= total) break;
    offset = nextOffset;
  }

  return { records, metadata: metadata || {} };
};

const buildDataset = (
  records: SourceRecord[],
  metadata: Partial<DataGovResponse>
) => {
  const pincodes: Record<string, PincodeEntry> = {};
  const seenOfficeKeys = new Set<string>();
  let processedRecords = 0;

  for (const record of records) {
      const office = mapRecord(record);
      if (!office) continue;

      const officeKey = [
        office.pincode,
        office.officename,
        office.officetype,
        office.deliverystatus,
        office.divisionname,
        office.regionname,
        office.circlename,
        office.taluk,
        office.districtname,
        office.statename,
        office.latitude ?? "",
        office.longitude ?? "",
      ].join("|");

      if (seenOfficeKeys.has(officeKey)) continue;
      seenOfficeKeys.add(officeKey);

      if (!pincodes[office.pincode]) {
        pincodes[office.pincode] = {
          pincode: office.pincode,
          city: "",
          state: "",
          district: "",
          stateNames: [],
          districtNames: [],
          taluks: [],
          offices: [],
        };
      }

      const entry = pincodes[office.pincode];
      entry.offices.push(office);
      addUnique(entry.stateNames, office.statename);
      addUnique(entry.districtNames, office.districtname);
      addUnique(entry.taluks, office.taluk);
      processedRecords += 1;
    }

  Object.values(pincodes).forEach((entry) => {
    const preferredOffice = getPreferredOffice(entry);
    entry.district = toTitleCase(preferredOffice?.districtname || entry.districtNames[0] || "");
    entry.city = entry.district;
    entry.state = toTitleCase(preferredOffice?.statename || entry.stateNames[0] || "");
  });

  const dataset = {
    metadata: {
      source: metadata?.source || "data.gov.in",
      sourceUrl: SOURCE_URL,
      catalogUrl: CATALOG_URL,
      resourceId: RESOURCE_ID,
      title: metadata?.title || "All India Pincode Directory",
      organization: metadata?.org || [
        "Ministry of Communications",
        "Department of Posts",
      ],
      fetchedAt: new Date().toISOString(),
      apiUpdatedAt: metadata?.updated_date || "",
      totalOfficeRecords: processedRecords,
      totalPincodes: Object.keys(pincodes).length,
      mirrorRepository: MIRROR_REPOSITORY,
      sourceNote:
        syncSource === "csv"
          ? "Generated from the india-pincode-api CSV mirror, which documents data.gov.in / Department of Posts as its source."
          : "Generated directly from the data.gov.in Department of Posts API.",
    },
    pincodes: Object.fromEntries(
      Object.entries(pincodes).sort(([left], [right]) => left.localeCompare(right))
    ),
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(dataset));

  console.log(
    `Wrote ${dataset.metadata.totalPincodes} pincodes and ${dataset.metadata.totalOfficeRecords} office records to ${outputPath}`
  );
};

const main = async () => {
  const limit = Number(process.env.PINCODE_SYNC_LIMIT || DEFAULT_LIMIT);
  const sourceData =
    syncSource === "datagov"
      ? await fetchDataGovRecords(limit)
      : await fetchCsvRecords();

  console.log(`Loaded ${sourceData.records.length} source office records`);
  buildDataset(sourceData.records, sourceData.metadata);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
