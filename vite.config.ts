import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { isAbsolute } from "node:path";

export default defineConfig({
  plugins: [vue()],
  build: {
    target: "es2022",
    outDir: "dist/vue",
    lib: { entry: "src/vue/index.ts", formats: ["es"], fileName: () => "index.js" },
    rollupOptions: {
      external: (id) =>
        !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("\0") && !id.includes("?vue"),
      output: { assetFileNames: "[name][extname]" },
    },
  },
});
