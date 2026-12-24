import { parentPort, workerData } from "node:worker_threads";
import { buildCatalogue, exportLines } from "./catalogue.ts";

// Builds the catalogue off the main thread: the final indexing and VACUUM take long enough on a Pi to stall requests.
const { url, file } = workerData as { url: string; file: string };
buildCatalogue(exportLines(url), file).then(
  (kept) => parentPort?.postMessage({ ok: true, kept }),
  (err: unknown) => parentPort?.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }),
);
