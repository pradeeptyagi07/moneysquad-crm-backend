import fs from "fs";
import path from "path";

export interface PincodeOffice {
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

export interface PincodeEntry {
  pincode: string;
  city: string;
  state: string;
  district: string;
  stateNames: string[];
  districtNames: string[];
  taluks: string[];
  offices: PincodeOffice[];
}

interface PincodeDataset {
  metadata: {
    source: string;
    sourceUrl: string;
    catalogUrl: string;
    resourceId: string;
    title: string;
    organization: string[];
    fetchedAt: string;
    apiUpdatedAt: string;
    totalOfficeRecords: number;
    totalPincodes: number;
    mirrorRepository?: string;
    sourceNote?: string;
  };
  pincodes: Record<string, PincodeEntry>;
}

let datasetCache: PincodeDataset | null = null;

const getDataPathCandidates = () => [
  process.env.PINCODE_DATA_PATH,
  path.resolve(process.cwd(), "src/data/pincodes.json"),
  path.resolve(process.cwd(), "dist/src/data/pincodes.json"),
  path.resolve(__dirname, "../data/pincodes.json"),
].filter(Boolean) as string[];

const loadDataset = (): PincodeDataset => {
  if (datasetCache) return datasetCache;

  const dataPath = getDataPathCandidates().find((candidate) =>
    fs.existsSync(candidate)
  );

  if (!dataPath) {
    const error = new Error("Pincode data file is not available") as Error & {
      status?: number;
    };
    error.status = 503;
    throw error;
  }

  datasetCache = JSON.parse(fs.readFileSync(dataPath, "utf8")) as PincodeDataset;
  return datasetCache;
};

export const pincodeService = {
  lookup(pincode: string): PincodeEntry {
    const normalizedPincode = String(pincode || "").trim();

    if (!/^\d{6}$/.test(normalizedPincode)) {
      const error = new Error("Enter a valid 6-digit pincode") as Error & {
        status?: number;
      };
      error.status = 400;
      throw error;
    }

    const dataset = loadDataset();
    const entry = dataset.pincodes[normalizedPincode];

    if (!entry) {
      const error = new Error("Pincode not found") as Error & { status?: number };
      error.status = 404;
      throw error;
    }

    return entry;
  },

  getMetadata() {
    return loadDataset().metadata;
  },
};
