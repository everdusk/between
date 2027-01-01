import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["127.0.0.1"],
  serverExternalPackages: ["onnxruntime-web", "dictionary-ru"],
  outputFileTracingExcludes: {
    "/api/telegram/{webhook,diary-search-pilot}": [
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{asyncify,jsep,jspi}.*",
    ],
  },
  outputFileTracingIncludes: {
    "/api/telegram/webhook": ["./public/welcome-flow.png", "./.diary-model/*",
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.*", "./node_modules/dictionary-ru/index.{aff,dic}"],
    "/api/telegram/diary-search-pilot": ["./.diary-model/*",
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.*"],
    "/api/telegram/paywall": ["./public/fonts/Manrope-SemiBold.ttf", "./public/between-raccoon-mark.svg"],
    "/api/telegram/introduce": ["./public/welcome-flow.png"],
    "/api/max/paywall": ["./public/fonts/Manrope-SemiBold.ttf", "./public/between-raccoon-mark.svg"],
    // ONNX loads its JS glue dynamically. Include the CPU backend without the optional variants.
    "/api/max/webhook": ["./public/welcome-flow.png", "./node_modules/dictionary-ru/index.{aff,dic}", "./.diary-model/*",
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"],
    "/api/telegram/digest": [
      "./public/week-pdf-night.jpg",
      "./public/fonts/Manrope-Regular.ttf",
      "./public/fonts/Manrope-SemiBold.ttf",
      "./public/fonts/NotoSansArabic-Regular.ttf",
      "./public/fonts/NotoSansDevanagari-Regular.ttf",
    ],
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
