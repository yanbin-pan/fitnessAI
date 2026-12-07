import { BARCODE } from "../shared.ts";

// Reads product barcodes from the camera (2026-12-07 barcode design). The browser's own BarcodeDetector where there is
// one (Chrome on Android); elsewhere, iOS Safari included, zxing-wasm, loaded only when the scanner first opens and
// served from this app, never from a CDN.

export interface Decoder {
  /** The barcode in the frame, if a product barcode is readable in it. */
  read(source: HTMLVideoElement): Promise<string | null>;
}

const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

/** UPC-E and the like can come back shorter than what Open Food Facts files them under; only full codes are looked up. */
export function productCode(raw: string): string | null {
  const code = raw.trim();
  return BARCODE.test(code) ? code : null;
}

async function nativeDecoder(): Promise<Decoder | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    if (!NATIVE_FORMATS.some((f) => supported.includes(f))) return null;
    const detector = new Detector({ formats: NATIVE_FORMATS.filter((f) => supported.includes(f)) });
    return {
      async read(video) {
        const found = await detector.detect(video);
        for (const f of found) {
          const code = productCode(f.rawValue);
          if (code) return code;
        }
        return null;
      },
    };
  } catch {
    return null;
  }
}

async function wasmDecoder(): Promise<Decoder> {
  const [{ prepareZXingModule, readBarcodes }, { default: wasmUrl }] = await Promise.all([
    import("zxing-wasm/reader"),
    import("zxing-wasm/reader/zxing_reader.wasm?url"),
  ]);
  await prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) },
    fireImmediately: true,
  });
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return {
    async read(video) {
      if (!context || video.videoWidth === 0) return null;
      // The middle band of the frame, where the window is: less to read, and no stray codes from the edges.
      const width = video.videoWidth;
      const height = Math.round(video.videoHeight * 0.5);
      canvas.width = width;
      canvas.height = height;
      context.drawImage(video, 0, (video.videoHeight - height) / 2, width, height, 0, 0, width, height);
      const results = await readBarcodes(context.getImageData(0, 0, width, height), {
        formats: ["EAN13", "EAN8", "UPCA", "UPCE"],
        tryHarder: true,
        maxNumberOfSymbols: 1,
      });
      for (const r of results) {
        const code = r.isValid ? productCode(r.text) : null;
        if (code) return code;
      }
      return null;
    },
  };
}

let shared: Promise<Decoder> | null = null;

/** One decoder for the app's life: the wasm module is loaded once. */
export function getDecoder(): Promise<Decoder> {
  shared ??= nativeDecoder().then((native) => native ?? wasmDecoder());
  shared.catch(() => {
    shared = null;
  });
  return shared;
}
